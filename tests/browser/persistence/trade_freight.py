"""Disposable Chromium profile only. No wallets, payments, imported records or hosted writes."""
import argparse
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

HEAD = """async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('gbos:erp:v2');q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
try{return await new Promise((r,j)=>{const q=db.transaction('state').objectStore('state').get('head');q.onsuccess=()=>r(q.result.data);q.onerror=()=>j(q.error)})}
finally{db.close()}}"""

def workflow(browser, args, width, lang):
    ctx = browser.new_context(viewport={'width':width,'height':880}, locale='pt-BR', service_workers='block')
    page=ctx.new_page()
    page.set_default_timeout(7500)
    name=f'{lang}-{width}'
    errors,network,writes=[],[],[]
    page.on('pageerror',lambda e:errors.append(e.name))
    page.on('console',lambda m:errors.append(m.text[:95]) if m.type=='error' else None)
    def observe(r):
        if r.status>=400:network.append([urlsplit(r.url).path,r.status])
    page.on('response',observe)
    def protect(route):
        if route.request.method not in ['GET','HEAD','OPTIONS']:
            writes.append(urlsplit(route.request.url).path)
            return route.abort()
        return route.continue_()
    ctx.route('**/*', protect)
    def t(a,b):return a if lang=='pt' else b
    def btn(label):return page.get_by_role('button',name=label,exact=True).first
    def click(label):
        btn(label).click()
        page.wait_for_timeout(320)
    def visit(route):
        print(name,route,flush=True)
        r=page.goto(args.origin+route,wait_until='domcontentloaded',timeout=65000)
        assert r.status==200
        page.locator('main').wait_for(timeout=45000)
        page.wait_for_timeout(380)
    def read():return page.evaluate(HEAD)
    def photo(title):
        page.wait_for_timeout(300)
        for toast in page.locator('[data-sonner-toast]:visible').all():
            toast.wait_for(state='hidden',timeout=7000)
        sizes=page.evaluate("()=>[innerWidth,document.documentElement.scrollWidth,...Array.from(document.querySelectorAll('[role=dialog]')).map(d=>d.scrollWidth-d.clientWidth)]")
        assert sizes[1]<=sizes[0]+1 and all(w<=1 for w in sizes[2:]),(title,sizes)
        page.screenshot(path=str(args.shots/f'{name}-{title}.png'),animations='disabled')
    dialog=page.get_by_role('dialog')
    def field(pt,en):return dialog.get_by_label(re.compile('^'+t(pt,en),re.I)).first
    def save():
        click(t('Salvar','Save'))
        expect(dialog).to_have_count(0)
    try:
        visit('/stock')
        assert not read()['sales'] and not read()['purchases'] and not read()['products']
        if lang=='en':
            page.locator('header button[aria-pressed]:visible').filter(has_text=re.compile('^en$',re.I)).first.click()
        if width<720:
            click(t('Usar tema escuro','Use dark theme'))
        for sku,qty in [('QA-Tire',0),('QA-Delivery',6)]:
            click(t('Novo produto','New product'))
            field('Nome','Name').fill(sku)
            field('SKU','SKU').fill(sku)
            dialog.get_by_role('button',name=t('Preços','Prices')).click()
            field('Custo médio contábil','Average accounting cost').fill('70')
            field('Preço de venda','Sale price').fill('90')
            dialog.get_by_role('button',name=t('Estoque','Stock')).click()
            field('Quantidade disponível','Available quantity').fill(str(qty))
            save()
        visit('/purchases')
        def box(p):return p.get_by_test_id('trade-freight')
        def item(p,key):return p.locator('[data-freight="'+key+'"]')
        def choose(p,key,v):item(p,key).select_option(v)
        def fill(p,key,v):item(p,key).fill(v)
        def expand(p):
            box(p).locator('summary').click()
            choose(p,'use','yes')
            choose(p,'provider','other')
            fill(p,'providerName','Transport QA')
        def picture(s):
            box(page).evaluate("(el)=>el.scrollIntoView({block:'center'})")
            photo(s)
            page.set_viewport_size({'width':width,'height':int(box(page).bounding_box()['height'])+440})
            box(page).evaluate("(el)=>el.scrollIntoView({block:'center',behavior:'instant'})")
            page.wait_for_timeout(250)
            box(page).screenshot(path=str(args.shots/f'{name}-{s}-detail.png'),animations='disabled')
            page.set_viewport_size({'width':width,'height':880})
        page.get_by_label(t('Produto','Product'),exact=True).first.select_option(label='QA-Tire')
        page.get_by_label(t('Quantidade','Quantity'),exact=True).first.fill('10')
        page.get_by_label(t('Custo unitário','Unit cost'),exact=True).first.fill('70')
        expand(page)
        fill(page,'amount','30')
        record=btn(t('Registrar compra','Record purchase'))
        expect(record).to_be_disabled()
        choose(page,'treatment','inventory')
        choose(page,'payment','later')
        fill(page,'reference','IN-QA')
        expect(record).to_be_enabled()
        picture('acquisition')
        before_purchase=read()
        # Deliberately abort one write in this disposable profile. No substitute database.
        page.evaluate("""() => {
          const put = IDBObjectStore.prototype.put
          window.aborted = 0
          IDBObjectStore.prototype.put = function(...args){
            const request = put.apply(this,args)
            if (this.name === 'state' && !window.aborted) {
              window.aborted++
              this.transaction.abort()
              IDBObjectStore.prototype.put=put
            }
            return request
          }
        }""")
        record.click()
        page.wait_for_function('() => window.aborted === 1')
        page.wait_for_timeout(400)
        assert read()==before_purchase
        page.screenshot(path=str(args.shots/f'{name}-storage-abort.png'))
        record.dblclick()
        page.wait_for_timeout(850)
        page.reload()
        page.locator('main').wait_for(timeout=45000)
        def stock(r,n):return next(i for i in r['products'] if i['sku']==n)
        d=read()
        assert len(d['purchases'])==1
        assert stock(d,'QA-Tire')['cost']==73 and stock(d,'QA-Tire')['stock']==10
        assert sorted(a['amount'] for a in d['accounts'])==[30,700]
        start=len(d['moves'])
        visit('/sales')
        def add(p,n):
            p.locator('button').filter(has_text=n).first.click()
        finish=t('Registrar e confirmar pagamento','Record and confirm payment')
        add(page,'QA-Tire')
        add(page,'QA-Tire')
        click(finish)
        d=read()
        assert len(d['sales'])==1 and d['sales'][0]['total']==180 and d['sales'][0]['cogs']==146
        assert stock(d,'QA-Tire')['stock']==8
        def quote(p,ref,charged,cost):
            add(p,'QA-Delivery')
            if not box(p).evaluate('el=>el.open'):box(p).locator('summary').click()
            choose(p,'use','yes')
            if charged:
                choose(p,'mode','charge')
                fill(p,'charge','10')
                expect(p.get_by_role('button',name=finish,exact=True).first).to_be_disabled()
                choose(p,'role','principal')
            choose(p,'provider','other')
            fill(p,'providerName','Transport QA')
            fill(p,'reference',ref)
            if cost:
                fill(p,'amount','7')
                choose(p,'payment','later')
            expect(p.get_by_role('button',name=finish,exact=True).first).to_be_enabled()
        for ref,charge,cost in [('charge',True,False),('merchant',True,True),('free',False,True)]:
            quote(page,ref,charge,cost)
            if cost:picture(ref)
            click(finish)
            after=read()
            s=after['sales'][0]
            assert s['delivery']['terms']['reference']==ref and s['total']==(100 if charge else 90)
            assert s['cogs']==70 and int(s['delivery']['cost'])==(7000000 if cost else 0)
            assert s['total']-s['cogs']-int(s['delivery']['cost'])//1000000=={'charge':30,'merchant':23,'free':13}[ref]
        # Two independent cart identities with the same carrier document. Race the actual buttons.
        second=ctx.new_page()
        second.on('pageerror',lambda e:errors.append(e.name))
        second.goto(args.origin+'/sales',wait_until='domcontentloaded',timeout=65000)
        second.locator('main').wait_for(timeout=45000)
        for p in (page,second):quote(p,'retry',True,True)
        page.evaluate("""async()=>{await new Promise(ok=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(done=>{window.releaseRace=done;ok()}))})}""")
        try:
            for p in (page,second):
                p.get_by_role('button',name=finish,exact=True).first.dblclick()
            page.wait_for_timeout(220)
            assert len(read()['sales'])==4
        finally:
            page.evaluate('window.releaseRace()')
        page.wait_for_timeout(1400)
        second.close()
        page.reload()
        page.locator('main').wait_for(timeout=45000)
        d=read()
        assert len(d['sales'])==5 and len(d['moves'])==start+5 and len(d['accounts'])==5
        assert stock(d,'QA-Delivery')['stock']==2
        assert len([a for a in d['accounts'] if a.get('documentNumber')=='retry'])==1
        events=d['ledger']['events']
        js=d['ledger']['journal']
        assert len({j['id'] for j in js})==len(js)
        assert len({j['idempotencyKey'] for j in js})==len(js)
        assert all(sum(int(l['amountMinor'])*(1 if l['side']=='debit' else -1) for l in j['lines'])==0 for j in js)
        def debit(code):return sum(int(l['amountMinor'])*(1 if l['side']=='debit' else -1) for j in js for l in j['lines'] if l['accountCode']==code)
        assert [debit(k) for k in ('4000','4900','5000','5120','1210')]==[v*1000000 for v in (-540,-30,426,21,0)]
        visit('/reports')
        report=page.locator('summary').filter(has_text=t('Fretes por moeda','Freight by currency')).first
        report.click()
        report.locator('..').locator('summary').filter(has_text='23').first.click()
        report.evaluate("(el)=>el.scrollIntoView({block:'start'})")
        page.wait_for_timeout(420)
        photo('report')
        assert not errors and not writes and all(row[1]==401 for row in network),(errors,writes,network)
        receipt=dict(origin=args.origin,interruptedPurchaseUnchanged=True,doubleClick=True,tabs=2,reloaded=True,viewport=width,language=lang,network=network,writes=writes,errors=errors,
          purchase=d['purchases'],sales=d['sales'],moves=d['moves'],stock=d['products'],bills=d['accounts'],journal=js,events=events)
        (args.shots/f'{name}.json').write_text(json.dumps(receipt,indent=2,ensure_ascii=False))
        print(name,'A-F PASS',len(js),'journals',len(events),'events',flush=True)
    except Exception:
        print('Page diagnostics',errors,network,writes,page.locator('main').inner_text()[-900:],flush=True)
        raise
    finally:ctx.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--origin',choices=['http://127.0.0.1:4180','https://rc.estockmerge-erp-staging.pages.dev'],default='http://127.0.0.1:4180')
    parser.add_argument('--shots',type=Path,required=True)
    args=parser.parse_args()
    args.shots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'127.0.0.1'} if 'HTTPS_PROXY' in os.environ else None
        b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox','--disable-dev-shm-usage'],proxy=proxy)
        for w,lang in [(1440,'pt'),(390,'en')]:workflow(b,args,w,lang)
        b.close()
