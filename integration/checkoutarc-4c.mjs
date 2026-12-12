import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { createBridge } from '../server/checkoutarc/bridge.ts'

const key = 'a'.repeat(64), signing = 'b'.repeat(64), token = 'c'.repeat(64)
const callback = 'https://erp.example/api/checkoutarc/webhook'
Object.assign(process.env, { NODE_ENV:'test', DATABASE_URL:'', PAYMENT_PROVIDER:'blindpay', SETTLEMENT_TOKEN:'USDB',
  ARC_BRIDGE_KEY:key, ARC_BRIDGE_SIGNING:signing, ARC_BRIDGE_CALLBACK:callback, ARC_BRIDGE_MODE:'arc_testnet',
  MERCHANT_WEBHOOK_URL:'', BLINDPAY_API_KEY:'fixture', BLINDPAY_INSTANCE_ID:'fixture', ARC_BRIDGE_TEST_INSTANCE:'fixture' })
const root = process.env.CHECKOUTARC_DIR || import.meta.dir+'/../../CheckoutArc'
const {handleRequest} = await import(root+'/server/app.ts')
const {getStore} = await import(root+'/server/lib/store/index.ts')
const {notifyMerchant} = await import(root+'/server/lib/notify.ts')
assert.equal(getStore().kind,'memory')
let lost = true
const db = new Database()
const app = createBridge(db,{ mode:'arc_testnet',origin:'https://checkout.example',key,signing,
  tenants:JSON.stringify({shop:token}) },async req=>{
  const res = await handleRequest(req)
  assert.equal(res.status,200)
  if(lost){ lost=false; throw new Error('lost reply') }
  return res
})
globalThis.fetch = async (url,init)=>{
  assert.equal(url,callback)
  return app(new Request(url,init))
}
const call = (path='session') => app(new Request('https://erp.example/api/checkoutarc/'+path,{
  method:'POST', headers:{ authorization:'Bearer '+token },
  body:JSON.stringify({sale:'sale1',amount_cents:5000,currency:'USD',settlement_token:'USDB',environment:'arc_testnet'})
}))
assert.equal((await call()).status,503)
const link = await (await call()).json()
assert.equal(link.status,'open')
const id = new URL(link.checkout_url).searchParams.get('session')
assert.equal((await getStore().list({limit:10})).length,1)
process.env.ARC_BRIDGE_MODE = 'disabled'
assert.equal((await handleRequest(new Request('https://checkout.example/api/orders/'+id))).status,503)
process.env.ARC_BRIDGE_MODE = 'arc_testnet'
for(const status of ['paid','refunded']){
  await getStore().update(id,o=>{o.status=status})
  await notifyMerchant(id)
  assert.equal((await (await call('status')).json()).status,status)
}
assert.equal((await (await call()).json()).status,'refunded')
assert.equal((await getStore().list({limit:10})).length,1)
console.log('PASS 4C: lost response, single session, signed payment and refund')
