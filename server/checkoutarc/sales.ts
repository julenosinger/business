import { total } from '../../checkoutarc/catalog'

export const local = 'http://127.0.0.1:3215'
export function salesGateway(token: string, send: (r:Request)=>Promise<Response> = fetch) {
  return async (req: Request) => {
    const url = new URL(req.url)
    if (url.origin !== local || req.headers.get('origin') !== local || req.method !== 'POST' ||
        req.headers.get('content-type') !== 'application/json' || !/^[a-f0-9]{64}$/.test(token))
      return new Response(null,{status:403})
    const action = url.pathname === '/api/checkoutarc/sales' ? 'session' :
      url.pathname === '/api/checkoutarc/sales/status' ? 'status' : null
    if (!action) return new Response(null,{status:404})
    const input = await req.json().catch(()=>null) as { id:string; cart:Parameters<typeof total>[0] } | null
    const amount = input && total(input.cart)
    if (!input || typeof input.id !== 'string' || !/^[a-f0-9]{32}$/.test(input.id) || !amount)
      return new Response(null,{status:400})
    // One account selected by the local operator. Never forward browser credentials or price fields.
    const sale = 'sandbox4d_' + input.id
    const body = { sale, amount_cents:amount, environment:'arc_testnet', settlement_token:'USDB', currency:'USD' }
    try {
      const res = await send(new Request('http://127.0.0.1:3214/api/checkoutarc/'+action,{
        method:'POST', headers:{ authorization:'Bearer '+token,'content-type':'application/json' },
        body:JSON.stringify(body), redirect:'error', signal:AbortSignal.timeout(13000)
      }))
      if (!res.ok) return new Response(null,{status:res.status === 409 ? 409 : 503})
      const data = await res.json() as Record<string,unknown>
      if (!data || Object.entries(body).some(([k,v])=>data[k] !== v)) return new Response(null,{status:409})
      const {status,checkout_url,history} = data
      return Response.json({status,checkout_url,history},{headers:{'cache-control':'no-store'}})
    } catch { return new Response(null,{status:503}) }
  }
}
