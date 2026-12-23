import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { StockMove, WorkOrder } from '../src/lib/types'
import type { FreightInput } from '../src/lib/trade-freight'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { productDetails, reconcileMoves, listMargin } = await import('../src/lib/product-details')
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { today } = await import('../src/lib/format')
const { parseBackup } = await import('../src/lib/backup')

function fixture(currency: 'BRL' | 'USDC' = 'USDC') {
  setNetwork('mainnet')
  const ref = { current: emptyData() }
  const data = () => ref.current
  const api = () => storeCommands(data(),ref,n=>{ref.current=n},async()=>undefined,()=>{})
  api().updateSettings({ currency })
  const id = api().addProduct({name:'Bearing',sku:'B-1',category:'Parts',unit:'ea',stock:100,cost:70,price:90,minStock:5})
  const contact = (kind: 'supplier' | 'customer')=>{
    const r = api().addContact({ name:'Synthetic '+kind, kind, wallet:'', email:'', doc:'', phone:'' })
    if (!r.ok) throw Error('fixture')
    return r.id
  }
  const supplierId=contact('supplier')
  const customerId=contact('customer')
  const po={items:[{productId:id,qty:10,cost:70}],paidNow:false,dueDate:today(),supplierId,intentId:'po-a'}
  const sale={items:[{productId:id,qty:2,price:90}],method:'prazo' as const,dueDate:today(),customerId,intentId:'qa-sale'}
  const freight:FreightInput={id:'carrier-a',currency,amount:'50',payer:'merchant',provider:'other',
    providerName:'Carrier',payment:'later',treatment:'inventory',due:today()}
  const inspect = (d=data()) => productDetails(d,d.products[0])
  return {api,data,inspect,id,po,sale,freight}
}

for (const currency of ['USDC','BRL'] as const) test('Inventory drill-down preserves sale snapshots after a new receipt in '+currency,()=>{
  const {api,data,inspect,po,sale,freight}=fixture(currency)
  expect(api().recordSale(sale).ok).toBe(true)
  expect(api().recordPurchase(po)).toBe(true)
  expect(api().recordPurchase({...po, intentId:'po-b', awaitReceipt:true,freight})).toBe(true)
  const ship=data().shipments[0]
  expect(api().receiveShipmentGoods(ship.id,{operationId:'synthetic-gr',previousReceiptId:null,notes:'ok',
    lines:[{itemId:ship.items[0].id,receivedQty:10,damagedQty:0}]})).toMatchObject({ok:true})
  const before=JSON.stringify(data())
  const r=inspect()
  const scale=currency==='USDC'?1000000n:100n
  expect(r.summary).toMatchObject({incoming:120,outgoing:2,reconciled:true})
  expect(r.rows.map(row=>row.balance)).toEqual([118,108,98,100])
  expect(r.rows[0].lot).toMatchObject({goods:700n*scale,capitalized:50n*scale,total:750n*scale,unit:75})
  expect(r.rows[0].average).toBeCloseTo(70.42372881355932,10)
  expect(r.value).toBe(8310n*scale)
  expect(r.rows[0].receipt?.id).toBe(data().receipts[0].id)
  expect(r.rows[0].purchase?.id).toBe(data().purchases[0].id)
  expect(r.shipments.some(s=>s.id===ship.id)).toBe(true)
  expect(r.transactions[0].lines[0]).toMatchObject({revenue:180n*scale,cogs:140n*scale,gross:40n*scale})
  expect(r.rows[2].sale?.id).toBe(data().sales[0].id)
  expect(r.journal.length).toBeGreaterThan(0)
  expect(r.events.some(e=>e.type==='sale.recorded')).toBe(true)
  expect(r.journal.every(j=>r.events.some(e=>e.id===j.eventId))).toBe(true)
  expect(JSON.stringify(data())).toBe(before)
  const copy=parseBackup(JSON.stringify({app:'global-business-os',version:1,data:data()}))
  if (!copy.ok) throw Error(copy.error)
  const restored=hydrateStore(JSON.stringify(copy.data))
  const again=inspect(restored)
  expect(again.summary).toEqual(r.summary)
  expect(again.rows.map(row=>row.lot)).toEqual(r.rows.map(row=>row.lot))
  expect(again.transactions[0].lines).toEqual(r.transactions[0].lines)
  expect(JSON.stringify(data())).toBe(before)
})

