"""Offline aggregate audit checks. No credentials or remote connections."""
import json
import runpy
import sqlite3
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
AUDIT = runpy.run_path(str(ROOT / 'scripts/audit-ai-preview.py'))


class PreviewAudit(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript((ROOT / 'infra/ai-preview/001-copilot.sql').read_text())
        for index, state in enumerate(('complete', 'running', 'rejected', 'uncertain')):
            self.db.execute("INSERT INTO ai_runs VALUES ('private','private',?,'private','hidden','general','[]','fixture',?,10000,?,NULL,NULL,NULL,NULL,'private')",
                            (str(index), index+1, state))
        self.binding = AUDIT['DB']
        self.calls = []

    def read(self, path, args=None):
        self.calls.append(path)
        if path.endswith('/query'):
            self.assertEqual(path, '/d1/database/'+AUDIT['DB']+'/query')
            self.db.execute('PRAGMA query_only=1')
            return [{'success':True, 'results':[dict(r) for r in self.db.execute(AUDIT['SQL'], args)]}]
        if 'deployments?' in path:
            self.assertIn('per_page=10',path)
            if path.endswith('page=1'):
                return [{'environment':'production'}]*10
            return [{'environment':'preview','id':'a'*36,'aliases':[AUDIT['HOST']],
                     'deployment_trigger':{'metadata':{'commit_hash':'a'*40}},'latest_stage':{'status':'success'}}]
        env = dict(AI_PREVIEW_ORIGIN=AUDIT['ORIGIN'],AI_PILOT_MAX_MICRO_USD='500000',AI_PILOT_MAX_REQUESTS='50',
                   JUNE_API_KEY='hidden',JUNE_MODEL_POLICY=json.dumps({AUDIT['MODEL']:10000}),
                   AI_PILOT_WINDOW=json.dumps(dict(opens=2,expires=10000,previousRequests=1,previousMicroUsd=10000,requests=8,perNetwork=3)))
        return {'name':AUDIT['PROJECT'],'deployment_configs':{'preview':{'d1_databases':{'AI_DB':{'id':self.binding}},
                    'env_vars':{k:{'value':v} for k,v in env.items()}}}}

    def test_isolation_and_aggregate(self):
        with patch('time.time',return_value=1):
            result = AUDIT['audit'](self.read)
        self.assertEqual(result['global_request_upper_bound'],5)
        self.assertEqual(result['total_reserved_micro_usd'],40000)
        self.assertIsNone(result['provider_charges'])
        self.assertNotIn('hidden',json.dumps(result))
        self.assertNotIn('private',json.dumps(result))
        self.assertEqual(AUDIT['audit'](self.read)['global_request_upper_bound'],0)

    def test_deployment_differs_from_current_settings(self):
        def inspect(path,args=None):
            response=self.read(path,args)
            if 'deployments?' in path and path.endswith('page=2'):
                response[0]['env_vars']={'AI_PILOT_WINDOW':{'type':'secret_text','value':'hidden'},
                                         'AI_PREVIEW_ORIGIN':{'value':AUDIT['ORIGIN']}}
            return response
        with patch('time.time',return_value=1):
            result=AUDIT['audit'](inspect)
        self.assertTrue(result['project_policy']['active'])
        self.assertTrue(result['deployment_policy_observed'])
        self.assertIsNone(result['history_matches'])
        self.assertFalse(result['dispatch_authorized'])
        self.assertEqual(result['global_request_upper_bound'],0)
        self.assertNotIn('hidden',json.dumps(result))

    def test_only_counts_for_exact_origin(self):
        for i,(origin,expiry) in enumerate([(AUDIT['ORIGIN'],500),(AUDIT['ORIGIN'],1500),('other',2000)]):
            self.db.execute("INSERT INTO ai_sessions VALUES (?, 'private', ?, ?)",(str(i),origin,expiry))
        with patch('time.time',return_value=1):
            result=AUDIT['audit'](self.read)
        self.assertEqual(result['sessions'],{'expired':1,'unexpired':1})
        self.assertEqual(result['total_reserved_micro_usd'],40000)
        self.assertNotIn('private',json.dumps(result))

    def test_wrong_database(self):
        self.binding = 'unrelated'
        with self.assertRaises(SystemExit):
            AUDIT['audit'](self.read)
        self.assertEqual(len(self.calls),1)


if __name__ == '__main__':
    unittest.main()
