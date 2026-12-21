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
        click(t('Novo serviço','New service'))
        dialog.locator('[name=name]').fill('Instalação QA')
        dialog.locator('[name=description]').fill('Montagem e teste')
        dialog.locator('[name=duration]').fill('45')
        dialog.locator('[name=pricing]').select_option('starting')
        photo('starting')
        dialog.locator('[name=price]').fill('0.0000001')
        click(t('Salvar serviço','Save service'))
        expect(dialog.get_by_role('alert')).to_be_visible()
        dialog.locator('[name=pricing]').select_option('quote')
        expect(dialog.locator('[name=price]')).to_have_count(0)
        photo('catalog')
        click(t('Salvar serviço','Save service'))
        page.get_by_text('Instalação QA',exact=True).first.wait_for()
        service=read()['services'][0]
        assert service['pricing']=='quote' and 'price' not in service
        assert t('Sob orçamento','By quotation') in page.locator('main').inner_text()
        visit('/stock')
        click(t('Novo produto','New product'))
        field('Nome','Name').fill('Peça QA')
        field('SKU','SKU').fill('QA-29')
        dialog.get_by_role('button',name=t('Preços','Prices')).click()
        field('Custo médio contábil','Average accounting cost').fill('0.1')
        field('Preço de venda','Sale price').fill('0.2')
        dialog.get_by_role('button',name=t('Estoque','Stock')).click()
        field('Quantidade disponível','Available quantity').fill('10')
        save()
        if lang=='pt':
            visit('/services/work-orders')
            click(t('Nova ordem de serviço','New work order'))
        else:
            visit('/sales')
            click(t('Serviços','Services'))
            click(t('Orçar serviço','Quote service'))
            expect(dialog.locator('[name=item]').first).not_to_have_value('')
        click(t('Novo cliente','New customer'))
        dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
        dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
        click(t('Salvar','Save'))
        expect(dialog.locator('[name=customer]')).not_to_have_value('')
        dialog.locator('[name=description]').fill('Instalação e material')
        d=dialog.locator('[name=description]')
        d.focus()
        metrics=d.evaluate("x=>{let s=getComputedStyle(x);return [s.lineHeight,s.paddingTop,s.paddingBottom,s.minHeight].map(parseFloat)}")
        assert metrics[0]>=20 and min(metrics[1:3])>=10 and metrics[3]>=72,metrics
        print('description',name,d.evaluate("x=>{let s=getComputedStyle(x);return [s.height,s.lineHeight,s.paddingTop,s.paddingBottom,s.minHeight]}"),flush=True)
        photo('description')
        if lang=='pt':
            dialog.locator('[name=item]').first.select_option(index=1)
        price=dialog.locator('[name=price]').first
        expect(price).to_have_value('')
        price.fill('0')
        click(t('Salvar orçamento','Save quote'))
        assert not read()['workOrders']
        price.fill('250,000000' if lang=='pt' else '250.000000')
        photo('negotiated')
        click(t('Salvar orçamento','Save quote'))
        def receipt(amount,reference,preview=False):
            dialog.locator('input[name=received]').fill(amount)
            dialog.locator('input[name=reference]').fill(reference)
            if preview:
                photo('deposit')
            click(t('Confirmar recebimento','Confirm receipt'))
            expect(dialog).to_have_count(0)

        click(t('Aprovar com sinal','Approve with deposit'))
        receipt('125','QA-ORD-001',True)
        click(t('Iniciar execução','Start work'))
        click(t('Concluir','Complete'))
        click(t('Faturar a prazo','Invoice on credit'))
        click(t('Confirmar faturamento','Confirm invoice'))
        visit('/finance')
        before=read()
        assert len(before['accounts'])==1 and before['accounts'][0]['settlements'][0]['amount']==125
        click(t('Recebi','Mark received'))
        value=dialog.locator('input[name=received]')
        reference=dialog.locator('input[name=reference]')
        confirm=btn(t('Confirmar recebimento','Confirm receipt'))
        reference.fill('QA-DRAFT')
        for bad,reason in [('0',t('maior que zero','positive')),('125.000001',t('supera','exceeds')),
                           ('0.0000001',t('decima','decimal'))]:
            value.fill(bad)
            expect(confirm).to_be_disabled()
            expect(dialog.get_by_role('alert')).to_contain_text(reason)
        value.fill('125.000000')
        reference.fill(' qa-ord-001 ')
        confirm.click()
        expect(dialog.get_by_role('alert')).to_contain_text(t('já usada','already used'))
        photo('duplicate')
        assert before==read()
        dialog.locator('input[name=reference]').fill('QA-ORD-002')
        dialog.locator('input[maxlength="400"]').fill('Baixa administrativa de teste')
        photo('remaining')
        if width>=720:
            # Both operators reviewed the same title before either write. Queue them in
            # order behind a real Web Lock, without changing any ERP function.
            other=ctx.new_page()
            other.on('pageerror',lambda e:errors.append(e.name))
            other.on('console',lambda m:errors.append(m.text[:95]) if m.type=='error' else None)
            other.on('response',observe)
            other.goto(args.origin+'/finance',wait_until='domcontentloaded',timeout=65000)
            other.get_by_role('button',name=t('Recebi','Mark received'),exact=True).click()
            second=other.get_by_role('dialog')
            second.locator('input[name=reference]').fill('QA-ORD-002')
            second.locator('input[maxlength="400"]').fill('Baixa administrativa de teste')
            page.evaluate("""()=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(r=>window.releaseQueue=r))}""")
            page.wait_for_function('!!window.releaseQueue')
            confirm.click()
            page.wait_for_function("async()=>(await navigator.locks.query()).pending.some(x=>x.name==='gbos:erp:committed')")
            second.get_by_role('button',name=t('Confirmar recebimento','Confirm receipt')).click()
            page.wait_for_function("async()=>(await navigator.locks.query()).pending.filter(x=>x.name==='gbos:erp:committed').length===2")
            assert read()==before
            page.evaluate('()=>window.releaseQueue()')
            expect(second.get_by_role('alert')).to_contain_text(t('já foi liquidado','Already settled'))
            other.screenshot(path=str(args.shots/f'{name}-two-tabs.png'),animations='disabled')
            other.close()
        else:
            click(t('Confirmar recebimento','Confirm receipt'))
        expect(dialog).to_have_count(0)
        visit('/services/work-orders')
        end=read()
        a=end['accounts'][0]
        assert a['status']=='paid' and [r['amount'] for r in a['settlements']]==[125,125]
        assert len(end['ledger']['journal'])-len(before['ledger']['journal'])==1
        assert len(end['accounts'])==len(end['sales'])==len(end['workOrders'])==1
        assert end['sales']==before['sales'] and end['moves']==before['moves']
        assert a['settlements'][0]==before['accounts'][0]['settlements'][0]
        assert a['settlements'][1]['administrative']['method']=='pix' and not a['settlements'][1].get('verified')
        assert len(end['entries'])==2 and not end['treasuryOps']
        events=[e for e in end['ledger']['events'] if e not in before['ledger']['events']]
        assert len(events)==1 and events[0]['type']=='receivable.settled' and events[0]['status']=='posted'
        assert events[0]['amountMinor']=='125000000'
        assert all(sum(int(i['amountMinor'])*(1 if i['side']=='debit' else -1) for i in j['lines'])==0
                   for j in end['ledger']['journal'])
        assert not (errors or network or writes),(errors,network,writes)
        print(dict(viewport=width,lang=lang,theme='light' if width>=720 else 'dark',date=events[0]['accountingDate'],
                   sale=end['sales'][0]['total'],due=a['dueDate'],administrative=[125,125],status=a['status'],
                   extraEvents=len(events),receipt=events[0]['type'],newSales=0,open=0,balanced=True,
                   errors=errors,network=network,writes=writes),flush=True)
        photo('paid')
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
