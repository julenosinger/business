import { Database } from 'bun:sqlite'
import { createBridge } from './bridge'
const env = process.env
if (env.ARC_BRIDGE_MODE !== 'arc_testnet') throw new Error('CheckoutArc sandbox disabled')
const handler = createBridge(new Database('checkoutarc-4c.sqlite'), {
  mode:env.ARC_BRIDGE_MODE, key:env.ARC_BRIDGE_KEY, signing:env.ARC_BRIDGE_SIGNING,
  origin:env.ARC_BRIDGE_ORIGIN, tenants:env.ARC_BRIDGE_TENANTS
})
Bun.serve({ hostname:'127.0.0.1', port:3214, maxRequestBodySize:4096, fetch:handler,
  error: () => new Response(null,{status:500}) })
