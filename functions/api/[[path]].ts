import { stagingApi, isStaging } from '../../server/edge/staging'
import { nativeCopilot, type CopilotEnv } from '../../server/edge/copilot'
// Cloudflare Pages owns the public origin. Bun owns sessions and the persistent ledger.
interface ApiContext {
  request: Request
  env: CopilotEnv & { GBOS_BACKEND_ORIGIN?: string; GBOS_A31_PREVIEW_ORIGIN?: string; GBOS_A32_PREVIEW_ORIGIN?: string; GBOS_A33_PREVIEW_ORIGIN?: string; GBOS_A51_PREVIEW_ORIGIN?: string; GBOS_AI2_PREVIEW_ORIGIN?: string; GBOS_AI21_PREVIEW_ORIGIN?: string; GBOS_AI22_PREVIEW_ORIGIN?:string; CF_PAGES_BRANCH?: string; CF_PAGES_COMMIT_SHA?: string }
}

export async function forwardApi({ request, env }: ApiContext, send: typeof fetch = fetch): Promise<Response> {
  const fail = (status: number, error: string) => Response.json({ error, service: 'pages-api', release: env.CF_PAGES_COMMIT_SHA ?? null }, {
    status, headers: { 'cache-control': 'no-store' },
  })
  const incoming = new URL(request.url)
  if (isStaging(incoming,env)) return stagingApi(request,env,send)
  const enterprise=env.CF_PAGES_BRANCH==='main' && incoming.origin==='https://estockmerge.com' && env.AI_ENTERPRISE_ORIGIN===incoming.origin
  if (incoming.pathname==='/api/ai/principal') return fail(404,'not_found')
  if (incoming.pathname.startsWith('/api/copilot/')) return nativeCopilot(request,env,send, async q=>{
    if((!enterprise&&!env.GBOS_AI22_PREVIEW_ORIGIN)||!request.headers.get('cookie')?.split(';').some(c=>c.trim().startsWith('gbos_session=')))return null
    const headers=new Headers({'content-type':'application/json','origin':incoming.origin,'x-gbos-csrf':'1','cookie':request.headers.get('cookie')??''})
    const upstream=await forwardApi({env,request:new Request(new URL('/api/ai/tools/run',incoming),{method:'POST',headers,body:JSON.stringify(q)})},send)
    return upstream.ok ? await upstream.json() : null
  })
  if (incoming.hostname.endsWith('.estockmerge-ai-preview.pages.dev')) return fail(503,'backend_not_configured')
  const origin = request.headers.get('origin')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== incoming.origin) return fail(403, 'origin_mismatch')
  const activationBranch = 'work/erp-2.0.1a.5.1-backend-activation'
  const activationPreview = env.CF_PAGES_BRANCH === activationBranch || env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.0' || env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.1-verified-business-tools' || env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.2-june-cloudflare'
  let upstream: URL
  try {
    const previewBindings: Record<string, string | undefined> = {
      'work/erp-2.0.1a.3.1-persistent-backend': env.GBOS_A31_PREVIEW_ORIGIN,
      'work/erp-2.0.1a.3.2-payroll-treasury-integrity': env.GBOS_A32_PREVIEW_ORIGIN,
      'work/erp-2.0.1a.3.3-grant-readiness': env.GBOS_A33_PREVIEW_ORIGIN,
      'work/erp-2.0.1a.3.3-public-demo': env.GBOS_A33_PREVIEW_ORIGIN,
      'work/ai-intelligence-2.0': env.GBOS_AI2_PREVIEW_ORIGIN,
      'work/ai-intelligence-2.1-verified-business-tools': env.GBOS_AI21_PREVIEW_ORIGIN,
      'work/ai-intelligence-2.2-june-cloudflare': env.GBOS_AI22_PREVIEW_ORIGIN,
      [activationBranch]: env.GBOS_A51_PREVIEW_ORIGIN,
    }
    const branch = env.CF_PAGES_BRANCH ?? ''
    const previewHost = incoming.hostname.endsWith('.global-business-os-746.pages.dev')
    if (previewHost && branch !== 'main' && !Object.hasOwn(previewBindings, branch)) return fail(503, 'backend_not_configured')
    const configured = Object.hasOwn(previewBindings, branch) ? previewBindings[branch] : env.GBOS_BACKEND_ORIGIN
    upstream = new URL(configured ?? '')
    if (activationPreview && env.GBOS_BACKEND_ORIGIN &&
        upstream.origin === new URL(env.GBOS_BACKEND_ORIGIN).origin) return fail(503, 'backend_not_configured')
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
  if (incoming.pathname==='/api/ai/approve-local' && !enterprise) return fail(403,'forbidden')
  if (enterprise && (incoming.pathname.startsWith('/api/auth/') || incoming.pathname==='/api/ai/approve-local')) {
    if (request.method!=='POST' || headers.get('x-gbos-csrf')!=='1') return fail(403,'csrf')
    if(origin!==incoming.origin) return fail(403,'origin_mismatch')
    headers.set('origin',origin)
    headers.set('x-gbos-expected-deployment','production')
  }
  const sessions = request.headers.get('cookie')?.split(';').map(s => s.trim()).filter(s => s.startsWith('gbos_session=')) ?? []
  if (enterprise && sessions.length > 1) return fail(401,'invalid_session')
  const session = sessions[0]
  if (session) headers.set('cookie', session)
  try {
    const signal = AbortSignal.timeout(25000)
    if (activationPreview) {
      // Verify the realm without cookies, bearer credentials, query parameters or request body.
      const probe = await send(new URL('/api/health', upstream), {redirect:'manual', cache:'no-store', signal})
      if (!probe.ok || !probe.headers.get('content-type')?.includes('application/json'))
        return fail(503, 'preview_backend_unverified')
      const health = await probe.json() as { service?: string; deployment?: string; database?: string }
      if (health.service !== 'gbos-bun' || health.deployment !== 'preview' || health.database !== 'file')
        return fail(503, 'preview_backend_unverified')
      headers.set('x-gbos-expected-deployment', 'preview')
    }
    const res = await send(upstream, { method: request.method, headers, body: request.body, redirect: 'manual', signal })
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
