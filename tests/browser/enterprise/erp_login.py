"""Browser login from a clean profile against the disposable Pages + D1 + Bun chain."""
from http.client import HTTPConnection
import json
import mimetypes
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
origin = cfg['origin']
assert origin == 'https://rc.estockmerge-erp-staging.pages.dev'
dist = Path('dist').resolve()
port = int(cfg['port'])
routes = ('dashboard', 'accounting', 'finance', 'sales', 'services', 'services/agenda',
          'services/work-orders', 'stock', 'purchases', 'logistics', 'customers', 'suppliers',
          'employees', 'treasury', 'reports', 'agents', 'settings', 'chatbot')

def exercise(browser, width, lang, theme):
    en = lang == 'en'
    ctx = browser.new_context(viewport={'width':width, 'height':860}, service_workers='block')
    ctx.add_init_script(f"localStorage.setItem('gbos:lang','{lang}');localStorage.setItem('gbos:theme','{theme}')")
    calls, errors = [], []
    def serve(route):
        req = route.request
        u = urlsplit(req.url)
        if u.scheme+'://'+u.netloc != origin:
            return route.abort()
        if u.path.startswith('/api/'):
            h = {k:v for k,v in req.all_headers().items() if k in ('cookie','origin','content-type','x-gbos-csrf')}
            if u.path == '/api/auth/login':
                assert req.method == 'POST' and not u.query and h['origin'] == origin
                assert h['x-gbos-csrf']=='1' and list(req.post_data_json)==['secret']
            # A stateless local transport. route.fetch also stores Set-Cookie for
            # the loopback destination in Chromium's cookie jar.
            remote = HTTPConnection('127.0.0.1', port, timeout=12)
            try:
                remote.request(req.method, u.path + ('?'+u.query if u.query else ''), req.post_data_buffer, h)
                reply = remote.getresponse()
                headers = {k:v for k,v in reply.getheaders() if k.lower() not in
                           ('content-length','transfer-encoding','connection','keep-alive')}
                calls.append((u.path,reply.status))
                return route.fulfill(status=reply.status, headers=headers, body=reply.read())
            finally:
                remote.close()
        path=(dist / u.path.lstrip('/')).resolve()
        if not path.is_relative_to(dist) or not path.is_file():
            path=dist/'index.html'
        return route.fulfill(path=path, content_type=mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
    ctx.route('**/*', serve)
    page = ctx.new_page()
    page.on('pageerror', lambda _:errors.append('pageerror'))
    def button(p, name):
        return p.get_by_role('button',name=name,exact=True)
    def snapshot(stage):
        # Optional evidence contains only an empty form or synthetic aggregates.
        folder=os.environ.get('ERP_EVIDENCE_DIR')
        if folder:
            out=Path(folder)
            out.mkdir(exist_ok=True,parents=True)
            assert not page.evaluate("s=>document.body.innerText.includes(s)",cfg['secret'])
            assert page.locator('input[type=password]').count()==0 or not page.locator('input[type=password]').input_value()
            page.screenshot(path=str(out / f'{width}-{lang}-{theme}-{stage}.png'),animations='disabled')
    enter='Sign in to ERP' if en else 'Entrar no ERP'
    leave='Sign out' if en else 'Sair'
    title='ERP password' if en else 'Senha do ERP'
    policy='Usage policy required' if en else 'Aguardando política de uso'
    anonymous='App session unavailable' if en else 'Sessão da aplicação indisponível'
    assert not ctx.cookies()
    page.goto(origin+'/dashboard')
    button(page,enter).click()
    dialog = page.get_by_role('dialog',name=enter)
    field = dialog.get_by_label(title)
    expect(field).to_be_visible()
    assert field.get_attribute('type')=='password'
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    submit = button(dialog,'Sign in' if en else 'Entrar')
    page.wait_for_function("""() => {
      const form = document.querySelector('[role="dialog"]')
      return form && getComputedStyle(form).opacity === '1' &&
          form.getBoundingClientRect().bottom <= innerHeight + 0.5
    }""")
    snapshot('erp')
    field.fill('invalid-synthetic-password')
    submit.click()
    expect(dialog.get_by_role('alert')).to_be_visible()
    expect(field).to_have_value('')
    assert ('/api/auth/login',401) in calls and not ctx.cookies()
    field.fill(cfg['secret'])
    submit.click()
    expect(button(page,leave)).to_be_visible()
    expect(dialog).not_to_be_visible()
    cookies = [c for c in ctx.cookies() if c['name']=='gbos_session']
    assert len(cookies)==1 and cookies[0]['secure'] and cookies[0]['httpOnly'] and cookies[0]['sameSite']=='Lax'
    assert cookies[0]['domain']==urlsplit(origin).hostname
    assert not page.evaluate("""s=> JSON.stringify([localStorage,sessionStorage,location.href,document.body.innerText]).includes(s)""",cfg['secret'])
    assert page.evaluate("document.cookie.indexOf('gbos_session')<0")
    for path in routes:
        page.goto(origin+'/'+path)
        expect(button(page,leave)).to_be_visible()
        expect(page.locator('main')).to_be_visible()
        assert page.locator('main').inner_text().strip(), path
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),path
    expect(page.get_by_text('June · '+policy,exact=True).first).to_be_visible()
    assert page.locator('input[type=password]').count()==0
    agent = page.get_by_label('Select agent' if en else 'Selecionar agente',exact=True)
    assert agent.locator('option').count()>=13
    agent.select_option('template:accounting')
    composer = page.get_by_label('Type your message' if en else 'Escreva sua mensagem')
    composer.fill('Synthetic financial question')
    button(page,'Send' if en else 'Enviar').click()
    expect(page.get_by_role('alert').filter(has_text=policy)).to_be_visible()
    expect(composer).to_have_value('Synthetic financial question')
    if width == 390:
        menu = button(page,'Open menu' if en else 'Abrir menu')
        wallet = button(page,'Connect wallet' if en else 'Conectar carteira')
        assert abs(menu.bounding_box()['y'] - wallet.bounding_box()['y']) < 3
        expect(button(page,'Send' if en else 'Enviar')).to_be_in_viewport()
    snapshot('copilot')
    page.goto(origin+'/chatbot?mode=tools')
    expect(page.get_by_text('June · '+policy,exact=True).first).to_be_visible()
    page.get_by_label('Data source' if en else 'Fonte',exact=True).select_option('server_verified')
    page.get_by_label('Report' if en else 'Relatório',exact=True).select_option('accounting')
    button(page,'Run report' if en else 'Executar relatório').click()
    report=page.get_by_role('region',name='Report result' if en else 'Resultado do relatório')
    expect(report).to_be_visible()
    assert ('/api/ai/tools/run',200) in calls
    snapshot('report')
    second=ctx.new_page()
    second.goto(origin+'/agents')
    expect(button(second,leave)).to_be_visible()
    second.reload()
    button(second,leave).click()
    expect(button(page,enter)).to_be_visible()
    expect(report).not_to_be_visible()
    expect(page.get_by_text('June · '+anonymous,exact=True).first).to_be_visible()
    assert not [c for c in ctx.cookies() if c['name']=='gbos_session']
    assert calls.count(('/api/auth/login',200))==1 and calls.count(('/api/auth/logout',200))==1
    assert not [path for path,status in calls if path in ['/api/copilot/chat','/api/copilot/login','/api/copilot/session']]
    before = len(calls)
    for path in ('/?invoice=invalid', '/checkout/'+'a'*43):
        page.goto(origin+path)
        expect(page.locator('body')).not_to_have_text('')
        expect(button(page,enter)).to_have_count(0)
    assert not [p for p,_ in calls[before:] if p.startswith('/api/auth/') or p.startswith('/api/copilot/')]
    assert not errors
    ctx.close()
    print(width,lang,theme,'ERP UI login, 18 internal routes, two public entry points, signed tools, zero dispatch and cross-tab logout OK')

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'))
    try:
        for args in [(1440,'en','light'),(390,'pt','dark'),(1440,'pt','dark'),(390,'en','light')]:
            exercise(browser,*args)
    finally:
        browser.close()
