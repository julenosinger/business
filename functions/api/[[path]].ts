import { isCheckoutPreview, isolatedApi } from '../../checkoutarc/isolation'
// Cloudflare Pages owns the public origin. Bun owns sessions and the persistent ledger.
interface ApiContext {
  request: Request
  env: { GBOS_BACKEND_ORIGIN?: string; GBOS_A31_PREVIEW_ORIGIN?: string; GBOS_A32_PREVIEW_ORIGIN?: string; GBOS_A33_PREVIEW_ORIGIN?: string; CF_PAGES_BRANCH?: string; CF_PAGES_COMMIT_SHA?: string }
}

export async function forwardApi({ request, env }: ApiContext, send: typeof fetch = fetch): Promise<Response> {
  const fail = (status: number, error: string) => Response.json({ error, service: 'pages-api', release: env.CF_PAGES_COMMIT_SHA ?? null }, {
    status, headers: { 'cache-control': 'no-store' },
  })
  const incoming = new URL(request.url)
  if (isCheckoutPreview(env.CF_PAGES_BRANCH)) return isolatedApi(request)
  const origin = request.headers.get('origin')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== incoming.origin) return fail(403, 'origin_mismatch')
  let upstream: URL
  try {
    const isolated = env.CF_PAGES_BRANCH === 'work/erp-2.0.1a.3.1-persistent-backend'
    const payrollPreview = env.CF_PAGES_BRANCH === 'work/erp-2.0.1a.3.2-payroll-treasury-integrity'
    const grantPreview = env.CF_PAGES_BRANCH === 'work/erp-2.0.1a.3.3-grant-readiness' ||
      env.CF_PAGES_BRANCH === 'work/erp-2.0.1a.3.3-public-demo'
    upstream = new URL((grantPreview ? env.GBOS_A33_PREVIEW_ORIGIN : payrollPreview ? env.GBOS_A32_PREVIEW_ORIGIN : isolated ? env.GBOS_A31_PREVIEW_ORIGIN : env.GBOS_BACKEND_ORIGIN) ?? '')
    if (upstream.protocol !== 'https:' || upstream.origin === incoming.origin || upstream.username || upstream.password ||
        upstream.search || upstream.hash || upstream.pathname !== '/') return fail(503, 'backend_not_configured')
  } catch { return fail(503, 'backend_not_configured') }
  upstream.pathname = incoming.pathname
  upstream.search = incoming.search
  const headers = new Headers()
  for (const name of ['accept', 'content-type', 'authorization', 'x-gbos-csrf']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const session = request.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith('gbos_session='))
  if (session) headers.set('cookie', session)
  try {
    const res = await send(upstream, { method: request.method, headers, body: request.body, redirect: 'manual', signal: AbortSignal.timeout(25000) })
    if (res.status >= 300 && res.status < 400) return fail(502, "unexpected_backend_redirect")
    const empty = request.method === 'HEAD' || res.status === 204
    if (!empty && !res.headers.get('content-type')?.toLowerCase().includes('application/json')) return fail(502, 'invalid_backend_response')
    const output = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    if (env.CF_PAGES_COMMIT_SHA) output.set('x-gbos-pages-release', env.CF_PAGES_COMMIT_SHA)
    for (const name of ['allow', 'retry-after']) {
      const value = res.headers.get(name)
      if (value) output.set(name, value)
    }
    const cookie = res.headers.get('set-cookie')
    if (cookie) output.set('set-cookie', cookie)
    if (empty) return new Response(null, { status: res.status, headers: output })
    const body = await res.text()
    JSON.parse(body)
    return new Response(body, { status: res.status, headers: output })
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') return fail(504, 'backend_timeout')
    return fail(502, 'backend_unavailable')
  }
}

export const onRequest = (context: ApiContext) => forwardApi(context)
