"""Read only, dedicated Pages/D1 inventory. No provider traffic or deployment.
Use a short-lived Pages Read + D1 Read token in a protected job environment.
Interactive fallback is available on a trusted local terminal, never pipe secrets.
"""
import getpass
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.request

PROJECT = 'estockmerge-ai-preview'
DB = '036f7c40-6f4c-4b28-be6e-25f59dafda4e'
HOST = 'work-ai-intelligence-2-3d-ju.' + PROJECT + '.pages.dev'
ORIGIN = 'https://' + HOST
MODEL = 'openai/gpt-6-luna'
SQL = """SELECT state, COUNT(*) AS requests, COALESCE(SUM(reserved),0) AS reserved_micro_usd,
 SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
 COUNT(CASE WHEN input_tokens IS NULL OR output_tokens IS NULL THEN 1 END) AS unknown_usage,
 COUNT(CASE WHEN created >= ? THEN 1 END) AS since_open,
 COALESCE(SUM(CASE WHEN created < ? THEN reserved ELSE 0 END),0) AS previous_micro_usd
 FROM ai_runs GROUP BY state
 UNION ALL
 SELECT CASE WHEN expires<=? THEN 'expired' ELSE 'unexpired' END, COUNT(*),0,NULL,NULL,0,0,0
 FROM ai_sessions WHERE origin=? GROUP BY 1 ORDER BY 1"""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def secret(key):
    value = os.environ.get(key)
    if not value and sys.stdin.isatty():
        value = getpass.getpass(key + ' (hidden): ')
    if not value or not re.fullmatch('[a-zA-Z0-9._~-]+', value):
        raise SystemExit('Missing or invalid secure input for ' + key)
    return value


