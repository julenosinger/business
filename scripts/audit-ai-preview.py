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
 FROM ai_runs GROUP BY state ORDER BY state"""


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
            if row.get('environment') == 'preview' and HOST in (row.get('aliases') or []):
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
    window = json.loads(get('AI_PILOT_WINDOW'))
    required = ('opens', 'expires', 'previousRequests', 'previousMicroUsd', 'requests', 'perNetwork')
    if not all(type(window[k]) is int and window[k] >= 0 for k in required):
        raise SystemExit('Invalid or redacted pilot window')
    maximum = int(get('AI_PILOT_MAX_MICRO_USD'))
    count = int(get('AI_PILOT_MAX_REQUESTS'))
    reserve = int(json.loads(get('JUNE_MODEL_POLICY'))[MODEL])
    if not (0 <= maximum <= 500000 and 0 <= count <= 50 and reserve == 10000):
        raise SystemExit('Unexpected policy. No dispatch authorized.')
    result = read('/d1/database/' + DB + '/query', [window['opens']] * 2)
    if len(result) != 1 or not result[0]['success']:
        raise SystemExit('Missing D1 aggregate')
    rows = result[0]['results']
    for row in rows:
        if (row['state'] not in ('running', 'complete', 'rejected', 'uncertain') or
                set(row) != {'state','requests','reserved_micro_usd','input_tokens','output_tokens',
                             'unknown_usage','since_open','previous_micro_usd'} or
                not all(v is None or type(v) is int for k,v in row.items() if k != 'state')):
            raise SystemExit('Unexpected aggregate')
    total = sum(r['reserved_micro_usd'] for r in rows)
    used = sum(r['requests'] for r in rows)
    current = sum(r['since_open'] for r in rows)
    matches = (used-current == window['previousRequests'] and
               sum(r['previous_micro_usd'] for r in rows) == window['previousMicroUsd'])
    active = window['opens'] <= time.time()*1000 < window['expires']
    return dict(project=PROJECT, origin=ORIGIN, deployment=deployment['id'], sha=sha, binding=DB,
                configured_model_matches=get('JUNE_DEFAULT_MODEL') == MODEL,
                window={k:window[k] for k in required}, active=active, history_matches=matches,
                maximum_micro_usd=maximum, request_limit=count, per_request_reservation=reserve,
                states=rows, total_reserved_micro_usd=total, remaining_reservation_capacity=max(0, maximum-total),
                global_request_upper_bound=max(0,min(count-used, (maximum-total)//reserve,
                                                     window['requests']-current)) if matches and active else 0,
                provider_charges=None, billing_reconciled=False)


if __name__ == '__main__':
    try:
        print(json.dumps(audit(connection()), indent=2))
    except urllib.error.HTTPError as error:
        sys.exit('Cloudflare HTTP %d. No response body logged.' % error.code)
    except Exception as error:
        sys.exit('Audit failed closed: ' + type(error).__name__)
