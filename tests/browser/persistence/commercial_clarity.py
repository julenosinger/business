"""Disposable Chromium profile only. No wallets, payments, imported records or hosted writes."""
import argparse
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

from professional_builder import HEAD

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
        page.wait_for_timeout(170)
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
        for service in ['Repair QA','Mechanic QA']:
            click(t('Novo serviço','New service'))
            dialog.locator('[name=name]').fill(service)
            dialog.locator('[name=price]').fill('300')
            click(t('Salvar serviço','Save service'))
            expect(dialog).to_have_count(0)
        visit('/stock')
        for i,(product,cost,retail) in enumerate([('Screen QA',250,300),('Case QA',3,5),('Brake QA',20,30)]):
            click(t('Novo produto','New product'))
            field('Nome','Name').fill(product)
            field('SKU','SKU').fill('T18-'+str(i))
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
        audit=[]
        def order():return read()['workOrders'][-1]
        def open_cost():
            pane=page.get_by_test_id('costs').first
            if not pane.evaluate('n=>n.open'):pane.locator('summary').first.click()
            return pane
        def proof(label,net,cogs,profit,margin):
            d=read()
            assert not d['entries']
            accounts=d['accounts']
            assert sum(a['kind']=='payable' for a in accounts)==int(label=='C')
            assert len(d['sales'])==len(audit)+1
            o=order()
            sale=next(s for s in d['sales'] if s['id']==o['saleId'])
            assert sale['total']==net and sale['cogs']==cogs and sale['workOrderId']==o['id']
            moves=[m for m in d['moves'] if m.get('saleId')==sale['id']]
            assert len(moves)==(1 if label=='C' else 2) and sum(m['qty'] for m in moves)==2
            assert len(set(m['productId'] for m in moves))==len(moves)
            for prod in d['products']:
                assert prod['stock']==12-sum(m['qty'] for m in d['moves'] if m['kind']=='out' and m['productId']==prod['id'])
            events=[e for e in d['ledger']['events'] if e['type']=='sale.recorded' and e['payload']['saleId']==sale['id']]
            assert len(events)==1
            j=next(j for j in d['ledger']['journal'] if j['id']==events[0]['journalEntryId'])
            expected={'1100':net,'4100':-300,'4000':300-net,'5000':cogs,'1200':-cogs}
            for code,v in expected.items():
                assert sum(int(l['amountMinor'])*(1 if l['side']=='debit' else -1) for l in j['lines'] if l['accountCode']==code)==v*1000000
            for entry in d['ledger']['journal']:
                assert sum(int(l['amountMinor'])*(1 if l['side']=='debit' else -1) for l in entry['lines'])==0
            if label=='C':
                assert o['costing']['rows'][1]['estimateId']==o['costing']['rows'][0]['id']
                assert sum(a['amount'] for a in accounts if a['kind']=='payable')==100
            click(t('Confirmar custos completos','Confirm all costs recorded'))
            result=open_cost().get_by_test_id('direct-result')
            result.locator('summary').click()
            expect(result.locator('summary')).to_contain_text(str(profit))
            expect(result).to_contain_text(margin.replace('.',t(',','.'))+'%')
            expect(result).to_contain_text(t('Custos conferidos','Costs reviewed'))
            shot(result,'profit-'+label)
            audit.append(dict(case=label,net=net,cogs=cogs,other=net-profit-cogs,result=profit,margin=margin,
                              moves=len(moves),units=2,accounts=expected,balanced=True,profitText=result.text_content()))
        for case,net,cogs,profit,margin in [('A',300,253,47,'15.67'),('B',305,253,52,'17.05'),('C',360,40,220,'61.11')]:
            print('case',case,flush=True)
            prior=read()
            click(t('Nova ordem de serviço','New work order'))
            if case=='A':
                click(t('Novo cliente','New customer'))
                dialog.get_by_placeholder(t('Nome fantasia / nome de exibição','Trade / display name')).fill('Cliente QA')
                dialog.get_by_placeholder('name@example.com').first.fill('sample@example.invalid')
                click(t('Salvar','Save'))
            else:control('customer').select_option(index=1)
            control('description').fill('QA '+case)
            pick(dialog.locator('[data-row=service]').first,'Mechanic QA' if case=='C' else 'Repair QA')
            click(t('Adicionar material','Add material'))
            if case=='C':
                control('charge').first.select_option('billed')
                pick(dialog,'Brake QA')
                control('qty').last.fill('2')
            else:
                pick(dialog,'Screen QA')
                if case=='A':
                    click(t('Adicionar material','Add material'))
                    pick(dialog,'Case QA')
                    assert control('charge').last.input_value()=='included'
                else:
                    click(t('Adicionar produto','Add product'))
                    extra=dialog.locator('[data-row=extra]')
                    pick(extra,'Case QA')
                    price=extra.locator('input[name=price]')
                    expect(price).to_have_value('5')
                    price.fill('0')
                    gift=extra.get_by_role('checkbox')
                    expect(gift).not_to_be_checked()
                    gift.check()
                    expect(dialog.get_by_test_id('commercial-review')).to_contain_text(t('Cortesia confirmada','Confirmed gift'))
                    shot(extra,'gift')
                    price.fill('5')
                    price.fill('0')
                    expect(gift).not_to_be_checked()
                    price.fill('5')
                    shot(extra,'retail')
            section=dialog.get_by_test_id('commercial-review')
            expect(section).to_contain_text(t('Material cobrado à parte','Separately charged material') if case=='C' else t('Incluído no preço','Included in service'))
            if case=='B':expect(section).to_contain_text(t('Produto adicional de varejo','Additional retail product'))
            shot(section,'review-'+case)
            click(t('Salvar orçamento','Save quote'))
            expect(dialog).to_have_count(0)
            assert order()['total']==net
            if case=='C':
                open_cost()
                click(t('Adicionar estimativa','Add estimate'))
                control('costCategory').select_option('part')
                control('costDescription').fill('Tire QA')
                control('costUnit').fill('100')
                click(t('Salvar estimativa','Save estimate'))
                expect(dialog).to_have_count(0)
            click(t('Registrar aprovação','Record approval'))
            expect(dialog.get_by_test_id('commercial-review')).to_be_visible()
            expect(dialog).to_contain_text(str(profit))
            shot(dialog.get_by_test_id('commercial-review'),'approval-'+case)
            click(t('Confirmar','Confirm'))
            click(t('Iniciar execução','Start work'))
            click(t('Concluir','Complete'))
            for key in ['moves','sales','accounts','products','entries']:
                assert read()[key]==prior[key]
            click(t('Faturar a prazo','Invoice on credit'))
            click(t('Confirmar faturamento','Confirm invoice'))
            expect(dialog).to_have_count(0)
            visit('/services/work-orders')
            pane=open_cost()
            if case=='B':
                before=read()
                movement=next(m for m in before['moves'] if m.get('saleId')==order()['saleId'])
                click(t('Adicionar custo','Add cost'))
                control('costCategory').select_option('part')
                control('costDescription').fill('Potential overlap QA')
                control('costUnit').fill('250')
                control('costReference').fill(movement['id'])
                click(t('Salvar despesa a pagar','Save payable expense'))
                expect(dialog.get_by_role('alert')).to_be_visible()
                assert read()==before
                shot(dialog.get_by_test_id('cost-risk'),'D-risk')
                click(t('Salvar rascunho de custo','Save cost draft'))
                expect(dialog).to_have_count(0)
                click(t('Editar custo','Edit cost'))
                control('inventoryIntent').select_option('stock')
                control('stockReference').select_option(movement['id'])
                photo('D-link')
                click(t('Vincular sem lançar despesa','Link without posting expense'))
                expect(dialog).to_have_count(0)
                visit('/services/work-orders')
                pane=open_cost()
                after=read()
                assert sum(h.get('consumption',{}).get('moveId')==movement['id'] for h in order()['costing']['audit'])==1
                assert order()['costing']['rows'][0]['state']=='discarded'
                for key in ('sales','products','accounts','entries','moves'):assert before[key]==after[key]
                for key in ('events','journal'):assert before['ledger'][key]==after['ledger'][key]
                print('D: posting prevented, kept draft, linked issue once, no financial mutation',flush=True)
            elif case=='C':
                click(t('Registrar realização','Record actual cost'))
                expect(control('costUnit')).to_have_value('100.000000')
                control('inventoryIntent').select_option('external')
                shot(dialog.get_by_test_id('cost-risk'),'external')
                click(t('Salvar despesa a pagar','Save payable expense'))
                expect(dialog).to_have_count(0)
            proof(case,net,cogs,profit,margin)
        end=read()
        visit('/sales')
        page.locator('summary:visible').filter(has_text=t('Venda mista','Mixed sale')).first.click()
        result=page.locator('[data-testid=direct-result]:visible').first
        expect(result).to_contain_text('220')
        result.locator('summary').click()
        assert result.text_content()==audit[-1]['profitText']
        shot(result,'sales')
        visit('/reports')
        page.locator('#service-performance summary').filter(has_text=t('Detalhar resultado','View breakdown')).first.click()
        for case,o in zip(audit,end['workOrders']):
            section=page.locator('#service-performance section').filter(has=page.locator('h4',has_text=o['id'][-8:])).last
            result=section.get_by_test_id('direct-result')
            result.locator('summary').click()
            assert result.text_content()==case['profitText']
        shot(result,'report')
        visit('/services/work-orders')
        for key in ['ledger','products','accounts','workOrders','moves','sales','entries']:
            assert read()[key]==end[key],key
        assert not (errors or network or writes),(errors,network,writes)
        result=dict(origin=args.origin,lang=lang,width=width,test=audit,clarified=True,reloaded=True,errors=errors,network=network,writes=writes)
        (args.shots/f'{name}.json').write_text(json.dumps(result,indent=2))
        print('A/B/C/D checks passed',name,flush=True)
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
