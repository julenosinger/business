"""Local built application only. Never attach to an existing browser or an external origin."""
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ORIGIN = "https://preserve.invalid"
DIST = Path("dist").resolve(strict=True)
SNAPSHOT = """async () => {
  const db = await new Promise((ok,no) => {
    const o = indexedDB.open('gbos:erp:v2')
    o.onupgradeneeded=()=>o.transaction.abort()
    o.onsuccess=()=>ok(o.result)
    o.onerror=no
  })
  try {
    return await new Promise((ok,no)=>{
      const t=db.transaction("state","readonly"), s=t.objectStore('state')
      const keys=s.getAllKeys(), items=s.getAll()
      t.onabort=no
      t.oncomplete=()=>ok({keys:keys.result,items:items.result,local:{...localStorage},tab:{...sessionStorage}})
    })
  } finally {db.close()}
}"""

def check(browser, language, theme, width, directory):
    en = language == 'en'
    context = browser.new_context(service_workers="block", accept_downloads=True, viewport={"width":width,"height":840})
    def serve(route):
        req = route.request
        url = urlsplit(req.url)
        if req.method != 'GET' or not req.url.startswith(ORIGIN + '/') or url.path.startswith('/api/'):
            return route.abort()
        file = (DIST/url.path.lstrip('/')).resolve()
        if DIST not in file.parents:
            return route.abort()
        if not file.is_file():
            file = DIST/'index.html'
        route.fulfill(body=file.read_bytes(),content_type=mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
    context.route('**/*',serve)
    data = dict(settings=dict(company='SYNTHETIC',owner='Test',currency='USDC'),products=[
        dict(id='p1',sku='sample',name='Synthetic',unit='ea',price=0.2,stock=98,cost=0.1,
             costCurrency='USDC',minStock=0,environment='mainnet')])
    context.add_init_script("for (const [k,v] of Object.entries("+json.dumps(
        {'gbos:lang':language,'gbos:theme':theme,'gbos:v1':json.dumps(data),'gbos:lastBackup':'123'})+
        ")) if(!localStorage.getItem(k)) localStorage.setItem(k,v)")
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(type(e).__name__))
    page.set_default_timeout(15000)
    page.goto(ORIGIN+'/settings')
    panel=page.get_by_role('region',name='Local preservation' if en else 'Preservação local')
    check_btn=panel.get_by_role('button',name='Check without changes' if en else 'Conferir sem alterar')
    save_btn=panel.get_by_role('button',name='Save local copy' if en else 'Salvar cópia local')
    check_btn.wait_for()
    before=page.evaluate(SNAPSHOT)
    assert before['keys']==['head'] and before['local']['gbos:lastBackup']=='123'
    writes=[]
    page.on('request',lambda r: writes.append(r.method) if r.method!='GET' else None)
    check_btn.click()
    digest=panel.get_by_test_id('preservation-digest').inner_text()
    assert save_btn.is_disabled()
    panel.locator('summary').click()
    assert panel.locator('dt').count()==36
    panel.get_by_role('checkbox').check()
    with page.expect_download() as download:
        save_btn.click()
    target=directory/'isolated.json'
    download.value.save_as(target)
    assert hashlib.sha256(target.read_bytes()).hexdigest()==digest
    assert json.loads(json.loads(target.read_text())['body'])['data']==before['items'][0]['data']
    assert page.evaluate(SNAPSHOT)==before and not errors and not writes
    def tool(action,*args):
        return subprocess.run(['node','infra/real-recovery/conferir.mjs',action,str(target),*args],
                              capture_output=True,check=False)
    assert tool('verify','a'*64).returncode==1
    assert tool('verify',digest).returncode==0
    dest=directory/'independent'
    result=tool('drill',digest,str(dest))
    assert result.returncode==0 and json.loads(result.stdout)['drill']
    reconstructed=(dest/'records.json').read_bytes()
    receipt=json.loads((dest/'verified.json').read_bytes())
    assert receipt['sourceSHA256']==digest and receipt['recordsSHA256']==hashlib.sha256(reconstructed).hexdigest()
    assert receipt['pendingSHA256']==hashlib.sha256((dest/'pending-evidence.json').read_bytes()).hexdigest()
    assert json.loads(reconstructed)['data']==before['items'][0]['data']
    assert tool('drill',digest,str(dest)).returncode==1
    assert (dest/'records.json').read_bytes()==reconstructed
    assert not (dest/'backup.json').exists()
    # Rehydrate the synthetic copy in an empty isolated profile only. No cookies or pending submissions.
    isolated=browser.new_context(service_workers='block')
    isolated.route('**/*',serve)
    isolated.add_init_script("localStorage.setItem('gbos:v1',"+json.dumps(json.dumps(json.loads(reconstructed)['data']))+")")
    fresh=isolated.new_page()
    fresh.goto(ORIGIN+'/settings')
    fresh.locator('section[aria-label]').filter(has_text='SYNTHETIC').first.wait_for(timeout=15000)
    restored=fresh.evaluate(SNAPSHOT)
    assert restored['keys']==['head']
    assert restored['items'][0]['data']==before['items'][0]['data']
    assert not any(k.startswith('gbos:submitted:') for k in restored['local'])
    isolated.close()
    assert page.evaluate(SNAPSHOT)==before
    # A real second tab with a stale legacy writer must invalidate this export.
    second=context.new_page()
    second.goto(ORIGIN+'/settings')
    second.get_by_role('region',name='Local preservation' if en else 'Preservação local').wait_for()
    second.evaluate("localStorage.setItem('gbos:v1','{}')")
    panel.get_by_test_id('preservation-digest').wait_for(state='detached')
    assert not save_btn.count() and not errors
    context.close()
    print(width,language,theme,'unchanged IDB + local/session storage, independent drill, overwrite and stale tab denied')

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ['CHROMIUM'])
    try:
        for locale,mode,w in [('pt','dark',390),('en','light',1440),('pt','light',1440),('en','dark',390)]:
            with tempfile.TemporaryDirectory() as tmp:
                check(b,locale,mode,w,Path(tmp))
    finally:
        b.close()
