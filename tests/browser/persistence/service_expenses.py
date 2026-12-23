"""Disposable Chromium profile only. No wallets, payments, imported records or hosted writes."""
import argparse
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

from service_profit import HEAD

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
        visit('/settings')
        page.locator('select').filter(has=page.locator('option[value=BRL]')).last.select_option('BRL')
        page.wait_for_timeout(600)
        assert read()['settings']['currency']=='BRL'
        visit('/services')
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
        dialog.locator('[name=price]').first.fill('240')
        dialog.locator('[data-testid=schedule] > summary').click()
        def date(pt,en,day):
            loc=dialog.get_by_label(t(pt,en),exact=True).first
            loc.fill(f'{day}012027' if lang=='pt' else f'01{day}2027')
            loc.blur()
        date('Início previsto','Expected start','02')
        date('Conclusão prevista','Expected completion','05')
        dialog.get_by_label(t('Acompanhar entrega ou retirada','Track delivery or pickup')).check()
        date('Entrega prevista','Expected delivery','07')
        photo('planning')
        click(t('Salvar orçamento','Save quote'))
        def order():return read()['workOrders'][0]
        assert order()['plan']['delivery']=='2027-01-07'
        detail=page.locator('[data-testid=costs]').first
        def expand():
            if not detail.evaluate('x=>x.open'):detail.locator('summary').first.click()
        click(t('Registrar aprovação','Record approval'))
        click(t('Confirmar','Confirm'))
        click(t('Iniciar execução','Start work'))
        def control(k):return dialog.locator('[name='+k+']')
        def add(status,amount,description,currency='BRL'):
            expand()
            click(t('Adicionar custo','Add cost'))
            for v in ['stock','labor']:
                control('costSource').select_option(v)
                expect(control('paymentStatus')).to_have_count(0)
            control('costSource').select_option('expense')
            control('paymentStatus').select_option(status)
            if status=='existing':
                control('costBill').select_option(index=1)
                return
            control('expenseCurrency').select_option(currency)
            control('costDescription').fill(description)
            control('costUnit').fill(amount)
            if status in ('paid','partial'):
                control('paymentMethod').select_option('pix')
        def confirm(pt,en):
            click(t(pt,en))
            expect(dialog).to_have_count(0)
        def show(part):
            part.evaluate("x=>{x.scrollIntoView({block:'start'}); window.scrollBy(0,-116)}")
        def count(kind):
            return len([e for e in read()['ledger']['events'] if e['type']==kind])
        add('partial','150,00','Transporte QA')
        control('costCategory').select_option('transport')
        dialog.locator('select[name=costSource]').scroll_into_view_if_needed()
        photo('payment-selector')
        control('paidAmount').fill('150,01')
        click(t('Confirmar despesa parcial','Confirm partial expense'))
        expect(dialog.get_by_role('alert')).to_be_visible()
        assert not read()['accounts']
        control('paidAmount').fill('60,00')
        dialog.locator('button[value=confirm]').scroll_into_view_if_needed()
        photo('partial')
        confirm('Confirmar despesa parcial','Confirm partial expense')
        first=read()['accounts'][0]
        assert first['status']=='open' and first['amount']==150 and first['currency']=='BRL'
        assert first['documentNumber'].startswith('OS-EXP-')
        assert first['settlements'][0]['amount']==60 and first['settlements'][0]['administrative']['method']=='pix'
        assert count('payable.created')==count('payable.settled')==1
        click(t('Concluir','Complete'))
        click(t('Confirmar custos completos','Confirm all costs recorded'))
        click(t('Faturar a prazo','Invoice on credit'))
        click(t('Confirmar faturamento','Confirm invoice'))
        visit('/services/work-orders')
        expand()
        margin=t('37,5%','37.5%')
        expect(detail).to_contain_text(margin)
        show(detail)
        photo('profit')
        show(detail.get_by_text(t('Caixa administrativo da OS','Administrative cash flow'),exact=True))
        photo('cash')
        visit('/finance')
        click(t('Parcial','Partial'))
        dialog.get_by_placeholder('0,00').fill('20.001')
        expect(btn(t('Registrar','Record'))).to_be_disabled()
        dialog.get_by_placeholder('0,00').fill('20')
        control('paymentMethod').select_option('dinheiro')
        control('paymentRef').fill('DOC-QA')
        confirm('Registrar','Record')
        assert [s['amount'] for s in next(a for a in read()['accounts'] if a['id']==first['id'])['settlements']]==[60,20]
        click(t('Paguei','Mark paid'))
        settled=next(a for a in read()['accounts'] if a['id']==first['id'])
        assert settled['status']=='paid'
        assert [s['amount'] for s in settled['settlements']]==[60,20,70]
        assert count('payable.created')==1 and count('payable.settled')==3
        click(t('Nova conta','New bill'))
        field('Descrição','Description').fill('Taxa QA')
        dialog.get_by_placeholder('0,00').first.fill('5')
        save()
        visit('/services/work-orders')
        expand()
        expect(detail).to_contain_text(margin)
        show(detail.locator('[data-cost]').first)
        photo('settled')
        before=read()
        add('existing','','')
        photo('existing')
        confirm('Vincular despesa existente','Link existing expense')
        after=read()
        for key in ['accounts','entries','moves']:
            assert before[key]==after[key]
        assert before['ledger']['journal']==after['ledger']['journal']
        add('later','30','Aluguel QA')
        control('costReference').fill('LOC-QA')
        dialog.locator('button[value=confirm]').scroll_into_view_if_needed()
        photo('later')
        confirm('Salvar despesa a pagar','Save payable expense')
        assert read()['entries']==before['entries'] and read()['accounts'][0]['status']=='open'
        add('paid','0.000001','Taxa em USDC','USDC')
        control('costReference').fill('MICRO-QA')
        control('evidence').select_option('declared')
        dialog.locator('input[type=file]').set_input_files(dict(name='local.txt',mimeType='text/plain',buffer=b'Disposable evidence'))
        expect(dialog.get_by_text('local.txt')).to_be_attached()
        dialog.locator('button[value=confirm]').scroll_into_view_if_needed()
        photo('paid')
        confirm('Confirmar despesa paga','Confirm paid expense')
        click(t('Confirmar entrega','Confirm delivery'))
        click(t('Registrar entrega','Record delivery'))
        visit('/services/work-orders')
        expand()
        expect(detail).to_contain_text(t('outra moeda','another currency'))
        expect(detail).not_to_contain_text(margin)
        assert order()['delivered']['date'] and order()['plan']['delivery']=='2027-01-07'
        last=order()['costing']['rows'][-1]
        assert last['files'][0]['size']==19 and last['currency']=='USDC' and last['amountMinor']=='1'
        show(detail.get_by_text(t('Caixa administrativo da OS','Administrative cash flow'),exact=True))
        photo('currencies')
        end=read()
        assert end['accounts'][0]['status']=='paid' and len(end['entries'])==4
        assert [e['amount'] for e in end['entries']]==[.000001,70,20,60]
        assert [e['currency'] for e in end['entries']]==['USDC','BRL','BRL','BRL']
        assert count('payable.created')==count('payable.settled')==4 and count('sale.recorded')==1
        assert len(end['sales'])==1 and end['sales'][0]['total']==240
        for j in end['ledger']['journal']:
            assert not sum((1 if l['side']=='debit' else -1)*int(l['amountMinor']) for l in j['lines'])
        visit('/reports')
        panel=page.locator('#service-performance')
        panel.locator('summary').first.click()
        expect(panel).to_contain_text(t('Custos por moeda','Costs by currency'))
        # Two tabs review and commit the very same paid draft. Both operations queue behind the real store lock.
        visit('/services/work-orders')
        add('paid','150','Despesa QA')
        click(t('Salvar rascunho de custo','Save cost draft'))
        draft=order()['costing']['rows'][-1]
        assert draft['state']=='draft' and len(read()['entries'])==4
        other=ctx.new_page()
        other.on('pageerror',lambda e:errors.append(e.name))
        other.on('response',observe)
        other.on('console',lambda m:errors.append(m.text[:95]) if m.type=='error' else None)
        other.goto(args.origin+'/services/work-orders',wait_until='domcontentloaded',timeout=65000)
        other.locator('[data-testid=costs] summary').first.click(timeout=45000)
        label=t('Confirmar despesa paga','Confirm paid expense')
        page.evaluate("""async()=>{await new Promise(ok=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(done=>{window.releaseCost=done;ok()}))})}""")
        try:
            btn(label).click()
            other.get_by_role('button',name=label,exact=True).first.click()
        finally:page.evaluate('window.releaseCost()')
        page.wait_for_timeout(1100)
        other.close()
        visit('/services/work-orders')
        expand()
        posted=order()['costing']['rows'][-1]
        assert posted['id']==draft['id'] and posted['state']=='posted'
        paid=[a for a in read()['accounts'] if a['id']==posted['accountId']]
        assert len(paid)==1 and paid[0]['status']=='paid' and len(paid[0]['settlements'])==1
        assert paid[0]['amount']==150 and paid[0]['currency']=='BRL'
        assert len(read()['entries'])==5 and count('payable.created')==count('payable.settled')==5
        assert len(read()['ledger']['journal'])==len(end['ledger']['journal'])+2
        show(detail.locator('[data-cost]').last)
        photo('paid-once')
        for j in read()['ledger']['journal']:
            assert not sum((1 if l['side']=='debit' else -1)*int(l['amountMinor']) for l in j['lines'])
        assert not(errors or network or writes),(errors,network,writes)
        print(dict(width=width,lang=lang,BRL=150,history=[60,20,70],margin=margin,link='once',USDC='0.000001',sale=240,
                   parallel_tabs=2,duplicate_payments=0,journals=len(read()['ledger']['journal']),balanced=True,reloaded=True,errors=errors,network=network,writes=writes),flush=True)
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
