"""Disposable Chromium profile only. No wallets, payments, imported records or hosted writes."""
import argparse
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
        dialog.locator('[name=pricing]').select_option('quote')
        click(t('Salvar serviço','Save service'))
        visit('/services/work-orders')
        click(t('Nova ordem de serviço','New work order'))
        click(t('Novo cliente','New customer'))
        dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
        dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
        click(t('Salvar','Save'))
        dialog.locator('[name=description]').fill('Instalação e material')
        dialog.locator('[name=item]').first.select_option(index=1)
        dialog.locator('[name=price]').first.fill('250')
        dialog.locator('[name=discount]').fill('10')
        click(t('Salvar orçamento','Save quote'))
        click(t('Editar','Edit'))
        dialog.locator('[name=discount]').fill('30')
        photo('quote')
        click(t('Salvar orçamento','Save quote'))
        def order():return read()['workOrders'][0]
        assert order()['total']==220
        assert [v['total'] for v in order()['quoteRevisions']]==[240,220]
        detail=page.locator('[data-testid=costs]').first
        def expand():
            if not detail.evaluate('x=>x.open'):detail.locator('summary').first.click()
        def control(k):return dialog.locator('[name='+k+']')
        for category,amount,ref in [('part',100,'Peça QA'),('transport',5,'Transporte QA'),('fee',10,'Taxa QA')]:
            expand()
            click(t('Adicionar estimativa','Add estimate'))
            control('costCategory').select_option(category)
            control('costUnit').fill(str(amount))
            control('costDescription').fill(ref)
            if category=='part': control('costReference').fill('PLAN-PART')
            click(t('Salvar estimativa','Save estimate'))
            expect(dialog).to_have_count(0)
        click(t('Registrar aprovação','Record approval'))
        click(t('Confirmar','Confirm'))
        assert not read()['accounts'] and not read()['ledger']['journal'] and order()['status']=='approved'
        def focus(el):
            el.evaluate("el=>el.scrollIntoView({block:'center'})")
            page.wait_for_timeout(350)
        summary=page.locator('[data-testid=order-quote]')
        for label in [t('Valor bruto','Gross quotation'),t('Desconto','Discount'),t('Orçamento aprovado','Approved net quotation'),t('Recebido','Received'),t('Saldo a receber','Balance due')]: expect(summary).to_contain_text(label)
        def numbers(el): return [int(n) for n in re.findall(r'(\d+)[.,]\d+ USDC',el.inner_text().replace('\u00a0',' '))]
        assert numbers(summary)==[250,30,220,0,220],summary.inner_text()
        focus(summary)
        photo('approved')
        page.locator('summary').filter(has_text=t('Itens e histórico','Items and history')).first.click()
        revision=page.locator('summary').filter(has_text=t('Versão 1','Version 1')).first
        revision.click()
        focus(revision)
        photo('history')
        click(t('Iniciar execução','Start work'))
        expand()
        plan=order()['costing']['rows']
        rows=detail.locator('[data-cost]')
        def row(i):return detail.locator('[data-cost="'+plan[i]['id']+'"]')
        def post(i):
            row(i).get_by_role('button',name=t('Registrar realização','Record actual cost')).click()
            expect(dialog.locator('[data-testid=estimate-context]')).to_be_visible()
            expect(control('costDescription')).to_have_value(plan[i]['description'])
            expect(control('costCategory')).to_have_value(plan[i]['category'])
            expect(control('costUnit')).to_have_value(plan[i]['unit'])
            expect(control('expenseCurrency')).to_have_value('USDC')
        def committed():
            expect(dialog).to_have_count(0)
            assert order()['costing']['rows'][:3]==plan
        def count(kind):return sum(e['type']==kind for e in read()['ledger']['events'])
        expect(detail.locator('[data-realization=pending]')).to_have_count(3)
        assert 105 in numbers(detail)
        focus(row(0))
        photo('estimates')
        post(0)
        expect(control('costReference')).to_have_value('PLAN-PART')
        control('costUnit').fill('90')
        control('paymentStatus').select_option('paid')
        control('paymentMethod').select_option('pix')
        control('costSource').scroll_into_view_if_needed()
        photo('record')
        click(t('Confirmar despesa paga','Confirm paid expense'))
        committed()
        assert len(read()['accounts'])==len(read()['entries'])==1
        assert read()['accounts'][0]['status']=='paid' and read()['entries'][0]['amount']==90
        assert count('payable.created')==count('payable.settled')==1
        assert order()['costing']['rows'][3]['estimateId']==plan[0]['id']
        expect(row(0).locator('[data-realization=full]')).to_contain_text('−10%')
        expect(row(0).get_by_role('button',name=t('Registrar realização','Record actual cost'))).to_have_count(0)
        focus(row(0))
        photo('variance')
        row(0).get_by_role('button',name=re.compile(t('Ver realização','View actual'))).click()
        expect(rows.nth(3)).to_be_focused()
        rows.nth(3).get_by_role('button',name=re.compile(t('Ver estimativa','View estimate'))).click()
        expect(row(0)).to_be_focused()
        post(1)
        control('costQuantity').fill('1.000001')
        click(t('Salvar despesa a pagar','Save payable expense'))
        expect(dialog.get_by_role('alert')).to_be_visible()
        assert len(read()['accounts'])==1
        control('costQuantity').fill('0.4')
        click(t('Salvar despesa a pagar','Save payable expense'))
        committed()
        expect(row(1).locator('[data-realization=partial]')).to_be_visible()
        focus(row(1))
        photo('partial')
        visit('/services/work-orders')
        expand()
        expect(row(0).locator('[data-realization=full]')).to_have_count(1)
        post(1)
        expect(control('costQuantity')).to_have_value('0.6')
        control('paymentStatus').select_option('partial')
        control('paidAmount').fill('1.00')
        control('paymentMethod').select_option('dinheiro')
        click(t('Confirmar despesa parcial','Confirm partial expense'))
        committed()
        expect(row(1).locator('[data-realization=full]')).to_have_count(1)
        visit('/finance')
        click(t('Nova conta','New bill'))
        field('Descrição','Description').fill('Despesa existente QA')
        dialog.get_by_placeholder('0,00').first.fill('10')
        save()
        visit('/services/work-orders')
        expand()
        post(2)
        control('paymentStatus').select_option('existing')
        control('costBill').select_option(index=1)
        before=read()
        click(t('Vincular despesa existente','Link existing expense'))
        committed()
        for key in ['accounts','entries','moves']:
            assert before[key]==read()[key]
        assert before['ledger']['journal']==read()['ledger']['journal']
        expect(detail.locator('[data-realization=full]')).to_have_count(3)
        click(t('Concluir','Complete'))
        click(t('Confirmar custos completos','Confirm all costs recorded'))
        click(t('Faturar a prazo','Invoice on credit'))
        click(t('Confirmar faturamento','Confirm invoice'))
        visit('/services/work-orders')
        expand()
        assert order()['costing']['rows'][:3]==plan and len(order()['costing']['rows'])==7
        end=read()
        assert len(end['sales'])==1 and end['sales'][0]['total']==220
        assert count('sale.recorded')==1 and count('payable.created')==4 and count('payable.settled')==2
        assert [e['amount'] for e in end['entries']]==[1,90]
        assert numbers(summary)==[250,30,220,220,0,220]
        for j in end['ledger']['journal']:
            assert sum((1 if l['side']=='debit' else -1)*int(l['amountMinor']) for l in j['lines'])==0
        assert all(n in numbers(detail) for n in [105,115,91,14,220])
        focus(detail.get_by_text(t('Resultado do serviço','Service performance'),exact=True))
        photo('profit')
        visit('/reports')
        breakdown=page.locator('summary').filter(has_text=t('Detalhar resultado','View breakdown')).first
        breakdown.click()
        report=breakdown.locator('..')
        assert all(n in numbers(report) for n in [250,30,220,115,105,14,91])
        focus(report)
        photo('report')
        assert not (errors or network or writes),(errors,network,writes)
        print(dict(width=width,lang=lang,gross=250,discount=30,net=220,estimate=115,expected=105,
                   actual=105,profit=115,paid=91,open=14,realized=3,allocations=4,invoice=1,
                   journal=len(end['ledger']['journal']),balanced=True,errors=errors,network=network,writes=writes),flush=True)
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
