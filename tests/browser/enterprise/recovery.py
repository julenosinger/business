"""Local browser-only rollback rehearsal. Both builds use the same isolated origin."""
import argparse
import json
import mimetypes
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from copilot import HEAD

parser = argparse.ArgumentParser()
parser.add_argument('--candidate', type=Path, default=Path('dist'))
parser.add_argument('--fallback', type=Path, required=True)
parser.add_argument('--chromium', default=os.environ.get('CHROMIUM'))
args = parser.parse_args()
routes = re.findall(r"^  [\w'-]+: '([^']+)'", Path('src/lib/router.ts').read_text(), re.M)
assert len(routes) == 18
origin = 'https://candidate.invalid'
dist = args.candidate

def serve(route):
    u = urlsplit(route.request.url)
    if u.hostname != 'candidate.invalid' or u.path.startswith('/api/') or route.request.method != 'GET':
        return route.abort()
    file = dist / u.path.lstrip('/')
    if not file.is_file():
        file = dist / 'index.html'
    route.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium)
    for width, language, theme in [(1440,'en','light'), (1440,'pt','dark'), (390,'en','dark'), (390,'pt','light')]:
        context = browser.new_context(service_workers='block', viewport={'width':width,'height':860})
        context.route('**/*', serve)
        product = dict(id='p1',name='Rollback fixture',sku='ROLL',stock=100,unit='ea',minStock=0,price=.2,
                       cost=.1,costCurrency='USDC',category='Test',environment='mainnet')
        seed = json.dumps({'products':[product], 'settings':{'currency':'USDC'}})
        context.add_init_script(f"""localStorage.setItem('gbos:lang','{language}');localStorage.setItem('gbos:theme','{theme}');
          if(!localStorage.getItem('gbos:v1'))localStorage.setItem('gbos:v1',{json.dumps(seed)})""")
        page = context.new_page()
        page.set_default_timeout(10000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        for path in routes + ['/checkout/fixture-only','/?invoice=invalid']:
            page.goto(origin+path, wait_until='domcontentloaded')
            page.wait_for_function("document.body.innerText.trim().length>15")
            if path in ['/chatbot','/agents','/settings']:
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), (width,path)
        if width==1440 and language=='en':
            page.goto(origin+'/sales')
            page.get_by_role('button',name=re.compile('Rollback fixture')).click()
            page.get_by_role('button',name='On credit',exact=True).click()
            page.get_by_role('button',name='Record credit sale').click()
            expect(page.get_by_text('Sale recorded as a receivable.',exact=True).first).to_be_visible()
            committed = page.evaluate(HEAD)
            assert len(committed['sales']) == len(committed['accounts']) == 1
            assert committed['products'][0]['stock'] == 99 and committed['ledger']['journal']
            assert page.evaluate("localStorage.getItem('gbos:v1')") == seed
            for dist in [args.fallback, args.candidate]:
                page.close()
                page = context.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(origin+'/stock')
                expect(page.get_by_text('Rollback fixture',exact=True).first).to_be_visible()
                assert page.evaluate(HEAD) == committed
            print('Same-origin RC -> compatible fallback -> RC preserved every committed field after sale.')
        assert not errors, errors
        print(width, language, theme, len(routes)+2, 'routes rendered; no page errors.')
        context.close()
    browser.close()
