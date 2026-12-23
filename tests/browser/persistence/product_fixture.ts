import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { FreightInput } from '../../../src/lib/trade-freight'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { productDetails } = await import('../../../src/lib/product-details')
const { emptyData, storeCommands } = await import('../../../src/lib/store')
const { setNetwork } = await import('../../../src/lib/network')
const { today } = await import('../../../src/lib/format')

export function fixture(currency: 'BRL' | 'USDC' = 'USDC') {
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


// Produce a disposable browser seed using the same commands as the application.
if (import.meta.main) {
  const { api,data,po,sale,freight }=fixture()
  const ensure=(ok:boolean)=>{if(!ok) throw Error('synthetic operation failed')}
  ensure(api().recordSale(sale).ok)
  ensure(api().recordPurchase(po))
  ensure(api().recordPurchase({...po, intentId:'po-b', awaitReceipt:true,freight}))
  const s=data().shipments[0]
  ensure(api().receiveShipmentGoods(s.id,{operationId:'synthetic-gr',previousReceiptId:null,notes:'full receipt',
    lines:[{itemId:s.items[0].id,receivedQty:10,damagedQty:0}]}).ok)
  api().addProduct({name:'Legacy',sku:'LEG-1',category:'Parts',unit:'ea',stock:100,cost:20,price:35,minStock:5},false,undefined,null)
  await Bun.write(process.argv[2],JSON.stringify(data()))
}
