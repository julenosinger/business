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
        dialog.locator('[name=price]').fill(t('0,30','0.30'))
        photo('catalog-form')
        click(t('Salvar serviço','Save service'))
        page.get_by_text('Instalação QA',exact=True).first.wait_for()
        click(t('Desativar','Deactivate'))
        click(t('Ativar','Activate'))
        page.locator('input').filter(visible=True).first.fill('instalacao')
        expect(page.get_by_text('Instalação QA',exact=True)).to_be_visible()
        photo('services')
        visit('/employees')
        click(t('Novo funcionário','New employee'))
        dialog.get_by_placeholder(t('Nome completo','Full name')).fill('Equipe QA')
        field('Cargo','Role').fill('Técnico')
        field('Departamento','Department').fill('Suporte')
        field('Salário mensal','Monthly salary').fill('0.07')
        photo('employee')
        save()
        click(t('Preparar folha','Prepare payroll'))
        click(t('Revisar folha','Review payroll'))
        photo('review')
        assert len(read()['accounts'])==0
        click(t('Confirmar apropriação','Confirm accrual'))
        expect(dialog).to_have_count(0)
        page.locator('summary').filter(has_text=t('Obrigações e lançamentos','Liabilities and journal entries')).first.click()
        photo('payroll')
        click(t('Preparar folha','Prepare payroll'))
        expect(btn(t('Revisar folha','Review payroll'))).to_be_disabled()
        click(t('Cancelar','Cancel'))
        assert len(read()['accounts'])==1 and len(read()['entries'])==0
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
        dialog.locator('[name=discount]').first.fill('0.01')
        click(t('Adicionar produto','Add product'))
        dialog.locator('[name=item]').last.select_option(index=1)
        dialog.locator('[name=qty]').last.fill('2')
        dialog.locator('[name=discount]').last.fill('0.02')
        dialog.evaluate('(d)=>d.scrollTop=0')
        photo('order')
        dialog.locator('[data-testid=schedule] > summary').click()
        dialog.locator('[name=employee]').select_option(index=1)
        dialog.locator('[name=priority]').select_option('high')
        dialog.locator('input[type=file]').set_input_files({'name':'qa.txt','mimeType':'text/plain','buffer':b'Public test only'})
        expect(dialog.get_by_text('qa.txt')).to_be_visible()
        dialog.evaluate('(d)=>d.scrollTop=d.scrollHeight')
        photo('execution')
        click(t('Salvar orçamento','Save quote'))
        click(t('Registrar aprovação','Record approval'))
        click(t('Confirmar','Confirm'))
        click(t('Iniciar execução','Start work'))
        click(t('Concluir','Complete'))
        before=read()
        assert before['products'][0]['stock']==10 and len(before['accounts'])==1
        assert len(before['workOrders'])==1 and before['workOrders'][0]['total']==0.67
        visit('/services/work-orders')
        click(t('Faturar a prazo','Invoice on credit'))
        photo('invoice')
        click(t('Confirmar faturamento','Confirm invoice'))
        expect(dialog).to_have_count(0)
        visit('/services/work-orders')
        assert not btn(t('Faturar a prazo','Invoice on credit')).count()
        page.locator('summary').first.click()
        photo('history')
        after=read()
        assert len(after['sales'])==1 and len(after['entries'])==0 and len(after['accounts'])==2
        assert after['products'][0]['stock']==8 and len(after['moves'])==len(before['moves'])+1
        assert after['sales'][0]['cogs']==0.2 and after['sales'][0]['total']==0.67
        assert after['sales'][0]['workOrderId']==after['workOrders'][0]['id']
        assert after['workOrders'][0]['attachments'][0]['name']=='qa.txt'
        for kind in ['payroll.accrued','sale.recorded']:
            events=[e for e in after['ledger']['events'] if e['type']==kind]
            assert len(events)==1 and events[0]['status']=='posted'
            journal=[j for j in after['ledger']['journal'] if j['id']==events[0]['journalEntryId']]
            assert len(journal)==1 and sum(int(x['amountMinor'])*(1 if x['side']=='debit' else -1) for x in journal[0]['lines'])==0
        assert events[0]['payload']['serviceMinor']=='290000'
        visit('/sales')
        page.locator('summary:visible').filter(has_text=t('Venda mista','Mixed sale')).first.click()
        photo('sale')
        visit('/accounting?tab=cashbook')
        page.locator('summary:visible').filter(has_text=t('Vendas com contas','Sales linked')).first.click()
        page.locator('summary:visible').filter(has_text=t('Venda mista','Mixed sale')).first.click()
        expect(page.get_by_text(re.compile('.*'+events[0]['id'])).last).to_be_visible()
        photo('accounting')
        assert after['ledger']['journal']==read()['ledger']['journal']
        if args.origin.startswith('http://127.0.0.1'):
            # Additional cash-book display test only in a disposable local browser.
            visit('/sales')
            page.get_by_role('button',name=re.compile('Peça QA')).first.click()
            click(t('Registrar e confirmar pagamento','Record and confirm payment'))
            visit('/accounting?tab=cashbook')
            page.locator('summary:visible').filter(has_text=t('Produto · Detalhes','Product · Details')).first.click()
            expect(page.get_by_text(re.compile('.*Peça QA')).last).to_be_visible()
            assert len(read()['entries'])==1 and len(read()['sales'])==2
            photo('cash-trace')
        assert not writes and not errors and not network,(writes,errors,network)
        out=dict(viewport=width,lang=lang,theme=page.evaluate('document.documentElement.dataset.theme'),
                 workOrders=1,stock=8,sales=1,receivables=1,payroll=1,serviceMinor=290000,invoiceMinor=670000,
                 cogsMinor=200000,invoiceCashEntries=0,localExtraCashTest=args.origin.startswith("http://127.0.0.1"),balanced=True,errors=errors,httpErrors=network,remoteWrites=writes)
        (args.shots/f'{name}.json').write_text(json.dumps(out,indent=2))
        print(out,flush=True)
    except Exception:
        print(page.locator('body').inner_text()[-750:],errors,network,writes,flush=True)
        page.screenshot(path=str(args.shots/f'error-{name}.png'))
        raise
    finally:ctx.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--origin',choices=['http://127.0.0.1:4179','https://rc.estockmerge-erp-staging.pages.dev'],default='http://127.0.0.1:4179')
    parser.add_argument('--shots',type=Path,required=True)
    args=parser.parse_args()
    args.shots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'127.0.0.1'} if 'HTTPS_PROXY' in os.environ else None
        b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox','--disable-dev-shm-usage'],proxy=proxy)
        for w,lang in [(1440,'pt'),(390,'en')]:workflow(b,args,w,lang)
        b.close()
