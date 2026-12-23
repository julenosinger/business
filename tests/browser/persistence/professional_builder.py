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
        visit('/services')
        assert not read()['sales'] and not read()['employees']
        if lang=='en':
            page.locator('header button[aria-pressed]:visible').filter(has_text=re.compile('^en$',re.I)).first.click()
        if width<720:
            click(t('Usar tema escuro','Use dark theme'))
        for service in ['Repair QA','Finish QA']:
            click(t('Novo serviço','New service'))
            dialog.locator('[name=name]').fill(service)
            dialog.locator('[name=price]').fill('80' if service=='Repair QA' else '20')
            if service=='Repair QA':
                dialog.locator('summary').filter(has_text=t('Peças e materiais sugeridos','Suggested parts & materials')).click()
                click(t('Adicionar sugestão','Add suggestion'))
                dialog.locator('[name=roleName]').fill('Panel QA')
                dialog.locator('[name=compatibility]').fill('Type A / B')
                dialog.locator('fieldset input[type=checkbox]').check()
                photo('template')
            click(t('Salvar serviço','Save service'))
            expect(dialog).to_have_count(0)
        visit('/stock')
        for i,(product,cost,retail) in enumerate([('Screen QA',250,300),('Case QA',3,5)]):
            click(t('Novo produto','New product'))
            field('Nome','Name').fill(product)
            field('SKU','SKU').fill('T17-'+str(i))
            dialog.get_by_role('button',name=t('Preços','Prices')).click()
            field('Custo médio contábil','Average accounting cost').fill(str(cost))
            field('Preço de venda','Sale price').fill(str(retail))
            dialog.get_by_role('button',name=t('Estoque','Stock')).click()
            field('Quantidade disponível','Available quantity').fill('12')
            save()
        visit('/services/work-orders')
        def pick(where,txt):
            target=where.locator('select[name=item]').last
            option=target.locator('option').filter(has_text=txt).first
            target.select_option(value=option.get_attribute('value'))
        def shot(where,title):
            where.evaluate("n=>n.scrollIntoView({block:'center'})")
            photo(title)
        def control(key):return dialog.locator('[name='+key+']')
        def check_balance(d):
            assert all(sum(int(i['amountMinor'])*(1 if i['side']=='debit' else -1) for i in j['lines'])==0
                       for j in d['ledger']['journal'])
            assert all(a['kind']=='receivable' for a in d['accounts'])
            assert not (errors or network or writes),(errors,network,writes)
        audit=[]
        for case,mode,extra,price,net,cogs in [('A','included',False,350,350,250),
            ('B','billed',False,80,380,250),('C1','billed',True,80,385,253),
            ('C2','included',True,350,355,253),('D','included',True,350,375,256),
            ('E','customer',False,80,80,0),('F','free',False,80,80,250)]:
            print('Case',case,flush=True)
            initial=read()
            click(t('Nova ordem de serviço','New work order'))
            if case=='A':
                click(t('Novo cliente','New customer'))
                dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
                dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
                click(t('Salvar','Save'))
            else:control('customer').select_option(index=1)
            expect(control('customer')).not_to_have_value('')
            control('description').fill('QA '+case)
            service=dialog.locator('[data-row=service]').first
            pick(service,'Repair QA')
            assert 'Screen QA' not in control('item').first.inner_text()
            service.locator('[name=price]').fill(str(price))
            if case=='C1':
                dialog.evaluate('(d)=>d.scrollTop=0')
                photo('builder')
            click(t('Escolher peça','Choose part'))
            control('charge').first.select_option(mode)
            if mode=='customer':
                control('supplied').fill('Client panel QA')
                assert control('item').count()==1
                shot(control('supplied'),'provided')
            else:pick(dialog,'Screen QA')
            if case=='D':
                click(t('Adicionar serviço','Add service'))
                pick(dialog.locator('[data-row=service]').last,'Finish QA')
                click(t('Adicionar material','Add material'))
                control('parentService').last.select_option(index=2)
                control('charge').last.select_option('free')
                pick(dialog.locator('[data-row=free]'),'Case QA')
            if extra:
                click(t('Adicionar produto','Add product'))
                pick(dialog.locator('[data-row=extra]'),'Case QA')
            summary=dialog.get_by_test_id('builder-summary')
            expect(summary).to_contain_text(str(net))
            if cogs:expect(summary).to_contain_text(str(cogs))
            if case in ('C1','C2','D'):
                shot(control('charge').first,'material-'+case)
                shot(dialog.locator('[data-row=extra]'),'retail-'+case)
                shot(summary,'summary-'+case)
            click(t('Salvar orçamento','Save quote'))
            expect(dialog).to_have_count(0)
            q=read()['workOrders'][-1]
            assert q['total']==net and q['items'][0]['task']['roles'][0]['required']
            click(t('Registrar aprovação','Record approval'))
            click(t('Confirmar','Confirm'))
            if case=='F':
                click(t('Cancelar','Cancel'))
                dialog.locator('input[maxlength="400"]').fill('QA cancel')
                click(t('Confirmar','Confirm'))
                assert read()['workOrders'][-1]['status']=='canceled'
                click(t('Reabrir','Reopen'))
                dialog.locator('input[maxlength="400"]').fill('QA resume')
                click(t('Confirmar','Confirm'))
            click(t('Iniciar execução','Start work'))
            click(t('Concluir','Complete'))
            approved=read()
            for key in ['moves','products','sales','accounts','entries']:
                assert approved[key]==initial[key],key
            if case=='C2':
                click(t('Cobrar no PDV','Charge in POS'))
                expect(page.locator('select:disabled').filter(has_text='Cliente QA').first).to_have_value(q['customerId'])
                expect(page.get_by_text(t('Incluída no serviço','Included in service'),exact=False).first).to_be_visible()
                shot(btn(t('Registrar venda a prazo','Record credit sale')),'checkout')
                click(t('Voltar às ordens','Back to work orders'))
                assert read()['sales']==initial['sales']
                click(t('Cobrar no PDV','Charge in POS'))
                click(t('Registrar venda a prazo','Record credit sale'))
            elif case=='D':
                click(t('Faturar a prazo','Invoice on credit'))
                label=t('Confirmar faturamento','Confirm invoice')
                old=read()
                other=ctx.new_page()
                other.on('pageerror',lambda e:errors.append(e.name))
                other.on('console',lambda m:errors.append(m.text[:95]) if m.type=='error' else None)
                other.on('response',observe)
                other.goto(args.origin+'/services/work-orders',wait_until='domcontentloaded',timeout=65000)
                other.get_by_role('button',name=t('Faturar a prazo','Invoice on credit'),exact=True).click(timeout=46000)
                page.evaluate("""async()=>{await new Promise(ok=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(done=>{window.releaseCost=done;ok()}))})}""")
                try:
                    btn(label).click()
                    page.wait_for_function("async()=>(await navigator.locks.query()).pending.some(x=>x.name==='gbos:erp:committed')")
                    other.get_by_role('button',name=label,exact=True).first.click()
                    page.wait_for_function("async()=>(await navigator.locks.query()).pending.filter(x=>x.name==='gbos:erp:committed').length===2")
                    assert read()==old
                finally:page.evaluate('window.releaseCost()')
                expect(dialog).to_have_count(0)
                page.wait_for_function('async()=>(await navigator.locks.query()).pending.length===0')
                page.wait_for_timeout(850)
                other.screenshot(path=str(args.shots/f'{name}-concurrent.png'))
                other.close()
            else:
                click(t('Faturar a prazo','Invoice on credit'))
                click(t('Confirmar faturamento','Confirm invoice'))
            expect(dialog).to_have_count(0)
            visit('/services/work-orders')
            after=read()
            o=after['workOrders'][-1]
            sale=next(s for s in after['sales'] if s['id']==o['saleId'])
            assert (sale['total'],sale['cogs'])==(net,cogs)
            assert len(after['sales'])==len(initial['sales'])+1
            assert len(after['accounts'])==len(initial['accounts'])+1
            assert not after['entries']
            m=[r for r in after['moves'] if r.get('saleId')==sale['id']]
            assert len(m)==(1+int(extra) if cogs else 0) and len({r['productId'] for r in m})==len(m)
            assert sum(r['qty'] for r in m)==len(m)+int(case=='D')
            for product in after['products']:
                old=next(a for a in initial['products'] if a['id']==product['id'])
                assert old['stock']-product['stock']==sum(r['qty'] for r in m if r['productId']==product['id'])
            event=[e for e in after['ledger']['events'] if e['type']=='sale.recorded' and e['payload']['saleId']==sale['id']]
            assert len(event)==1
            j=next(j for j in after['ledger']['journal'] if j['id']==event[0]['journalEntryId'])
            expected={'1100':net,'4100':-price-20*int(case=='D'),'5000':cogs,'1200':-cogs}
            expected['4000']=-net-expected['4100']
            for code,value in expected.items():
                assert sum(int(l['amountMinor'])*(1 if l['side']=='debit' else -1) for l in j['lines'] if l['accountCode']==code)==value*1000000
            if cogs:
                pane=page.get_by_test_id('costs').first
                if not pane.evaluate("n=>n.open"):pane.locator('summary').first.click()
                detail=pane.get_by_test_id('order-profit')
                expect(detail).to_contain_text(str(net-cogs))
                click(t('Confirmar custos completos','Confirm all costs recorded'))
                expect(detail).to_contain_text(t('Lucro bruto da OS','Order gross profit'))
                expect(detail).to_contain_text(str(net-cogs))
                if case in ('C1','C2','D'):shot(detail,'profit-'+case)
            check_balance(read())
            assert not btn(t('Faturar a prazo','Invoice on credit')).count()
            audit.append(dict(case=case,net=net,cogs=cogs,profitBeforeOtherCosts=net-cogs,moves=len(m),qty=sum(r['qty'] for r in m),accounts=expected,balanced=True))
        end=read()
        page.reload(wait_until='domcontentloaded',timeout=65000)
        page.locator('main').wait_for(timeout=45000)
        for key in ['ledger','products','accounts','workOrders','moves','sales','entries']:
            assert read()[key]==end[key],key
        check_balance(read())
        result=dict(origin=args.origin,lang=lang,width=width,test=audit,tabs=2,reloaded=True,errors=errors,network=network,writes=writes)
        (args.shots/f'{name}.json').write_text(json.dumps(result,indent=2))
        print(result,flush=True)
    except Exception:
        print(page.locator('body').inner_text()[-750:],errors,network,writes,flush=True)
        page.screenshot(path=str(args.shots/f'error-{name}.png'))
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