test('Only accepted quantities release freight. Expensed freight never increases the lot cost',()=>{
  for(const treatment of ['inventory','expense'] as const){
    const {api,data,inspect,po,freight}=fixture()
    expect(api().recordPurchase({...po,awaitReceipt:true,freight:{...freight,treatment,payment:'paid'}})).toBe(true)
    const s=data().shipments[0]
    expect(inspect().rows.filter(r=>r.lot)).toHaveLength(0)
    for(const q of [4,6]){
      expect(api().receiveShipmentGoods(s.id,{operationId:'recv-'+q,previousReceiptId:data().receipts[0]?.id??null,
        notes:'partial delivery',lines:[{itemId:s.items[0].id,receivedQty:q,damagedQty:0}]})).toMatchObject({ok:true})
      const lot=inspect().rows[0].lot
      expect(lot?.capitalized).toBe(treatment==='inventory'?BigInt(q)*5000000n:0n)
      expect(lot?.unit).toBe(treatment==='inventory'?75:70)
    }
    const altered=structuredClone(data())
    altered.moves[0].costAddedMinor='1'
    expect(inspect(altered).rows[0].lot).toBeNull()
    altered.receipts=[]
    expect(inspect(altered).rows[0].purchase).toBeUndefined()
  }
})

test('Legacy issue links are exact, ambiguous and foreign documents are excluded',()=>{
  const {api,data,inspect,sale,id}=fixture()
  expect(api().recordSale(sale).ok).toBe(true)
  const d=structuredClone(data())
  const s=d.sales[0]
  const workOrder={id:'WO-QA',saleId:s.id,items:[{productId:id,qty:2,name:'Bearing',price:90}],environment:s.environment} as WorkOrder
  d.workOrders=[workOrder]
  expect(inspect(d).rows[0].order?.id).toBe('WO-QA')
  d.moves[0].note='extra '+d.moves[0].note
  expect(inspect(d).rows[0].sale).toBeUndefined()
  d.moves[0].saleId=s.id
  expect(inspect(d).rows[0].sale?.id).toBe(s.id)
  d.moves.push({...d.moves[0],environment:'unassigned'})
  expect(inspect(d).summary.outgoing).toBe(2)
  d.sales.push({...s})
  expect(inspect(d).transactions).toHaveLength(0)
  expect(inspect(d).rows[0].sale).toBeUndefined()
})

test('Missing evidence, bundled service prices and reversals never produce a made-up profit',()=>{
  const {api,data,inspect,sale}=fixture()
  expect(api().recordSale(sale).ok).toBe(true)
  const d=structuredClone(data())
  d.products[0].cost=500
  expect(inspect(d).transactions[0].lines[0].cogs).toBe(140000000n)
  d.products[0].costCurrency=null
  expect(listMargin(d,d.products[0])).toBeNull()
  expect(inspect(d).value).toBeNull()
  const s=d.sales[0]
  s.items[0].use={mode:'included',forService:'service',id:'part',unit:'ea'}
  expect(inspect(d).transactions[0].lines[0].gross).toBeNull()
  delete s.items[0].use
  s.canceledAt=today()
  expect(inspect(d).transactions[0].lines[0].gross).toBeNull()
  delete s.canceledAt
  s.cogsStatus='pending_review'
  expect(inspect(d).transactions[0].lines[0].cogs).toBeNull()
  delete s.currency
  expect(inspect(d).transactions[0].lines[0].revenue).toBeNull()
})

test('Movements reconcile independently of filters, with absolute adjustments and unknown openings',()=>{
  const move=(id:string,kind:StockMove['kind'],qty:number):StockMove=>({id,kind,qty,productId:'p',environment:'mainnet',note:'',date:'2026-01-02'})
  const first={...move('initial','in',100),openingOrigin:'unclassified' as const}
  const rows=[move('out','out',3),move('delivery','in',3),move('legacy','in',100),first]
  expect(reconcileMoves(rows,200)).toMatchObject({incoming:203,outgoing:3,reconciled:true})
  expect(reconcileMoves(rows,201).rows.every(r=>r.balance===null)).toBe(true)
  expect(reconcileMoves([...rows,first],300).reconciled).toBe(false)
  expect(reconcileMoves([move('a','out',0.1),move('b','adjust',0.3),first],0.2).rows.map(r=>r.balance)).toEqual([null,0.3,0.2])
  expect(reconcileMoves([],0).reconciled).toBe(false)
})