def connection():
    account = secret('CLOUDFLARE_ACCOUNT_ID')
    if not re.fullmatch('[0-9a-f]{32}', account):
        raise SystemExit('Invalid account identifier')
    token = secret('CLOUDFLARE_API_TOKEN')
    opener = urllib.request.build_opener(
        NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def read(path, params=None):
        data = None if params is None else json.dumps({'sql': SQL, 'params': params}).encode()
        req = urllib.request.Request('https://api.cloudflare.com/client/v4/accounts/' + account + path,
                                     data=data, headers={'Authorization': 'Bearer ' + token,
                                                         'Content-Type': 'application/json'})
        with opener.open(req, timeout=20) as response:
            payload = json.load(response)
            if not payload.get('success'):
                raise SystemExit('Cloudflare read rejected')
            return payload['result']
    return read


def audit(read):
    path = '/pages/projects/' + PROJECT
    project = read(path)
    config = project['deployment_configs']['preview']
    if project['name'] != PROJECT or config['d1_databases']['AI_DB']['id'] != DB:
        raise SystemExit('Unexpected project or AI_DB binding')
    settings = config['env_vars']

    def get(key):
        return settings.get(key, {}).get('value')

    if get('AI_PREVIEW_ORIGIN') != ORIGIN:
        raise SystemExit('Unexpected Preview origin')
    deployment = None
    for page in range(1, 101):
        rows = read(path + '/deployments?env=preview&per_page=10&page=' + str(page))
        for row in rows:
            if row.get('environment') == 'preview' and any(a in (HOST,ORIGIN,ORIGIN+'/') for a in row.get('aliases') or []):
                deployment = row
                break
        if deployment or len(rows) < 10:
            break
    if not deployment:
        raise SystemExit('Authorized alias not identified')
    sha = deployment['deployment_trigger']['metadata']['commit_hash']
    if (not re.fullmatch('[a-f0-9]{40}', sha) or
            not re.fullmatch('[a-f0-9-]{36}', deployment['id']) or
            deployment['latest_stage']['status'] != 'success'):
        raise SystemExit('No validated deployment metadata')
    # Project settings may be newer than the running snapshot. Never use one
    # as proof of the other. No values of secrets are read out to the report.
    def policy(values):
        def public(key):
            v = values.get(key) or {}
            return None if v.get('type') == 'secret_text' else v.get('value')

        required = ('opens', 'expires', 'previousRequests', 'previousMicroUsd', 'requests', 'perNetwork')
        window = None
        try:
            raw = json.loads(public('AI_PILOT_WINDOW'))
            if all(type(raw[k]) is int and 0 <= raw[k] <= 2**53-1 for k in required):
                window = {k:raw[k] for k in required}
        except (ValueError, TypeError, KeyError):
            pass

        def limit(key, ceiling):
            v = public(key)
            return int(v) if isinstance(v,str) and re.fullmatch('[0-9]{1,6}',v) and int(v)<=ceiling else None

        reserve = None
        try:
            cost = json.loads(public('JUNE_MODEL_POLICY'))[MODEL]
            if type(cost) is int and 0 < cost <= 500000:
                reserve = cost
        except (ValueError, TypeError, KeyError):
            pass
        valid = bool(window and 0 < window['expires']-window['opens'] <= 7*86400000 and
                     0 < window['perNetwork'] <= window['requests'] <= 50-window['previousRequests']
                     and window['previousMicroUsd'] <= 500000)
        now = int(time.time()*1000)
        phase = ('missing' if 'AI_PILOT_WINDOW' not in values else
                 'redacted_or_invalid' if not valid else 'pending' if now < window['opens']
                 else 'expired' if now >= window['expires'] else 'active')
        return dict(window=window, window_state=phase, active=phase=='active',
                    origin_matches=public('AI_PREVIEW_ORIGIN')==ORIGIN,
                    catalogue_authorized=public('AI_CATALOGUE_FREE')=='1',
                    june_secret_registered=(values.get('JUNE_API_KEY') or {}).get('type')=='secret_text',
                    configured_model_matches=public('JUNE_DEFAULT_MODEL')==MODEL,
                    reservation_matches=reserve==10000, per_request_reservation=reserve,
                    maximum_micro_usd=limit('AI_PILOT_MAX_MICRO_USD',500000),
                    request_limit=limit('AI_PILOT_MAX_REQUESTS',50))

    pending = policy(settings)
    snapshot = deployment.get('env_vars')
    if snapshot and (deployment.get('d1_databases') or {}).get('AI_DB',{}).get('id',DB) != DB:
        raise SystemExit('Unexpected deployment database')
    actual = policy(snapshot) if snapshot else None
    effective = actual or pending
    window = effective['window']
    opens = window['opens'] if window else None
    result = read('/d1/database/' + DB + '/query', [opens,opens,int(time.time()*1000),ORIGIN])
    if len(result) != 1 or not result[0]['success']:
        raise SystemExit('Missing D1 aggregate')
    sessions = {'expired':0,'unexpired':0}
    rows = []
    for row in result[0]['results']:
        if row['state'] in sessions:
            if type(row['requests']) is not int or row['requests']<0:
                raise SystemExit('Invalid session count')
            sessions[row['state']] = row['requests']
        else:
            rows.append(row)
    for row in rows:
        if (row['state'] not in ('running', 'complete', 'rejected', 'uncertain') or
                set(row) != {'state','requests','reserved_micro_usd','input_tokens','output_tokens',
                             'unknown_usage','since_open','previous_micro_usd'} or
                not all(v is None or (type(v) is int and v >= 0) for k,v in row.items() if k != 'state')):
            raise SystemExit('Unexpected aggregate')
    total = sum(r['reserved_micro_usd'] for r in rows)
    used = sum(r['requests'] for r in rows)
    current = sum(r['since_open'] for r in rows)
    matches = None if not window else (used-current == window['previousRequests'] and
               sum(r['previous_micro_usd'] for r in rows) == window['previousMicroUsd'])
    maximum, count, reserve = (effective[k] for k in
                               ('maximum_micro_usd','request_limit','per_request_reservation'))
    # This is a mathematical upper bound only. No allowance or provider billing is inferred.
    capacity = max(0,maximum-total) if maximum is not None else None
    upper = 0
    if matches and effective['active'] and count and reserve==10000 and capacity:
        upper = max(0,min(count-used,capacity//reserve,window['requests']-current))
    return dict(project=PROJECT,origin=ORIGIN,deployment=deployment['id'],sha=sha,binding=DB,
                **effective, project_policy=pending, deployment_policy_observed=actual is not None,
                history_matches=matches,sessions=sessions,states=rows,total_reserved_micro_usd=total,
                remaining_reservation_capacity=capacity,global_request_upper_bound=upper,
                provider_charges=None,billing_reconciled=False,dispatch_authorized=False)


if __name__ == '__main__':
    try:
        print(json.dumps(audit(connection()), indent=2))
    except urllib.error.HTTPError as error:
        sys.exit('Cloudflare HTTP %d. No response body logged.' % error.code)
    except Exception as error:
        sys.exit('Audit failed closed: ' + type(error).__name__)
