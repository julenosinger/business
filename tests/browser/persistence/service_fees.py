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
        assert read()['settings']['currency']=='USDC'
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
        dialog.locator('[name=price]').first.fill('450')
        click(t('Salvar orçamento','Save quote'))
        def order():return read()['workOrders'][0]
        detail=page.locator('[data-testid=costs]').first
        def expand():
            if not detail.evaluate('x=>x.open'):detail.locator('summary').first.click()
        click(t('Registrar aprovação','Record approval'))
        click(t('Confirmar','Confirm'))
        click(t('Iniciar execução','Start work'))
        def control(k):return dialog.locator('[name='+k+']')
        def add(status,amount,description,currency='USDC'):
            expand()
            click(t('Adicionar custo','Add cost'))
            expect(control('serviceFee')).to_have_count(0)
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
        add('paid','100','Peça QA')
        control('costCategory').select_option('part')
        confirm('Confirmar despesa paga','Confirm paid expense')
        add('later','20','Transporte QA')
        control('costCategory').select_option('transport')
        confirm('Salvar despesa a pagar','Save payable expense')
        add('later','50','taxas')
        control('costCategory').select_option('fee')
        expect(control('serviceFee')).to_have_value('')
        click(t('Salvar despesa a pagar','Save payable expense'))
        expect(dialog.get_by_role('alert')).to_be_visible()
        assert count('payable.created')==2
        confirm('Salvar rascunho de custo','Save cost draft')
        visit('/services/work-orders')
        expand()
        pending=detail.locator('[data-fee=pending]')
        expect(pending).to_contain_text(t('Classificação pendente','Classification pending'))
        assert len(read()['accounts'])==2 and count('payable.created')==2
        click(t('Editar custo','Edit cost'))
        control('serviceFee').select_option('processing')
        expect(control('serviceFee')).to_have_value('processing')
        control('serviceFee').focus()
        control('serviceFee').evaluate("x=>x.scrollIntoView({block:'center'})")
        photo('processing')
        other=ctx.new_page()
        other.on('pageerror',lambda e:errors.append(e.name))
        other.on('response',observe)
        other.on('console',lambda m:errors.append(m.text[:95]) if m.type=='error' else None)
        other.goto(args.origin+'/services/work-orders',wait_until='domcontentloaded',timeout=65000)
        other.locator('[data-testid=costs] summary').first.click(timeout=45000)
        other.get_by_role('button',name=t('Editar custo','Edit cost')).click()
        od=other.get_by_role('dialog')
        od.locator('[name=serviceFee]').select_option('processing')
        page.evaluate("""async()=>{await new Promise(ok=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(done=>{window.releaseFee=done;ok()}))})}""")
        try:
            dialog.locator('button[value=confirm]').click()
            od.locator('button[value=confirm]').click()
        finally:page.evaluate('window.releaseFee()')
        page.wait_for_timeout(1200)
        assert len(other.evaluate(HEAD)['accounts'])==len(read()['accounts'])==3
        assert count('payable.created')==3 and count('payable.settled')==1
        expect(od).to_have_count(0)
        expect(dialog).to_have_count(0)
        other.close()
        visit('/services/work-orders')
        expand()
        expect(detail.locator('[data-fee=processing]')).to_have_count(1)
        click(t('Concluir','Complete'))
        click(t('Confirmar custos completos','Confirm all costs recorded'))
        click(t('Faturar a prazo','Invoice on credit'))
        click(t('Confirmar faturamento','Confirm invoice'))
        visit('/services/work-orders')
        expand()
        expect(detail).to_contain_text(t('62,22%','62.22%'))
        show(detail.get_by_text(t('Resultado do serviço','Service performance'),exact=True))
        photo('profit')
        def check(rows):
            state=read()
            costs=order()['costing']['rows']
            assert len(costs)==len(rows)
            for r,(kind,code) in zip(costs,rows):
                acc=next(a for a in state['accounts'] if a['id']==r['accountId'])
                event=next(e for e in state['ledger']['events'] if e['id']==r['eventId'])
                j=next(j for j in state['ledger']['journal'] if j['id']==r['journalId'])
                assert r['state']=='posted' and event['status']=='posted' and j['eventId']==r['eventId']
                assert r.get('serviceFee')==acc.get('serviceFee')==event['payload'].get('serviceFee')==j['links'].get('serviceFee')==kind
                assert next(l for l in j['lines'] if l['side']=='debit')['accountCode']==code
                assert j['links']['accountId']==acc['id'] and event['payload']['category']==acc['category']
                assert int(r['amountMinor'])==int(next(l for l in j['lines'] if l['side']=='debit')['amountMinor'])
            for j in state['ledger']['journal']:
                assert sum((1 if l['side']=='debit' else -1)*int(l['amountMinor']) for l in j['lines'])==0
            assert len({e['idempotencyKey'] for e in state['ledger']['events']})==len(state['ledger']['events'])
            assert len(state['sales'])==1 and state['sales'][0]['total']==450
            assert not state['employees'] and not state['moves']
        rows=[(None,'5100'),(None,'5120'),('processing','5130')]
        check(rows)
        assert [e['amount'] for e in read()['entries']]==[100]
        assert sorted(a['amount'] for a in read()['accounts'] if a['kind']=='payable' and a['status']=='open')==[20,50]
        row=order()['costing']['rows'][2]
        click(t('Ver lançamento','View journal')+' · '+row['journalId'])
        # The work-order action filters the ledger. Open the matching journal row.
        journal=page.get_by_role('button',name=re.compile(re.escape(row['journalId']))).first
        expect(journal).to_be_visible()
        journal.click()
        expect(dialog).to_contain_text(t('Taxa de processamento','Processing fee'))
        expect(dialog).to_contain_text('5130')
        photo('journal')
        page.keyboard.press('Escape')
        visit('/finance')
        expect(page.locator('main')).to_contain_text(t('Taxa de processamento','Processing fee'))
        show(page.get_by_text(t('Taxa de processamento','Processing fee'),exact=True).filter(visible=True).first)
        photo('bills')
        visit('/services/work-orders')
        expand()
        for kind,code,mode in [('administrative','5100','paid'),('banking','5130','partial'),('tax','5150','later'),('network','5140','later'),('other','5100','later')]:
            add(mode,'4',kind+' QA')
            control('costCategory').select_option('fee')
            control('serviceFee').select_option(kind)
            if mode=='partial':control('paidAmount').fill('1')
            if kind in ['network','tax']:
                action=t('Salvar despesa a pagar','Save payable expense')
                click(action)
                expect(dialog.get_by_role('alert')).to_be_visible()
                assert count('payable.created')==len(rows)
                control('costReference').fill('QA-DOC-001' if kind=='tax' else '0x'+'12'*32)
                if kind=='tax':
                    click(action)
                    expect(dialog.get_by_role('alert')).to_be_visible()
                    control('directTax').check()
                    control('serviceFee').evaluate("x=>x.scrollIntoView({block:'center'})")
                    photo('tax')
            dialog.locator('button[value=confirm]').click()
            expect(dialog).to_have_count(0)
            rows.append((kind,code))
            check(rows)
        visit('/services/work-orders')
        check(rows)
        assert count('payable.created')==8 and count('payable.settled')==3
        assert [e['amount'] for e in read()['entries']]==[1,4,100]
        expand()
        click(t('Confirmar custos completos','Confirm all costs recorded'))
        visit('/reports')
        report=page.locator('[data-testid=fee-report]')
        expect(report).to_be_visible()
        for label in [('Taxa administrativa','Administrative fee'),('Tarifa bancária','Bank fee'),('Taxa de processamento','Processing fee'),('Outra taxa','Other fee'),('Imposto ou tributo','Tax or levy'),('Taxa de rede','Network fee')]:
            expect(report).to_contain_text(t(*label))
        show(report)
        photo('report')
        assert not errors and not network and not writes,(errors,network,writes)
        print(dict(lang=lang,width=width,scenario=[450,170,280,62.22],bills=[20,50],tabs=2,debits=rows,
            balanced=True,reloaded=True,posted=count('payable.created'),settlements=count('payable.settled'),
            errors=errors,network=network,writes=writes),flush=True)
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
