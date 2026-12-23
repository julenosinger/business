"""Loopback-only Chromium acceptance. Existing ERP session, never a Copilot login."""
import json
import os
import sys
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
origin = cfg["origin"]
dist = Path("dist").resolve()
loop = f"http://127.0.0.1:{cfg['port']}"
calls = []

def route_request(route):
    r = route.request
    url = urlsplit(r.url)
    if url.scheme + "://" + url.netloc != origin:
        return route.abort()
    if url.path.startswith('/api/'):
        safe = {k:v for k,v in r.all_headers().items() if k in ('origin','cookie','content-type','x-gbos-csrf')}
        res = route.fetch(url=loop + url.path, headers=safe, max_redirects=0)
        calls.append([r.method, url.path, res.status])
        return route.fulfill(response=res)
    file = (dist / url.path[1:]).resolve()
    if not file.is_relative_to(dist) or not file.is_file():
        file = dist/'index.html'
    route.fulfill(path=file, content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox'])
    for width,lang,theme in [(1440,'en','light'),(390,'pt','dark')]:
        ctx=browser.new_context(viewport={'width':width,'height':860},service_workers='block')
        ctx.route('**/*', route_request)
        ctx.add_init_script(f"""localStorage.setItem('gbos:lang','{lang}');localStorage.setItem('gbos:theme','{theme}');""")
        if os.environ.get('STAGING_DELAY_ERP') == '1':
            # Preserve real HTTP, origin, body and cookies. Only delay the ERP status reply
            # so Copilot learns about the signed-in identity before the surrounding shell.
            ctx.add_init_script("""{
              const send=window.fetch.bind(window)
              window.fetch=async (...args)=>{
                const response=await send(...args)
                if(String(args[0]?.url??args[0]).includes('/api/chat/status?workspace=2')){
                  await new Promise(resolve=>setTimeout(resolve,720))
                }
                return response
              }
            }""")
        page=ctx.new_page()
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(origin+'/')
        # Exchange a disposable ERP user's credentials once via the ordinary ERP API.
        # No injected cookies, pre-authenticated profile or client-specified org.
        assert page.evaluate("""async (secret)=>(await fetch('/api/auth/login',{method:'POST',
          headers:{'content-type':'application/json','x-gbos-csrf':'1'},body:JSON.stringify({secret})})).status""",cfg['secret'])==200
        page.goto(origin+'/chatbot?mode=tools')
        source=page.get_by_label('Data source' if lang=='en' else 'Fonte',exact=True)
        expect(page.get_by_text('June · Usage policy required' if lang=='en' else 'June · Aguardando política de uso',exact=True).first).to_be_visible()
        source.select_option('server_verified')
        if os.environ.get('STAGING_DELAY_ERP') == '1':
            expect(page.get_by_role('button', name='Sign out' if lang=='en' else 'Sair', exact=True).first).to_be_visible()
            expect(source).to_have_value('server_verified')
        page.get_by_label('Report' if lang=='en' else 'Relatório',exact=True).select_option('accounting')
        expect(page.get_by_text('ERP session organization · estockmerge-staging' if lang=='en' else 'Empresa da sessão do ERP · estockmerge-staging')).to_be_visible()
        page.get_by_role('button', name='Run report' if lang=='en' else 'Executar relatório').click()
        expect(page.get_by_role('region',name='Report result' if lang=='en' else 'Resultado do relatório')).to_be_visible()
        assert page.locator('input[type=password]').count()==0
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        if os.environ.get('STAGING_SHOTS'):
            page.screenshot(path=os.path.join(os.environ['STAGING_SHOTS'],f'staging-{lang}.png'))
        page.reload()
        expect(source).to_be_visible()
        expect(page.get_by_text('June · Usage policy required' if lang=='en' else 'June · Aguardando política de uso',exact=True).first).to_be_visible()
        source.select_option('server_verified')
        if os.environ.get('STAGING_DELAY_ERP') == '1':
            expect(page.get_by_role('button', name='Sign out' if lang=='en' else 'Sair', exact=True).first).to_be_visible()
            expect(source).to_have_value('server_verified')
        expect(page.get_by_text('ERP session organization · estockmerge-staging' if lang=='en' else 'Empresa da sessão do ERP · estockmerge-staging')).to_be_visible()
        page.get_by_role('button',name='Sign out' if lang=='en' else 'Sair',exact=True).first.click()
        expect(page.get_by_text('June · App session unavailable' if lang=='en' else 'June · Sessão da aplicação indisponível',exact=True).first).to_be_visible()
        assert not errors and not page.evaluate("document.cookie.includes('gbos_session')")
        ctx.close()
        print(width,lang,theme,'ERP cookie → Copilot → authorized server report → refresh passed')
    browser.close()
assert not any('/api/copilot/'+op in path for _,path,_ in calls for op in ('login','session','chat'))
assert calls.count(['POST','/api/ai/tools/run',200])==2
