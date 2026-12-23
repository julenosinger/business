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
        dialog.locator('[name=pricing]').select_option('quote')
        click(t('Salvar serviço','Save service'))
        visit('/employees')
        click(t('Novo funcionário','New employee'))
        dialog.get_by_placeholder(t('Nome completo','Full name')).fill('Equipe QA')
        field('Cargo','Role').fill('Técnico')
        field('Salário mensal','Monthly salary').fill('17')
        save()
        visit('/stock')
        click(t('Novo produto','New product'))
        field('Nome','Name').fill('Peça QA')
        field('SKU','SKU').fill('QA-12')
        dialog.get_by_role('button',name=t('Preços','Prices')).click()
        field('Custo médio contábil','Average accounting cost').fill('60')
        field('Preço de venda','Sale price').fill('90')
        dialog.get_by_role('button',name=t('Estoque','Stock')).click()
        field('Quantidade disponível','Available quantity').fill('3')
        save()
        visit('/purchases')
        page.get_by_label(t('Produto','Product'),exact=True).first.select_option(value=read()['products'][0]['id'])
        page.get_by_label(t('Quantidade','Quantity'),exact=True).first.fill('1')
        page.get_by_label(t('Custo unitário','Unit cost'),exact=True).first.fill('60')
        click(t('Registrar compra','Record purchase'))
        assert read()['products'][0]['stock']==4
        visit('/services/work-orders')
        click(t('Nova ordem de serviço','New work order'))
        click(t('Novo cliente','New customer'))
        dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
        dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
        click(t('Salvar','Save'))
        dialog.locator('[name=description]').fill('Instalação e material')
        dialog.locator('[name=item]').first.select_option(index=1)
        dialog.locator('[name=price]').first.fill('250')
        dialog.locator('[data-testid=schedule] > summary').click()
        dialog.locator('[name=employee]').select_option(index=1)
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
        def cost(source,category,amount,ref,planned=False):
            expand()
            click(t('Adicionar estimativa','Add estimate') if planned else t('Adicionar custo','Add cost'))
            def control(name):return dialog.locator('[name='+name+']')
            control('costSource').select_option(source)
            control('costCategory').select_option(category)
            if source=='stock':
                control('costProduct').select_option(index=1)
                control('inbound').select_option(index=1)
            else:control('costUnit').fill(str(amount))
            if source=='labor':
                control('costEmployee').select_option(index=1)
                control('costQuantity').fill('90')
            control('costDescription').fill(ref)
            control('costReference').fill('QA-'+ref)
            # The supplies on this distinct document are additional to the stock issue.
            if source=='expense' and category=='material' and not planned:
                expect(control('inventoryIntent')).to_have_value('pending')
                control('inventoryIntent').select_option('external')
                expect(control('inventoryIntent')).to_have_value('external')
            elif category=='transport':
                expect(control('inventoryIntent')).to_have_count(0)
            if source=='labor':photo('allocation')
            click(t('Salvar estimativa','Save estimate') if planned else t('Salvar rascunho de custo','Save cost draft'))
            expect(dialog).to_have_count(0)
            if planned:return
            if source=='stock':
                assert read()['products'][0]['stock']==4
                # Competing tabs, same cost identity. Both submit before releasing the Web Lock.
                other=ctx.new_page()
                other.goto(args.origin+'/services/work-orders',wait_until='domcontentloaded',timeout=65000)
                other.locator('[data-testid=costs] summary').first.click(timeout=40000)
                page.evaluate("""async()=>{await new Promise(ok=>{navigator.locks.request('gbos:erp:committed',()=>new Promise(done=>{window.releaseCost=done;ok()}))})}""")
                label=t('Confirmar consumo','Confirm consumption')
                try:
                    btn(label).click()
                    other.get_by_role('button',name=label,exact=True).first.click()
                finally:page.evaluate('window.releaseCost()')
                page.wait_for_timeout(800)
                other.close()
                assert read()['products'][0]['stock']==3
                assert len([m for m in read()['moves'] if m.get('serviceCostId')])==1
            elif source=='labor':click(t('Confirmar custo','Confirm cost'))
            else:click(t('Confirmar e criar conta a pagar','Confirm and create bill'))
            assert order()['costing']['rows'][-1]['state']=='posted'
        cost('expense','other','100','Previsão',True)
        assert len(read()['accounts'])==1
        def receipt(ref):
            dialog.locator('input[name=received]').fill('125.000000')
            dialog.locator('input[name=reference]').fill(ref)
            click(t('Confirmar recebimento','Confirm receipt'))
            expect(dialog).to_have_count(0)
        click(t('Aprovar com sinal','Approve with deposit'))
        receipt('QA-ADV')
        click(t('Iniciar execução','Start work'))
        cost('stock','part','60','Componente')
        cost('labor','labor','20','Instalação')
        cost('expense','material','10','Insumos')
        cost('expense','transport','5','Frete')
        assert len(read()['entries'])==1 and len(read()['accounts'])==3
        assert not any(a['source']=='payroll' for a in read()['accounts'])
        click(t('Concluir','Complete'))
        expect(page.get_by_text(t('Aguardando entrega / retirada','Awaiting delivery / pickup'),exact=True)).to_be_visible()
        click(t('Confirmar custos completos','Confirm all costs recorded'))
        click(t('Faturar a prazo','Invoice on credit'))
        click(t('Confirmar faturamento','Confirm invoice'))
        click(t('Registrar recebimento','Record receipt'))
        receipt('QA-FINAL')
        click(t('Confirmar entrega','Confirm delivery'))
        click(t('Registrar entrega','Record delivery'))
        visit('/services/work-orders')
        assert order()['delivered']['date'] and len(order()['costing']['rows'])==5
        assert len(read()['entries'])==2
        expand()
        expect(detail).to_contain_text('58%')
        detail.evaluate("x=>{x.scrollIntoView({block:'start'}); window.scrollBy(0,-125)}")
        photo('profit')
        visit('/finance')
        page.get_by_text(re.compile('OS-.*Frete')).filter(visible=True).first.wait_for()
        pay=page.get_by_role('button',name=t('Paguei','Mark paid'),exact=True).first
        pay.click()
        page.wait_for_timeout(500)
        end=read()
        assert len(end['entries'])==3 and end['entries'][0]['amount'] in (5,10),end['entries'][0]['amount']
        visit('/services/work-orders')
        expand()
        expect(detail).to_contain_text('58%')
        expect(detail).to_contain_text(str(250-end['entries'][0]['amount']))
        detail.get_by_text(t('Caixa administrativo da OS','Administrative cash flow'),exact=True).evaluate("x=>{x.scrollIntoView(); window.scrollBy(0,-135)}")
        photo('cash')
        visit('/reports')
        panel=page.locator('#service-performance')
        panel.locator('summary').first.click()
        for group in ['client','category','id']:
            panel.locator('select').last.select_option(group)
            expect(panel).to_contain_text('58%')
        panel.evaluate("x=>{x.scrollIntoView({block:'start'}); window.scrollBy(0,-125)}")
        photo('reports')
        assert len(end['sales'])==1 and end['sales'][0]['total']==250
        assert [a['status'] for a in end['accounts'] if a['kind']=='receivable']==['paid']
        assert [e['type'] for e in end['ledger']['events']].count('sale.recorded')==1
        for j in end['ledger']['journal']:
            assert not sum((1 if l['side']=='debit' else -1)*int(l['amountMinor']) for l in j['lines'])
        assert not (errors or network or writes),(errors,network,writes)
        print(dict(width=width,lang=lang,stock=3,estimate=100,costs=105,margin=58,profit=145,receipt=250,
                   paidExpense=end['entries'][0]['amount'],entries=len(end['entries']),journal=len(end['ledger']['journal']),
                   balanced=True,delivered=True,errors=errors,network=network,writes=writes),flush=True)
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
