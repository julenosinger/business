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
        dialog.locator('[name=price]').fill('0.0000001')
        click(t('Salvar serviço','Save service'))
        expect(dialog.get_by_role('alert')).to_be_visible()
        dialog.locator('[name=price]').fill('150')
        click(t('Salvar serviço','Save service'))
        page.get_by_text('Instalação QA',exact=True).first.wait_for()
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
        visit('/services/work-orders')
        click(t('Nova ordem de serviço','New work order'))
        click(t('Novo cliente','New customer'))
        dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
        dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
        click(t('Salvar','Save'))
        expect(dialog.locator('[name=customer]')).not_to_have_value('')
        dialog.locator('[name=description]').fill('Instalação e material')
        dialog.locator('[name=item]').first.select_option(index=1)
        click(t('Salvar orçamento','Save quote'))
        def receipt(amount,reference,preview=False):
            dialog.locator('input[name=received]').fill(amount)
            dialog.locator('input[name=reference]').fill(reference)
            if preview:
                photo('deposit')
            click(t('Confirmar recebimento','Confirm receipt'))
            expect(dialog).to_have_count(0)

        click(t('Aprovar com sinal','Approve with deposit'))
        receipt('50','QA-01',True)
        before=read()
        assert before['entries'][0]['amount']==50 and not before['sales']
        assert sum(e['type']=='customer.advance' and e['status']=='posted' for e in before['ledger']['events'])==1
        click(t('Iniciar execução','Start work'))
        click(t('Concluir','Complete'))
        visit('/services/work-orders')
        photo('prepared')
        click(t('Cobrar no PDV','Charge in POS'))
        expect(page.locator('select:disabled').filter(has_text='Cliente QA').first).to_have_value(before['workOrders'][0]['customerId'])
        click(t('Voltar às ordens','Back to work orders'))
        assert not read()['sales'] and read()['workOrders'][0]['advances']==before['workOrders'][0]['advances']
        click(t('Cobrar no PDV','Charge in POS'))
        page.locator('input[name=installments]').fill('2')
        portion=page.get_by_label(t('Valor da parcela 2','Installment amount 2'),exact=True)
        portion.fill('51')
        expect(btn(t('Registrar venda a prazo','Record credit sale'))).to_be_disabled()
        portion.fill('50')
        portion.scroll_into_view_if_needed()
        photo('checkout')
        click(t('Registrar venda a prazo','Record credit sale'))
        visit('/services/work-orders')
        after=read()
        assert len(after['sales'])==1 and len(after['entries'])==1
        sale=after['sales'][0]
        account=after['accounts'][0]
        assert sale['total']==150 and sale['customerId']==before['workOrders'][0]['customerId']
        assert sale['workOrderId']==before['workOrders'][0]['id'] and account['sourceId']==sale['id']
        assert [p['amountMinor'] for p in account['installments']]==['50000000','50000000']
        assert not btn(t('Cobrar no PDV','Charge in POS')).count()
        click(t('Registrar recebimento','Record receipt'))
        dialog.locator('input[name=received]').fill('100.000001')
        dialog.locator('input[name=reference]').fill('QA-02')
        expect(btn(t('Confirmar recebimento','Confirm receipt'))).to_be_disabled()
        receipt('60','QA-02')
        visit('/finance')
        assert [s['amount'] for s in read()['accounts'][0]['settlements']]==[50,60]
        page.locator('summary:visible').filter(has_text=t('Título e recebimentos','Receivable and receipts')).first.click()
        btn(t('Recebi','Mark received')).scroll_into_view_if_needed()
        photo('partial')
        click(t('Recebi','Mark received'))
        receipt('40','QA-03')
        visit('/services/work-orders')
        page.locator('summary:visible').filter(has_text=t('Título e recebimentos','Receivable and receipts')).first.click()
        photo('closed')
        result=read()
        assert result['accounts'][0]['status']=='paid'
        assert sorted(e['amount'] for e in result['entries'])==[40,50,60]
        assert sum(e['type']=='sale.recorded' for e in result['ledger']['events'])==1
        assert len(result['sales'])==1
        visit('/purchases')
        page.get_by_label(t('Produto','Product'),exact=True).first.select_option(value=result['products'][0]['id'])
        page.get_by_label(t('Quantidade','Quantity'),exact=True).first.fill('2')
        page.get_by_label(t('Custo unitário','Unit cost'),exact=True).first.fill('15')
        click(t('Registrar compra','Record purchase'))
        visit('/accounting?tab=cashbook')
        page.locator('summary:visible').filter(has_text=t('Compras do período','Period purchases')).first.click()
        summary=page.locator('summary:visible').filter(has_text=t('Compra · Detalhes','Purchase · Details')).first
        summary.click()
        summary.scroll_into_view_if_needed()
        expect(page.get_by_text(re.compile('.*QA-29')).last).to_be_visible()
        total_line=page.get_by_text(re.compile(t('^Total da compra','^Purchase total'))).first
        expect(total_line).to_be_visible()
        assert total_line.inner_text().count('USDC')==1
        photo('purchase')
        final=read()
        assert len(final['entries'])==3 and final['products'][0]['stock']==12
        assert final['purchases'][0]['total']==30
        assert final['accounts'][0]['kind']=='payable' and final['accounts'][0]['status']=='open'
        # Administrative-only settlement in this empty, disposable profile, never Treasury.
        visit('/finance')
        click(t('Registrar em Caixa','Record cash payment'))
        visit('/accounting?tab=cashbook')
        detail=page.locator('summary:visible').filter(has_text=t('Compra · Detalhes','Purchase · Details')).first
        detail.click()
        detail.evaluate("e=>e.scrollIntoView({block:'center'})")
        paid=read()
        assert len(paid['entries'])==4 and len(paid['accounts'][0]['settlements'])==1
        assert paid['accounts'][0]['status']=='paid' and paid['moves']==final['moves']
        expect(page.get_by_text(re.compile(t('Baixa administrativa','Administrative settlement'))).last).to_be_visible()
        photo('purchase-cash')
        assert not writes and not errors and not network,(writes,errors,network)
        out=dict(viewport=width,lang=lang,theme=page.evaluate('document.documentElement.dataset.theme'),
                 sales=1,deposit=50,installments=2,partial=60,final=40,purchase=30,administrativePurchaseReceipt=1,stock=12,errors=errors,httpErrors=network,remoteWrites=writes)
        (args.shots/f'{name}.json').write_text(json.dumps(out,indent=2))
        print(out,flush=True)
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
