// Shared with the Pages gateway. Never infer the target environment from request headers.
export function isCheckoutPreview(branch?: string) {
  return /^feature\/checkoutarc(?:[-/]|$)/i.test(branch?.trim() ?? '')
}

export function isolatedApi(request: Request): Response {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  if (request.method === 'GET' && new URL(request.url).pathname === '/api/checkoutarc/health') {
    return Response.json({
      environment: 'sandbox', network: 'arc_testnet', chainId: 5042002, token: 'USDB',
      paymentsEnabled: false, liveLedger: false,
    }, { headers })
  }
  return Response.json({ error: 'checkoutarc_preview_isolated' }, { status: 503, headers })
}

// This Worker deliberately has no upstream, ledger, wallet or customer bindings.
export default {
  async fetch(request: Request, env: { ASSETS: { fetch(request: Request): Promise<Response> } }) {
    const url = new URL(request.url)
    if (/^\/api(?:\/|$)/i.test(url.pathname) || !['GET', 'HEAD'].includes(request.method)) {
      return isolatedApi(request)
    }
    // Strip cookies, query strings, tokens and authorization before reading static files.
    url.search = ''
    const asset = await env.ASSETS.fetch(new Request(url, { method: request.method }))
    const response = new Response(asset.body, asset)
    response.headers.set('cache-control', 'no-store')
    response.headers.set('content-security-policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    return response
  },
}
