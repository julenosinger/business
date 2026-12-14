import { local, salesGateway } from './sales'
const { ARC_BRIDGE_MODE, ARC_SALES_TOKEN, ARC_BRIDGE_ORIGIN } = process.env
if (ARC_BRIDGE_MODE !== 'arc_testnet' || !ARC_SALES_TOKEN || !/^[a-f0-9]{64}$/.test(ARC_SALES_TOKEN) ||
    !ARC_BRIDGE_ORIGIN || !/^https:\/\/[a-z0-9.-]+$/.test(ARC_BRIDGE_ORIGIN)) throw new Error('Sandbox disabled')
const gateway = salesGateway(ARC_SALES_TOKEN)
const build = await Bun.build({entrypoints:['checkoutarc/sales.ts'],target:'browser'})
if (!build.success) throw new Error('Sales build failed')
const assets = new Map<string,Blob>([['/',Bun.file('checkoutarc/preview.html')],
  ['/checkoutarc/sales.ts',build.outputs[0]],['/estockmerge.svg',Bun.file('public/estockmerge.svg')]])
Bun.serve({hostname:'127.0.0.1',port:3215,maxRequestBodySize:2048,
  fetch(req) {
    const url = new URL(req.url)
    if (url.origin !== local || req.headers.get('host') !== '127.0.0.1:3215') return new Response(null,{status:403})
    if (req.method === 'POST') return gateway(req)
    const headers = { 'cache-control':'no-store', 'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'" }
    if (url.pathname === '/api/checkoutarc/health')
      return Response.json({environment:'sandbox',network:'arc_testnet',chainId:5042002,token:'USDB',
        liveLedger:false,salesOrigin:ARC_BRIDGE_ORIGIN},{headers})
    const file = assets.get(url.pathname)
    return file ? new Response(file,{headers}) : new Response(null,{status:404})
  }, error:()=>new Response(null,{status:500}) })
