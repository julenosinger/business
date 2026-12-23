"""Run the built UI with disposable workerd/D1; only the external model is a synthetic fixture."""
import argparse
import tempfile
from copilot import fixtures, HEAD
import json
import mimetypes
import os
import re
import hashlib
import subprocess
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright, expect

def run(args):
    server = subprocess.Popen(['node','--experimental-strip-types','scripts/preview-copilot-fixture.ts'],stdout=subprocess.PIPE,text=True)
    try:
        config = json.loads(server.stdout.readline())
        base = config['origin']
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=args.chromium)
            ctx = browser.new_context(service_workers='block')
            def serve(route):
                req = route.request
                url = urlsplit(req.url)
                if base != url.scheme+'://'+url.netloc:
                    return route.abort()
                if url.path.startswith('/api/'):
                    hdr={k:v for k,v in req.all_headers().items() if k in ['cookie','origin','content-type','x-gbos-csrf']}
                    q=Request('http://127.0.0.1:'+str(config['port'])+url.path,method=req.method,headers=hdr,data=req.post_data_buffer)
                    try:r=urlopen(q)
                    except HTTPError as e:r=e
                    with r:return route.fulfill(status=r.status,headers=dict(r.headers),body=r.read())
                f=args.dist/url.path.lstrip('/')
                if not f.is_file(): f=args.dist/'index.html'
                return route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
            ctx.route('**/*',serve)
            products=[{'id':str(i),'sku':f'S{i:04}','name':f'Original {i}','category':'Test','unit':'ea','price':1,'stock':100,'cost':0.1,'costCurrency':'USDC','minStock':0,'environment':'mainnet'} for i in range(132,147)]
            fixture=json.dumps({'products':products,'settings':{'company':'Synthetic','owner':'Local operator','currency':'USDC','aiWorkspaceId':config['profile']}})
            ctx.add_init_script("localStorage.setItem('gbos:lang','en');if(!localStorage.getItem('gbos:v1'))localStorage.setItem('gbos:v1',"+json.dumps(fixture)+")")
            p=ctx.new_page()
            p.goto(base+'/chatbot')
            # Legacy protocol coverage only. The separate pilot journey uses no credentials.
            expect(p.locator('input[type=password]')).to_have_count(0)
            expect(p.get_by_role('button',name='Connect',exact=True)).to_have_count(0)
            login=p.evaluate("""async secret=>(await fetch('/api/copilot/login',{method:'POST',
              headers:{'Content-Type':'application/json','x-gbos-csrf':'1'},body:JSON.stringify({secret})})).status""",config['secret'])
            assert login==200
            assert any(c['name']=='__Host-gbos_ai' and c['httpOnly'] and c['secure'] for c in ctx.cookies())
            p.reload()
            p.get_by_label('Allow a proposal for review in this message').check()
            p.get_by_label('Type your message').fill('Prepare a customer named Synthetic merchant')
            p.get_by_role('button',name='Send',exact=True).click()
            p.get_by_role('button',name='Review proposal').click()
            p.get_by_role('button',name='Confirm ERP entry').click()
            p.get_by_role('status').filter(has_text='Committed · june-').wait_for()
            p.reload()
            expect(p.get_by_label('Sign out')).to_be_visible()
            head=p.evaluate("""async()=>{const db=await new Promise((ok,err)=>{const r=indexedDB.open('gbos:erp:v2');r.onsuccess=()=>ok(r.result);r.onerror=err});try{return await new Promise(ok=>{const r=db.transaction('state').objectStore('state').get('head');r.onsuccess=()=>ok(r.result.data)})}finally{db.close()}}""")
            assert len(head['contacts'])==1 and head['contacts'][0]['name']=='Synthetic merchant'
            receipts=head['enterpriseReceipts']
            assert len(receipts)==1 and receipts[0]['providerActor']=='browser-reviewer' and receipts[0]['records']==[head['contacts'][0]['id']]
            with tempfile.TemporaryDirectory() as d:
                files=Path(d)
                fixtures(files)
                def upload(name):
                    p.get_by_role('button',name='Documents and operations',exact=True).click()
                    with p.expect_file_chooser() as dialog:
                        p.get_by_role('dialog').locator('input[type=file]').click()
                    dialog.value.set_files(files/name)
                    expect(p.locator('[data-attachment-state]')).to_have_attribute('data-attachment-state','ready')
                upload('delivery.docx')
                p.get_by_label('Excerpt for external analysis by June').fill('Synthetic DOCX delivery evidence')
                p.get_by_role('button',name='Authorize excerpt and review message').click()
                p.get_by_role('button',name='Send',exact=True).click()
                p.get_by_text('Synthetic excerpt received.',exact=True).wait_for()
                upload('batch.csv')
                p.get_by_role('button',name='Use column headers only').click()
                p.get_by_role('button',name='Authorize excerpt and review message').click()
                p.get_by_label('Allow a proposal for review in this message').check()
                p.get_by_role('button',name='Send',exact=True).click()
                expect(p.get_by_role('button',name='Review proposal')).to_have_count(2)
                p.get_by_role('button',name='Review proposal').last.click()
                p.get_by_role('button',name='Review import (132)').click()
                other=ctx.new_page()
                other.goto(base+'/sales')
                other.get_by_role('button',name=re.compile('Original 132')).click()
                other.get_by_role('button',name='On credit',exact=True).click()
                other.get_by_role('button',name='Record credit sale').click()
                other.get_by_text('Sale recorded as a receivable.',exact=True).first.wait_for()
                other.close()
                p.get_by_role('button',name='Confirm ERP entry').click()
                p.get_by_role('status').filter(has_text='Check the attachment').wait_for()
                audit=p.evaluate(HEAD)
                assert len(audit['sales'])==len(audit['accounts'])==1 and len(audit['products'])==15 and len(audit['enterpriseReceipts'])==1
                p.get_by_label('Allow a proposal for review in this message').check()
                p.get_by_label('Type your message').fill('Prepare updated import '+json.dumps({'source':hashlib.sha256((files/'batch.csv').read_bytes()).hexdigest()[:24],'sheetIndex':0,'excerpt':'SKU,Product name,Price'},separators=(',',':')))
                p.get_by_role('button',name='Send',exact=True).click()
                expect(p.get_by_role('button',name='Review proposal')).to_have_count(3)
                p.get_by_role('button',name='Review proposal').last.click()
                p.get_by_text('Rows 150 · New 132 · Existing 15 · Invalid 3').wait_for()
                p.get_by_role('button',name='Review import (132)').click()
                p.get_by_role('button',name='Confirm ERP entry').click()
                p.get_by_role('status').filter(has_text='Committed · june-').wait_for()
                p.reload()
                success=p.evaluate('''async()=>{const db=await new Promise(ok=>{const r=indexedDB.open('gbos:erp:v2');r.onsuccess=()=>ok(r.result)});try{return await new Promise(ok=>{const r=db.transaction('state').objectStore('state').get('head');r.onsuccess=()=>ok(r.result.data)})}finally{db.close()}}''')
                assert len(success['products'])==147 and len(success['enterpriseReceipts'])==2
                assert len(success['enterpriseReceipts'][-1]['records'])==132 and success['ledger']==audit['ledger'] and success['accounts']==audit['accounts']
                assert [p for p in success['products'] if p['id'] in {str(i) for i in range(132,147)}]==audit['products']
                assert len(success['sales'])==1 and success['sales'][0]['total']==1 and success['sales'][0]['cogs']==0.1
                print('Chromium: concurrent POS, stale provider plan rejected, fresh authorized import committed. DOCX consent, header-only mapping, 132/15/3, review, actual 132 products, unchanged ledger and prior products verified.')
            p.get_by_role('button',name='Sign out').click()
            expect(p.get_by_role('button',name='Sign out')).to_have_count(0)
            assert not any(c['name']=='__Host-gbos_ai' for c in ctx.cookies())
            assert not p.evaluate("async()=>(await (await fetch('/api/copilot/status')).json()).authenticated")
            browser.close()
            print('Chromium: real D1 login, June fixture completion, review, authorized IndexedDB transaction, session persistence, one receipt and logout verified.')
    finally:
        server.terminate()
        server.wait(timeout=15)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,default=Path('dist'))
    parser.add_argument('--chromium',default=os.environ.get('CHROMIUM','/usr/bin/chromium'))
    run(parser.parse_args())
