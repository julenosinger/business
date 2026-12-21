"""Run against a Vite-built register fixture. All HTTP requests are intercepted locally."""
import argparse
import asyncio
import json
import mimetypes
import tempfile
import re
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright

async def verify(args):
    origin = 'https://registers.invalid'
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=args.chromium)
        context = await browser.new_context(service_workers='block')
        async def serve(route):
            url = urlsplit(route.request.url)
            file = args.dist / url.path.lstrip('/')
            if url.hostname == 'registers.invalid' and file.is_file():
                await route.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file.name)[0])
            else:
                await route.abort()
        await context.route('**/*',serve)
        async def tab():
            page = await context.new_page()
            await page.goto(origin + '/tests/browser/persistence/index.html')
            await page.wait_for_function('!!window.register')
            return page
        a = await tab()
        await a.evaluate("""() => register.addProduct({sku:'R',name:'Synthetic product',category:'Test',
          unit:'ea',cost:0.10,price:0.20,stock:100,minStock:0})""")
        b, c = await asyncio.gather(tab(),tab())
        product = await b.evaluate('register.data.products[0].id')
        async def sell(page, key, qty=1):
            return await page.evaluate("""([productId,intentId,qty])=>register.recordSale({
                intentId,method:'prazo',items:[{productId,qty,price:0.2}]})""",[product,key,qty])
        async def state(page):
            return await page.evaluate("""async()=>{const {data:d,revision}=await readState();return {
              revision,sales:d.sales.map(s=>({key:s.intentId,total:s.total,cogs:s.cogs})),stock:d.products[0].stock,
              value:d.products[0].stock*d.products[0].cost,receivables:d.accounts.map(a=>a.amount),
              journals:d.ledger.journal.map(j=>j.lines.map(l=>[l.side,l.amountMinor])),out:d.moves.filter(m=>m.kind==='out').length}}""")
        results = await asyncio.gather(sell(a,'a'),sell(b,'b'))
        assert all(r['ok'] for r in results) and len({r['saleId'] for r in results}) == 2, results
        fresh = await tab()
        d = await state(fresh)
        assert (len(d['sales']),len(d['receivables']),d['stock'],d['out']) == (2,2,98,2),d
        assert sum(Decimal(str(s['total'])) for s in d['sales']) == Decimal('.40')
        assert sum(Decimal(str(s['cogs'])) for s in d['sales']) == Decimal('.20')
        assert abs(d['value'] - 9.80) < 1e-12
        for lines in d['journals']:
            assert sum(int(n) if side=='debit' else -int(n) for side,n in lines) == 0
        print('two registers, reopen:',json.dumps(d),flush=True)
        assert await fresh.evaluate('metrics()') == {'revenue':.4,'cogs':.2,'inventory':9.8}
        ctx = await fresh.evaluate('syntheticContext(true)')
        assert ctx['source']=='browser_snapshot' and ctx['currency']=='USDC'
        figures=ctx['data']
        assert figures['sales']['salesRevenueMinor']=='400000'
        assert figures['obligations']['receivableInReportingCurrencyMinor']=='400000'
        assert figures['intelligence']['reportGrossProfitMinor']=='200000'
        assert figures['inventory']['inventoryValueMinor']=='9800000'
        assert figures['ledger']['journalEntries']==len(d['journals'])
        assert d['revision']==(await state(fresh))['revision']
        print('ERP and read-only Copilot projections agree after simultaneous sales: PASS',flush=True)
        for i in range(8):
            group = await asyncio.gather(*(sell(p,f'{i}-{k}') for k,p in enumerate([a,b,c])))
            assert all(r['ok'] for r in group)
        repeated = await asyncio.gather(*(sell(p,'retry') for p in [a,b,c]))
        assert len({r['saleId'] for r in repeated}) == 1
        assert not (await sell(c,'retry',2))['ok']
        await asyncio.gather(sell(a,'setting'),b.evaluate("()=>register.updateSettings({owner:'Synthetic owner'})"))
        # A quota failure at the IDB write must reject before acknowledgement.
        await a.evaluate("""()=>{window.savedPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException('synthetic','QuotaExceededError')}}""")
        before = await state(a)
        try:
            await sell(a,'quota')
        except Exception as error:
            assert 'synthetic' in str(error) or 'storage' in str(error), error
        else:
            raise AssertionError('failed storage acknowledged')
        assert before == await state(a)
        await a.evaluate('()=>{IDBObjectStore.prototype.put=window.savedPut}')
        stock = before['stock']
        assert (await sell(c,'bulk',stock-1))['ok']
        last = await asyncio.gather(sell(a,'last-A'),sell(b,'last-B'),sell(c,'last-C'))
        assert sum(r['ok'] for r in last) == 1
        await asyncio.gather(*(p.close() for p in [a,b,c,fresh]))
        final = await state(await tab())
        assert final['stock'] == 0 and len(final['sales']) == len(final['receivables']) == final['out'] == 30
        assert len({s['key'] for s in final['sales']}) == 30
        print('three registers, 8 rounds, retries, settings, quota, last unit and reopen: PASS')
        p, q = await asyncio.gather(tab(), tab())
        sku = await p.evaluate("""()=>register.addProduct({sku:'mixed',name:'Cases',unit:'kg',saleByWeight:true,
          stock:10,minStock:0,cost:.10,price:.2,category:'test'})""")
        supplier = await q.evaluate("""()=>register.addContact({kind:'supplier',name:'Synthetic vendor',doc:'',email:'',phone:'',wallet:''})""")
        assert supplier['ok']
        order = {'supplierId':supplier['id'],'paidNow':False,'dueDate':'2026-12-31','awaitReceipt':True,
                 'intentId':'purchase-concurrency','items':[{'productId':sku,'qty':5,'cost':.10}]}
        assert await p.evaluate('input=>register.recordPurchase(input)',order)
        async def sale(page, identity, pid=sku):
            return await page.evaluate("""([id,productId])=>register.recordSale({intentId:id,method:'prazo',items:[{productId,qty:1,price:.2}]})""",[identity,pid])
        async def receive():
            return await q.evaluate("""async()=>{const d=await register.snapshot(),s=d.shipments[0];return register.receiveShipmentGoods(s.id,{
              notes:'Short shipment',closeWithDifference:true,lines:[{itemId:s.items[0].id,receivedQty:4,damagedQty:0}]})}""")
        sold, received = await asyncio.gather(sale(p,'with-receipt'),receive())
        assert sold['ok'] and received['ok']
        src = await q.evaluate("async()=>(await register.snapshot()).accounts.find(a=>a.source==='purchase').id")
        await q.evaluate('id=>register.settleAccount(id)',src)
        sold, credit = await asyncio.gather(sale(p,'with-credit'),q.evaluate("id=>register.confirmSupplierCredit(id,'0.10','Synthetic vendor credit')",src))
        assert sold['ok'] and credit
        employee = await q.evaluate("""()=>register.addEmployee({name:'Synthetic',role:'Clerk',salary:.02,wallet:'',admission:'2026-01-01',active:true})""")
        assert employee['ok'],employee
        sold, paid = await asyncio.gather(sale(p,'with-payroll'),q.evaluate("()=>register.runPayroll('2026-12','2027-01-05')"))
        assert sold['ok'] and paid==1,(sold,paid)
        sold, report = await asyncio.gather(sale(p,'with-reconciliation'),q.evaluate('()=>register.reconcileMissing([])'))
        assert sold['ok'] and report['ok']
        sold, archive = await asyncio.gather(sale(p,'with-export'),q.evaluate('()=>register.snapshot()'))
        assert sold['ok']
        keys = [s['id'] for s in archive['sales']]
        assert len(keys)==len(set(keys))
        assert set(keys).issubset({a['sourceId'] for a in archive['accounts'] if a['source']=='sale'})
        sku2 = await q.evaluate("""()=>register.addProduct({sku:'third',name:'Third product',unit:'ea',
          stock:2,minStock:0,cost:.1,price:.2,category:'test'})""")
        pair = await asyncio.gather(sale(p,'distinct-a'),sale(q,'distinct-b',sku2))
        assert all(r['ok'] for r in pair)
        live = await p.evaluate('()=>register.snapshot()')
        assert next(i['stock'] for i in live['products'] if i['id']==sku)==8
        assert next(i['stock'] for i in live['products'] if i['id']==sku2)==1
        assert len(live['receipts'])==1 and len([a for a in live['accounts'] if a['source']=='payroll'])==1
        print('sale concurrent with receipt, credit, payroll, reconciliation, backup and different product: PASS',flush=True)
        # An already-open restoration form cannot replace intervening commits.
        await q.evaluate('()=>{window.restoreFromOldView=register.importData}')
        assert (await sale(p,'fence'))['ok']
        try:
            await q.evaluate('d=>restoreFromOldView(d)',live)
        except Exception as err:
            assert 'stale_snapshot' in str(err)
        else:
            raise AssertionError('stale restore replaced intervening changes')
        print('stale restoration refused: PASS',flush=True)
        # A legacy product fixture is imported through the same business command as Settings.
        live=await p.evaluate('()=>register.snapshot()')
        legacy=next(i for i in live['products'] if i['id']==sku)
        legacy['costCurrency']=None
        await p.evaluate('d=>register.importData(d)',live)
        await q.reload()
        await q.wait_for_function('!!window.register')
        assert (await sale(q,'legacy-review'))['ok']
        ls=await q.evaluate("async()=>(await register.snapshot()).sales.find(s=>s.intentId==='legacy-review')")
        assert ls['cogsStatus']=='pending_review'
        doc={'saleId':ls['id'],'accountingDate':ls['date'],'reason':'Reviewed synthetic invoice',
             'evidence':[{'productId':sku,'quantity':1,'currency':'USDC','unitCost':'0.10','document':'Synthetic invoice'}]}
        recovered=await asyncio.gather(*(page.evaluate('d=>register.recoverSaleCosts(d)',doc) for page in [p,q]))
        assert recovered[0] and recovered[0]==recovered[1],recovered
        after=await q.evaluate('()=>register.snapshot()')
        assert sum(j['id']==recovered[0] for j in after['ledger']['journal'])==1
        assert next(i['stock'] for i in after['products'] if i['id']==sku)==6
        print('concurrent documented COGS, one adjustment, stock preserved: PASS',flush=True)
        # Commit completed, but the caller lost its acknowledgement.
        missing_ack = 'no-ack'
        await q.evaluate("""([id,sku])=>{void register.recordSale({method:'prazo',intentId:id,items:[{productId:sku,qty:1,price:.2}]})}""",[missing_ack,sku])
        await p.wait_for_function("async()=> (await readState()).data.sales.some(s=>s.intentId==='no-ack')")
        await q.close()
        q = await tab()
        replay = await sale(q,missing_ack)
        assert replay['ok']
        assert await q.evaluate("async()=>(await readState()).data.sales.filter(s=>s.intentId==='no-ack').length")==1
        # Explicit abort: stop the in-progress put and close/reload the cashier.
        prev=await state(p)
        await q.evaluate("""()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){
          const r=put.apply(this,args);this.transaction.abort();return r
        }}""")
        try:
            await sale(q,'aborted')
        except Exception as err:
            assert 'abort' in str(err).lower()
        else:
            raise AssertionError('abort acknowledged')
        await q.reload()
        await q.wait_for_function('!!window.register')
        assert prev==await state(q)
        assert (await sale(q,'aborted'))['ok']
        print('lost acknowledgement, explicit abort, reload and retry: PASS',flush=True)
        # Hold the lock, queue a sale, and close the submitting tab before granting it.
        await p.evaluate("""()=>{void navigator.locks.request('gbos:erp:committed',()=>new Promise(r=>{window.releaseLock=r}))}""")
        await p.wait_for_function('!!window.releaseLock')
        await q.evaluate("""sku=>{void register.recordSale({intentId:'closed-before',method:'prazo',items:[{productId:sku,qty:1,price:.2}]})}""",sku)
        await q.close()
        await p.evaluate('releaseLock()')
        q=await tab()
        assert not await q.evaluate("async()=>(await readState()).data.sales.some(s=>s.intentId==='closed-before')")
        assert (await sale(q,'closed-before'))['ok']
        print('queued submission interrupted by tab closure: PASS',flush=True)
        # Two clients append messages to one conversation while ERP data stays untouched.
        financial = await state(p)
        await p.evaluate("chat.actions.send('Synthetic initial question',syntheticContext())")
        await p.wait_for_function('chat.snapshot().conversations.length===1 && chat.snapshot().conversations[0].messages.at(-1).status==="unavailable"')
        cid=await p.evaluate('chat.snapshot().conversations[0].id')
        await q.reload()
        await q.wait_for_function('!!window.register')
        await q.evaluate('id=>chat.actions.select(id)',cid)
        await asyncio.gather(*(page.evaluate('m=>chat.actions.send(m,syntheticContext())',msg) for page,msg in [(p,'Synthetic A'),(q,'Synthetic B')]))
        await p.wait_for_function("""()=>Object.keys(localStorage).filter(k=>k.includes(':chat:')).some(k=>{
          const v=JSON.parse(localStorage[k]).value
          return v?.messages?.length===6 && v.messages.filter(m=>m.status==='unavailable').length===3
        })""")
        assert financial==await state(q)
        print('two writers on one local conversation, financial revision unchanged: PASS',flush=True)
        # Interrupt a real transaction after the put request, before completion.
        started=asyncio.Event()
        await q.expose_function('testPutStarted',started.set)
        await q.evaluate("""()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){
          const r=put.apply(this,args)
          if(args[1]==='head'){const keep=()=>{this.getKey('head').onsuccess=keep};keep();void testPutStarted()}
          return r
        }}""")
        await q.evaluate("""id=>{void register.recordSale({method:'prazo',intentId:'interrupt-put',items:[{productId:id,qty:1,price:.2}]})}""",sku)
        await asyncio.wait_for(started.wait(),5)
        await q.close()
        q=await tab()
        assert (await sale(q,'interrupt-put'))['ok']
        assert await q.evaluate("async()=>(await readState()).data.sales.filter(s=>s.intentId==='interrupt-put').length")==1
        print('tab closed inside live readwrite transaction; retry retained exactly one sale: PASS',flush=True)
        # Migration interrupted on the first seed never changes the original key.
        ctx2=await browser.new_context(service_workers='block')
        await ctx2.route('**/*',serve)
        await ctx2.add_init_script("""if(!sessionStorage.getItem('failed-first')){
          sessionStorage.setItem('failed-first','1');localStorage.setItem('gbos:v1',JSON.stringify({settings:{company:'Synthetic legacy'}}))
          const put=IDBObjectStore.prototype.put
          IDBObjectStore.prototype.put=function(...args){const r=put.apply(this,args);this.transaction.abort();return r}
        }""")
        migrate=await ctx2.new_page()
        await migrate.goto(origin+'/tests/browser/persistence/index.html')
        await migrate.get_by_role('status').filter(has_text=re.compile('indisponíveis|unavailable')).wait_for()
        old=await migrate.evaluate("localStorage.getItem('gbos:v1')")
        await migrate.reload()
        await migrate.wait_for_function('!!window.register')
        migrated=await migrate.evaluate('readState()')
        assert migrated['revision']==1 and migrated['data']['settings']['company']=='Synthetic legacy'
        assert await migrate.evaluate("localStorage.getItem('gbos:v1')")==old
        await migrate.reload()
        await migrate.wait_for_function('!!window.register')
        assert migrated==await migrate.evaluate('readState()')
        print('interrupted migration, original retained and idempotent reopen: PASS',flush=True)
        # Close the browser process and reopen the same isolated on-disk profile.
        with tempfile.TemporaryDirectory() as profile:
            for fresh_start in [True,False]:
                durable=await pw.chromium.launch_persistent_context(profile,executable_path=args.chromium,service_workers='block')
                await durable.route('**/*',serve)
                tab1=await durable.new_page()
                await tab1.goto(origin+'/tests/browser/persistence/index.html')
                await tab1.wait_for_function('!!window.register')
                if fresh_start:
                    disk_id=await tab1.evaluate("""()=>register.addProduct({sku:'disk',name:'Synthetic disk',unit:'ea',stock:2,minStock:0,cost:.1,price:.2,category:'Test'})""")
                    assert (await sale(tab1,'persistent-profile',disk_id))['ok']
                else:
                    disk=await state(tab1)
                    assert len(disk['sales'])==1 and disk['stock']==1 and disk['out']==1 and len(disk['receivables'])==1
                await durable.close()
        print('full browser process exit and reopen retained confirmed sale: PASS',flush=True)
        fallback=await browser.new_context(service_workers='block')
        await fallback.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
        await fallback.route('**/*',serve)
        tabs=[await fallback.new_page() for _ in range(3)]
        for t in tabs:
            await t.goto(origin+'/tests/browser/persistence/index.html')
            await t.wait_for_function('!!window.register')
        item=await tabs[0].evaluate("()=>register.addProduct({sku:'fallback',name:'Fallback',unit:'ea',stock:3,minStock:0,cost:.1,price:.2,category:'Test'})")
        outcomes=await asyncio.gather(*(sale(t,'fallback-'+str(i),item) for i,t in enumerate(tabs)),return_exceptions=True)
        for i,outcome in enumerate(outcomes):
            if isinstance(outcome,Exception):
                assert 'stale_state' in str(outcome)
                outcome=await sale(tabs[i],'fallback-'+str(i),item)
            assert outcome['ok']
        fallback_state=await state(tabs[0])
        assert len(fallback_state['sales'])==len(fallback_state['receivables'])==3
        assert fallback_state['stock']==0 and fallback_state['out']==3
        await tabs[0].evaluate("()=>register.updateSettings({owner:'Synthetic operator'})")
        vendor=await tabs[1].evaluate("()=>register.addContact({kind:'supplier',name:'Vendor receipt race',email:'',doc:'',wallet:'',phone:''})")
        assert vendor['ok']
        assert await tabs[1].evaluate('v=>register.recordPurchase(v)',{'supplierId':vendor['id'],'paidNow':False,'dueDate':'2026-12-31','awaitReceipt':True,'items':[{'productId':item,'qty':2,'cost':.1}]})
        candidate={'kind':'products','source':'fixture','sheet':'new','locale':'en','selected':[{'line':2,'target':None,'raw':{'sku':'RACE-SHEET','name':'Imported product'}}]}
        await tabs[0].evaluate('async a=>{window.importPlan=await reviewImport(a)}',candidate)
        async def apply_import():
            return await tabs[0].evaluate('()=>confirmEnterprise(window.importPlan)')
        async def apply_delivery():
            return await tabs[1].evaluate('''async()=>{const {data}=await readState();const s=data.shipments[0];return register.receiveShipmentGoods(s.id,{lines:[{itemId:s.items[0].id,receivedQty:2,damagedQty:0}]})}''')
        imported,received=await asyncio.gather(apply_import(),apply_delivery(),return_exceptions=True)
        if isinstance(received,Exception):
            assert 'stale' in str(received)
            received=await apply_delivery()
        assert received['ok'],received
        if isinstance(imported,Exception):
            assert 'stale' in str(imported)
            await tabs[0].evaluate('async a=>{window.importPlan=await reviewImport(a)}',candidate)
            imported=await apply_import()
        assert len(imported['records'])==1 and (await apply_import())['id']==imported['id']
        await tabs[2].reload()
        await tabs[2].wait_for_function('!!window.register')
        data=await tabs[2].evaluate('async()=>(await readState()).data')
        assert len(data['enterpriseReceipts'])==1 and len(data['receipts'])==1
        assert sum(p['sku']=='RACE-SHEET' for p in data['products'])==1
        assert next(p for p in data['products'] if p['id']==item)['stock']==2
        print('Concurrent purchase receipt and reviewed master-data import, retry and reopen: PASS',flush=True)
        await fallback.close()
        print('IndexedDB without Web Locks, concurrent writes and retry: PASS',flush=True)
        # Fresh context. The previous exercises and their history remain intact.
        context = await browser.new_context(service_workers='block')
        await context.route('**/*', serve)
        a = await tab()
        created = await a.evaluate("""async()=>{
          const c = await register.addContact({kind:'customer',name:'QA',doc:'',email:'',phone:'',wallet:''})
          const emp = await register.addEmployee({name:'QA',role:'QA',wallet:'',active:true,salary:0.07,admission:'2026-01-01'})
          const productId = await register.addProduct({sku:'W',name:'QA',unit:'un',cost:.1,price:.2,stock:3,minStock:0,category:'QA'})
          await register.saveService({name:'Task',price:.30,active:true})
          const serviceId = (await readState()).data.services[0].id
          const items=[{serviceId,qty:1,price:.3,discount:.01},{productId,qty:2,price:.2,discount:.02}]
          const input={customerId:c.id,employeeId:emp.id,items,description:'QA',requestId:'once'}
          if(!await register.saveWorkOrder(input))throw Error('draft')
          const id = (await readState()).data.workOrders[0].id
          return {workOrderId:id,intentId:'work-order:'+id,items,customerId:c.id,method:'prazo',dueDate:'2027-01-05'}
        }""")
        await a.wait_for_function("register.data.workOrders.length===1")
        await a.evaluate('()=>{window.staleOrderWriter=register.moveWorkOrder}')
        for phase in ('approved','in_progress','completed'):
            assert await a.evaluate('([id,s])=>register.moveWorkOrder(id,s)',[created['workOrderId'],phase])
            await a.wait_for_function("s=>register.data.workOrders[0].status===s",arg=phase)
        try:
            await a.evaluate("id=>staleOrderWriter(id,'canceled','stale')",created['workOrderId'])
        except Exception as error:
            assert 'stale_snapshot' in str(error)
        else:
            raise AssertionError('stale cancellation accepted')
        b = await tab()
        bill = lambda page: page.evaluate('v=>register.recordSale(v)', created)
        # An interrupted write may not leave the order invoiced or decrement stock.
        await a.evaluate("""()=>{window.orig=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException('interrupted','QuotaExceededError')}}""")
        before = await state(a)
        try:
            await bill(a)
        except Exception as error:
            assert 'interrupted' in str(error) or 'storage' in str(error), error
        else:
            raise AssertionError('interrupted invoice acknowledged')
        assert before == await state(b)
        await a.evaluate('()=>{IDBObjectStore.prototype.put=window.orig}')
        receipts = await asyncio.gather(bill(a), bill(b))
        assert all(r['ok'] for r in receipts) and receipts[0]==receipts[1]
        retry = await bill(await tab())
        assert retry == receipts[0]
        counts = await asyncio.gather(*(p.evaluate("()=>register.runPayroll('2026-12','2027-01-05')") for p in (a,b)))
        assert sorted(counts)==[0,1]
        current = await tab()
        data = await current.evaluate('async()=>(await readState()).data')
        assert len(data['sales'])==len(data['workOrders'])==1 and data['products'][0]['stock']==1
        assert len(data['accounts'])==2 and not data['entries']
        assert sum(m['kind']=='out' for m in data['moves'])==1
        for event in ['sale.recorded','payroll.accrued']:
            assert sum(e['type']==event and e['status']=='posted' for e in data['ledger']['events'])==1
        print('Work order, interrupted write, concurrent invoice, payroll and lost receipt replay: PASS',flush=True)
        account=next(v for v in data['accounts'] if v['source']=='sale')
        part=dict(id=account['id'],expected='670000',
                  receipt=dict(date=data['sales'][0]['date'],amountMinor='300000',reference='RC-V1',method='pix'))
        collect=lambda page: page.evaluate('v=>register.receiveAdministrative(v)',part)
        # The repeated submit must survive retry after a torn attempt, with one cash line.
        await current.evaluate("""()=>{window.origPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=()=>{throw new DOMException('interrupted','QuotaExceededError')}}""")
        try:
            await collect(current)
        except Exception as error:
            assert 'interrupted' in str(error) or 'storage' in str(error)
        else:
            raise AssertionError('interrupted receipt acknowledged')
        await current.evaluate('()=>{IDBObjectStore.prototype.put=window.origPut}')
        assert await current.evaluate('async()=>(await readState()).data') == data
        assert sorted(await asyncio.gather(collect(a),collect(b)))==[False,True]
        again=await tab()
        assert not await collect(again)
        restored=await again.evaluate('async()=>(await readState()).data')
        assert len(restored['entries'])==1 and restored['entries'][0]['amount']==0.30
        assert sum(e['type']=='receivable.settled' for e in restored['ledger']['events'])==1
        assert restored['sales']==data['sales'] and restored['moves']==data['moves']
        print('Receipt interruption, two simultaneous tabs and reload retry: PASS',flush=True)

        # One intent, distinct tabs and a lost return. A storage failure must leave no
        # unpaired cash line, journal entry, idempotency record or paid status.
        first,second=await tab(),await tab()
        intent=dict(kind='receivable',operationId='register-qa-final',id=account['id'],expected='370000',
                    receipt=dict(date=data['sales'][0]['date'],amountMinor='370000',reference='RC-V2',method='pix'))
        submit=lambda p: p.evaluate('v=>register.submitReceipt(v)',intent)
        await first.evaluate("""()=>{window.savePut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=()=>{
          throw new DOMException('interrupted','QuotaExceededError')}}""")
        assert await submit(first)==dict(ok=False,code='storage')
        assert await second.evaluate('async()=>(await readState()).data') == restored
        await first.evaluate('()=>{IDBObjectStore.prototype.put=window.savePut}')
        answers=await asyncio.gather(submit(first),submit(second))
        assert sorted(r['replayed'] for r in answers)==[False,True], answers
        new=await tab()
        final=await submit(new)
        assert final['ok'] and final['replayed']
        assert all({**r,'replayed':True}==final for r in answers)
        committed=await new.evaluate('async()=>(await readState()).data')
        assert len(committed['entries'])==2 and committed['entries'][0]['amount']==0.37
        assert len(committed['ledger']['journal'])==len(restored['ledger']['journal'])+1
        assert sum(e['type']=='receivable.settled' for e in committed['ledger']['events'])==2
        assert committed['moves']==restored['moves'] and committed['sales']==restored['sales']
        paid=next(v for v in committed['accounts'] if v['id']==account['id'])
        assert paid['status']=='paid' and len(paid['settlements'])==2
        print('Atomic failure, same operation in two tabs and repeat after reload return one journal receipt: PASS',flush=True)
        await context.close()
        await browser.close()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium')
    asyncio.run(verify(parser.parse_args()))
