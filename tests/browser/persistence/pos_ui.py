"""Exercise the actual bundled React POS and Reconciliation UI with shared synthetic storage."""
import argparse
import asyncio
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright

HEAD = """async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('gbos:erp:v2');q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
try{return await new Promise((r,j)=>{const q=db.transaction('state').objectStore('state').get('head');q.onsuccess=()=>r(q.result.data);q.onerror=()=>j(q.error)})}
finally{db.close()}}"""

async def run(args):
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=args.chromium)
        context=await browser.new_context(service_workers='block')
        origin='https://pos-ui.invalid'
        async def serve(route):
            u=urlsplit(route.request.url)
            if u.hostname!='pos-ui.invalid' or u.path.startswith('/api/') or route.request.method!='GET':
                return await route.abort()
            f=args.dist/u.path.lstrip('/')
            if not f.is_file(): f=args.dist/'index.html'
            await route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f.name)[0])
        await context.route('**/*',serve)
        product=dict(id='synthetic-item',name='Synthetic widget',sku='POS',stock=100,unit='ea',minStock=0,price=.2,cost=.1,costCurrency='USDC',category='Test',environment='mainnet')
        old={**product,'id':'old','sku':'LEG','name':'Legacy widget','costCurrency':None}
        seed=json.dumps({'products':[product,old],'settings':{'currency':'USDC','owner':'Synthetic reviewer'}})
        await context.add_init_script("localStorage.setItem('gbos:lang','en');if(!localStorage.getItem('gbos:v1'))localStorage.setItem('gbos:v1',"+json.dumps(seed)+")")
        async def prepare(product_name):
            page=await context.new_page()
            await page.goto(origin+'/sales')
            await page.get_by_role('button',name=re.compile(product_name)).click()
            await page.get_by_role('button',name='On credit',exact=True).click()
            return page
        a,b=await asyncio.gather(prepare('Synthetic widget'),prepare('Synthetic widget'))
        for page in (a,b): page.set_default_timeout(7000)
        await asyncio.gather(*(page.get_by_role('button',name='Record credit sale').click() for page in (a,b)))
        await asyncio.gather(*(page.get_by_text('Sale recorded as a receivable.',exact=True).first.wait_for() for page in (a,b)))
        first=await a.evaluate(HEAD)
        assert len(first['sales'])==len(first['accounts'])==2
        assert first['products'][0]['stock']==98
        await a.close()
        await b.close()
        page=await prepare('Legacy widget')
        await page.get_by_role('button',name='Record credit sale').click()
        await page.get_by_text('Sale recorded as a receivable.',exact=True).first.wait_for()
        await page.goto(origin+'/accounting')
        await page.get_by_role('button',name='Reconciliation',exact=True).click()
        await page.get_by_role('button',name='Document COGS',exact=True).click()
        await page.get_by_label('Original unit cost').fill('0.10')
        await page.get_by_label('Documented currency').select_option('USDC')
        await page.get_by_label('Document reference').fill('Synthetic invoice 1')
        await page.get_by_label('Recovery reason').fill('Verified against original purchase document')
        if args.shots:
            args.shots.mkdir(parents=True,exist_ok=True)
            await page.screenshot(path=str(args.shots/'documented-cogs-form.png'))
        await page.get_by_role('button',name='Authorize entry').click()
        await page.wait_for_function('async()=>!!(await ('+HEAD+')()).sales[0].cogsRecoveryId')
        await page.reload()
        final=await page.evaluate(HEAD)
        assert len(final['accounts'])==len(final['sales'])==3 and final['products'][1]['stock']==99
        assert abs(sum(s['cogs'] for s in final['sales'])-0.3) < 1e-12 and final['sales'][0]['cogs']==.1
        assert final['ledger']['journal'][:len(first['ledger']['journal'])]==first['ledger']['journal']
        print('Production bundle URL intercepted locally. Both POS cashiers acknowledged. Reopened with 2 credit sales. Legacy COGS recovered from Reconciliation and persisted on refresh.')
        await browser.close()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--dist',type=Path,required=True)
    p.add_argument('--chromium')
    p.add_argument('--shots',type=Path)
    asyncio.run(run(p.parse_args()))
