import { expect, test } from 'bun:test'
import { total } from '../checkoutarc/catalog'
import { local, salesGateway } from '../server/checkoutarc/sales'
const id = '1'.repeat(32)
const cart = { mode:'retail' as const, quantities:[1,1,1] }
const token = 'a'.repeat(64)
const request = (input:unknown,origin=local) => new Request(local+'/api/checkoutarc/sales',{
  method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer malicious'},
  body:JSON.stringify(input)
})
test('catalog totals in cents with fixed service pricing',()=>{
  expect(total(cart)).toBe(10000)
  expect(total({...cart,mode:'wholesale'})).toBe(9200)
  for(const quantities of [[1],[0,-1,0],[0,0.5,0],[0,100,0],[0,0,NaN]])
    expect(total({...cart,quantities})).toBeNull()
})
test('local sales gateway rejects foreign origins and malformed carts before forwarding',async()=>{
  let called = false
  const gateway = salesGateway(token,async()=>{called=true;return new Response()})
  expect((await gateway(request({id,cart},'https://example.org'))).status).toBe(403)
  for (const input of [{id},{cart},{id,cart:{...cart,quantities:[0,0,0]}},{id,cart:{...cart,mode:'admin'}}])
    expect((await gateway(request(input))).status).toBe(400)
  expect(called).toBe(false)
})
test('server owns amount, tenant and network and rejects mismatched replies',async()=>{
  let valid = false
  const gateway = salesGateway(token,async req=>{
    expect(req.headers.get('authorization')).toBe('Bearer '+token)
    const body = await req.json() as Record<string,unknown>
    expect(body).toEqual({sale:'sandbox4d_'+id,amount_cents:10000,currency:'USD',settlement_token:'USDB',environment:'arc_testnet'})
    return Response.json({...body,environment:valid?'arc_testnet':'mainnet',status:'paid',history:[],secret:token})
  })
  const input = {id,cart,amount_cents:1,org:'fake',environment:'mainnet'}
  expect((await gateway(request(input))).status).toBe(409)
  valid = true
  expect(await (await gateway(request(input))).json()).toEqual({status:'paid',history:[]})
})
