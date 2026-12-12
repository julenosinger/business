import { test, expect } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createHash, createHmac } from 'node:crypto'
import { createBridge } from '../server/checkoutarc/bridge'

const token = 'a'.repeat(64)
const other = 'b'.repeat(64)
const opts = { mode:'arc_testnet', origin:'https://checkout.example', key:'c'.repeat(64),
  signing:'d'.repeat(64), tenants:JSON.stringify({ one:token, two:other }) }
const sale = { sale:'ABC', amount_cents:5000, currency:'USD', settlement_token:'USDB', environment:'arc_testnet' }
function request(body = sale, key = token, path = 'session') {
  return new Request('https://erp.example/api/checkoutarc/'+path, { method:'POST',
    headers:{ authorization:'Bearer '+key }, body:JSON.stringify(body) })
}
function hook(data: object, ts = Math.floor(Date.now()/1000), key = opts.signing) {
  const body = JSON.stringify(data)
  const sig = createHmac('sha256',key).update(ts+'.'+body).digest('hex')
  return new Request('https://erp.example/api/checkoutarc/webhook',{ method:'POST',body,
    headers:{'x-checkout-signature': 't='+ts+',v1='+sig} })
}
function fixture() {
  const db = new Database()
  let payload: Record<string,unknown> = {}
  const app = createBridge(db,opts,async req => {
    const { nonce, ...b } = await req.json() as Record<string,string>
    const digest = (s:string) => createHash('sha256').update(s+nonce).digest('hex')
    payload = { ...b, status:'open', reference:'arc4c_'+digest('reference'), session_id:'cs_'+digest('session').slice(0,32) }
    return Response.json(payload)
  })
  return { app, payload:()=>payload, db }
}
test('disabled, malformed config, unknown merchant and wrong currency fail closed',async()=>{
  const {app,db} = fixture()
  for (const mode of [undefined,'mainnet']) expect((await createBridge(db,{...opts,mode})(request())).status).toBe(503)
  expect((await createBridge(db,{...opts,key:token})(request())).status).toBe(503)
  expect((await app(request(sale,'bad'))).status).toBe(401)
  expect((await app(request({...sale,currency:'BRL'}))).status).toBe(400)
})
test('concurrent retries and conflicting amounts are scoped by tenant',async()=>{
  const {app} = fixture()
  const link = async (k:string) => (await (await app(request(sale,k))).json() as {checkout_url:string}).checkout_url
  const [a,b] = await Promise.all([link(token),link(token)])
  expect(a).toStartWith(opts.origin+'/checkout?session=cs_')
  expect(a).toBe(b)
  expect((await app(request({...sale,amount_cents:6000}))).status).toBe(409)
  expect((await app(request(sale,other,'status'))).status).toBe(404)
  expect(await link(other)).not.toBe(a)
})
test('signed events reject substitutions, deduplicate and preserve refunds through stale sync',async()=>{
  const {app,payload} = fixture()
  await app(request())
  const paid = {...payload(),status:'paid'}
  expect((await app(hook(paid,1000000000))).status).toBe(401)
  expect((await app(hook(paid,undefined,token))).status).toBe(401)
  for(const change of [{amount_cents:1},{environment:'mainnet'},{session_id:'unknown'},{reference:'x'},
    {currency:'EUR'},{settlement_token:'USDC'},{status:'string'}])
    expect((await app(hook({...paid,...change}))).status).toBe(409)
  for(const status of ['paid','paid','refunded','paid'])
    expect((await app(hook({...paid,status}))).status).toBe(200)
  const result = await (await app(request())).json() as {history:{state:string}[],checkout_url:string|null}
  expect(result.history.map(x=>x.state)).toEqual(['pending','open','paid','refunded'])
  expect(result.checkout_url).toBeNull()
})
