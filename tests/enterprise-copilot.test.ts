import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { EnterpriseAction, Selection } from '../src/lib/enterprise/actions'
GlobalRegistrator.register()
const {hydrateStore,storeCommands}=await import('../src/lib/store')
const {stageAction,checkAction,verifyPlan,review}=await import('../src/lib/enterprise/actions')
const {classify,csv,mapHeaders,decimal}=await import('../src/lib/enterprise/sheet')
const {currentScope}=await import('../src/lib/ai-profile')
const {stockValue}=await import('../src/lib/selectors')
const {parseBackup}=await import('../src/lib/backup')
function fixture(){
  const data=hydrateStore(null);data.settings.owner='Synthetic owner';data.settings.currency='USDC'
  const ref={current:data}
  const store=storeCommands(data,ref,v=>{ref.current=v},()=>Promise.resolve(undefined),()=>{})
  return {store,ref,base:{data,revision:1,generation:1,legacy:null}}
}
const product=(selected:Selection[]):EnterpriseAction=>({kind:'products',source:'synthetic',sheet:'Items',locale:'en',selected})
test('maps bilingual CSV, leading zeros, decimal grouping and quoted separators without executing cells',()=>{
  expect(csv('SKU;Nome;Custo\r\n0001;"A; B";1,20')).toEqual([['SKU','Nome','Custo'],['0001','A; B','1,20']])
  expect(mapHeaders(['Nome do produto','Barcode','Moeda do custo','Unmapped'])).toEqual(['name','barcode','costCurrency',''])
  expect(decimal('1.000,01','pt')).toBe(1000.01);expect(()=>decimal('1,000,01','en')).toThrow()
  expect(()=>csv('"unfinished')).toThrow()
})
test('150 rows classify as 132 new, 15 existing and 3 invalid; master updates require explicit matching identity',()=>{
  const {store,ref}=fixture()
  const rows=Array.from({length:150},(_,i)=>({sku:'S'+i,name:'Product '+i,price:'1.00'}))
  stageAction(store,product(rows.slice(132,147).map((raw,i)=>({raw,line:i+1,target:null}))),'first')
  rows[147].name=''; rows[148].price='-1';rows[149].name='=formula'
  const checked=classify(ref.current,rows,'en')
  expect(checked.filter(r=>r.ok&&!r.existingId)).toHaveLength(132)
  expect(checked.filter(r=>r.ok&&r.existingId)).toHaveLength(15)
  expect(checked.filter(r=>!r.ok)).toHaveLength(3)
  expect(()=>stageAction(store,product([{raw:rows[132],line:1,target:null}]),'unapproved-update')).toThrow('stale')
  const ids=stageAction(store,product(rows.slice(0,132).map((raw,i)=>({raw,line:i+1,target:null}))),'import')
  expect(new Set(ids).size).toBe(132);expect(ref.current.products).toHaveLength(147)
})
test('documented opening posts once in the source currency; an undocumented cost stays unresolved after backup',()=>{
  const {store,ref}=fixture()
  const item={name:'Opening',sku:'0001',stock:'10',cost:'0.10',costCurrency:'USDC',document:'Synthetic signed opening'}
  const opening=product([{raw:item,line:2,target:null}])
  stageAction(store,opening,'opening')
  expect(stockValue(ref.current)).toBe(1)
  expect(ref.current.ledger.journal.flatMap(j=>j.lines).map(l=>[l.accountCode,l.amountMinor])).toEqual([['1200','1000000'],['3900','1000000']])
  expect(()=>stageAction(store,opening,'retry')).toThrow('stale');expect(ref.current.moves).toHaveLength(1)
  stageAction(store,product([{raw:{name:'Legacy',sku:'L',stock:'3',cost:'0.10'},line:3,target:null}]),'legacy')
  expect(ref.current.products[0].costCurrency).toBeNull()
  const restored=parseBackup(JSON.stringify(ref.current))
  expect(restored.ok&&Number.isNaN(stockValue(restored.data))).toBe(true)
  expect(ref.current.ledger.journal).toHaveLength(1)
})
test('review binds revision, company, actor and exact intent; stale or fabricated confirmations fail closed',async()=>{
  const {base}=fixture(),scope=currentScope(base.data)
  const action={kind:'customer',name:'Synthetic customer',email:''} as const
  const plan=await review(base,scope,action)
  expect(verifyPlan(base,plan)).toBeUndefined()
  expect(()=>verifyPlan({...base,revision:2},plan)).toThrow('stale')
  expect(()=>verifyPlan(base,{...plan})).toThrow('denied')
  expect(()=>verifyPlan({...base,generation:2},plan)).toThrow('denied')
  await expect(review(base,'other',action)).rejects.toThrow('denied')
  expect(()=>checkAction(base.data,{...action,wallet:'unknown'} as EnterpriseAction)).toThrow('format')
})
test('contact, credit sale and purchase use existing domain records; input text cannot trigger an external payment',()=>{
  const {store,ref}=fixture()
  const [party]=stageAction(store,{kind:'customer',name:'Synthetic customer',email:''},'c')
  const [supplier]=stageAction(store,{kind:'supplier',name:'Synthetic supplier',email:''},'s')
  const [id]=stageAction(store,product([{line:1,target:null,raw:{name:'Item',sku:'P',stock:'10',cost:'0.10',costCurrency:'USDC',document:'Fixture inventory'}}]),'p')
  const transaction={product:id,party,quantity:'1',unitPrice:'0.20',due:'2027-01-03'}
  stageAction(store,{kind:'sale',...transaction},'sale')
  stageAction(store,{kind:'purchase',...transaction,party:supplier},'purchase')
  expect(ref.current.sales).toHaveLength(1);expect(ref.current.products[0].stock).toBe(9);expect(ref.current.purchases).toHaveLength(1)
  expect(ref.current.accounts.map(a=>a.status)).toEqual(['open','open'])
  expect(ref.current.treasuryOps).toHaveLength(0)
})

test('effect preview stages real Store commands on a copy and binds the reviewed journal and counterparty',async()=>{
  const {store,ref}=fixture()
  const [customer]=stageAction(store,{kind:'customer',name:'Local fixture',email:''},'actor')
  const [id]=stageAction(store,product([{line:1,target:null,raw:{name:'Sample',sku:'C',stock:'10',cost:'0.10',costCurrency:'USDC',document:'Opening basis'}}]),'open')
  const action={kind:'sale',product:id,party:customer,quantity:'2',unitPrice:'0.20',due:'2027-01-01'} as const
  const base={data:ref.current,revision:2,generation:1,legacy:null}
  const snapshot=JSON.stringify(base.data)
  const plan=await review(base,currentScope(base.data),action)
  const effects=JSON.parse(plan.effects)
  expect(JSON.stringify(base.data)).toBe(snapshot)
  expect(effects.changes[0]).toMatchObject({from:{stock:10},to:{stock:8}})
  expect(effects.order.party).toBe('Local fixture')
  expect(effects.obligations[0]).toMatchObject({amount:0.4,currency:'USDC'})
  expect(effects.journal).toHaveLength(4)
  stageAction(store,action,plan.id)
  const {impact}=await import('../src/lib/enterprise/impact')
  expect(JSON.stringify(impact(base.data,ref.current,action))).toBe(plan.effects)
})
