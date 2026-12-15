import { stagingBackend, stagingOrganization, stagingOrigin } from '../../src/lib/staging-realm'
import { verifiedPrincipal } from './enterprise'
import type { CopilotEnv } from './copilot'
import { EdgeError, readLimited, sha } from './june'

export function isStaging(url: URL, env: CopilotEnv) {
  return (
    url.hostname === 'estockmerge-erp-staging.pages.dev' ||
    url.hostname.endsWith('.estockmerge-erp-staging.pages.dev') ||
    !!env.GBOS_STAGING_KEY ||
    !!env.GBOS_STAGING_BACKEND_ORIGIN
  )
}

// No generic proxy in this realm. No checkout submissions, signing, provider
// dispatch, real identity enrollment, public data export or production fallback.
const reads = ['/api/health', '/api/chat/status', '/api/operations/status', '/api/ledger', '/api/copilot/status']
const posts = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/renew',
  '/api/ai/tools/run',
  '/api/ai/approve-local',
  '/api/copilot/chat',
]
export async function stagingApi(req: Request, env: CopilotEnv, send: typeof fetch): Promise<Response> {
  const url = new URL(req.url),
    path = url.pathname
  const security = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers: security })
  const db = env.AI_ENTERPRISE_DB,
    key = env.GBOS_STAGING_KEY,
    release = env.CF_PAGES_COMMIT_SHA
  if (url.origin !== stagingOrigin || env.CF_PAGES_BRANCH !== 'rc') return fail(404, 'route_unavailable')
  if (
    !key ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(key) ||
    !release ||
    !/^[a-f0-9]{40}$/.test(release) ||
    env.AI_ENTERPRISE_ORIGIN !== stagingOrigin ||
    !db ||
    env.GBOS_STAGING_BACKEND_ORIGIN !== stagingBackend ||
    env.GBOS_BACKEND_ORIGIN ||
    env.AI_DB ||
    env.AI_PILOT_ACCESS ||
    env.AI_PILOT_SPEND ||
    env.AI_PREVIEW_ORIGIN ||
    env.JUNE_API_KEY ||
    env.GBOS_AI_PROVIDER ||
    env.AI_CATALOGUE_FREE
  )
    return fail(503, 'staging_configuration_invalid')
  if (!reads.includes(path) && !posts.includes(path)) return fail(404, 'not_found')
  if (req.method !== (reads.includes(path) ? 'GET' : 'POST')) return fail(405, 'method_not_allowed')
  const origin = req.headers.get('origin')
  if (
    (origin && origin !== stagingOrigin) ||
    (req.method === 'POST' && (origin !== stagingOrigin || req.headers.get('x-gbos-csrf') !== '1'))
  )
    return fail(403, 'forbidden_origin')
  if (req.method === 'POST' && req.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return fail(415, 'json_required')
  const cookies =
    req.headers
      .get('cookie')
      ?.split(';')
      .map((s) => s.trim())
      .filter((s) => s.startsWith('gbos_session=')) ?? []
  if (cookies.length > 1 || (cookies.length && !/^gbos_session=[A-Za-z0-9_-]{43}$/.test(cookies[0])))
    return fail(401, 'unauthorized')
  const bridge = { 'x-gbos-expected-deployment': 'staging', 'x-gbos-release': release, 'x-gbos-staging-key': key }
  const headers = { ...security, 'x-gbos-pages-release': release, 'content-type': 'application/json' }
  try {
    const identity = await db
      .prepare(
        `SELECT id FROM staging_realm WHERE id=1 AND org=? AND origin=? AND ceiling=0
      AND NOT EXISTS(SELECT 1 FROM ai_enterprise_realm) AND NOT EXISTS(SELECT 1 FROM ai_members)
      AND NOT EXISTS(SELECT 1 FROM ai_policy) AND NOT EXISTS(SELECT 1 FROM ai_runs)`,
      )
      .bind(stagingOrganization, stagingOrigin)
      .first()
    if (!identity) return fail(503, 'staging_realm_mismatch')
    const signal = AbortSignal.timeout(10000)
    const probe = await send(stagingBackend + '/api/health', { cache: 'no-store', redirect: 'manual', signal })
    if (probe.status !== 200 || !probe.headers.get('content-type')?.startsWith('application/json'))
      return fail(503, 'staging_backend_unverified')
    const health = (await probe.json()) as {
      release?: string
      service?: string
      deployment?: string
      database?: string
    }
    if (
      health.service !== 'gbos-bun' ||
      health.release !== release ||
      health.deployment !== 'staging' ||
      health.database !== 'file'
    )
      return fail(503, 'staging_backend_unverified')
    if (path === '/api/health') return Response.json(health, { headers })
    if (path.startsWith('/api/copilot/')) {
      const status = (state: string, details: object = {}) =>
        Response.json({ runtime: 'june-edge', enterprise: true, authenticated: false, state, ...details }, { headers })
      try {
        const p = await verifiedPrincipal(req, send, stagingBackend, stagingOrigin, 'staging', bridge)
        if (p.org !== stagingOrganization) return fail(403, 'forbidden')
        if (path === '/api/copilot/chat') return fail(403, 'policy_required')
        return status('policy_required', {
          authenticated: true,
          org: p.org,
          workspace: p.tenant,
          capabilities: JSON.parse(p.capabilities),
          sessionView: p.digest.slice(0, 20),
          historyKey: p.history,
          interactive: true,
          renewSession: p.expires - Date.now() < 300000,
        })
      } catch (err) {
        if (err instanceof EdgeError && path === '/api/copilot/status' && [401, 403].includes(err.status))
          return status(err.status === 401 ? 'authentication_required' : 'access_denied')
        throw err
      }
    }
    if (path === '/api/auth/login') {
      const bucket = await sha('staging:' + (req.headers.get('cf-connecting-ip') || 'unknown'))
      const minute = Math.floor(Date.now() / 60000)
      const result = await db
        .prepare(
          `INSERT INTO staging_login_limits VALUES(?,?,1)
        ON CONFLICT(bucket) DO UPDATE SET minute=excluded.minute,hits=CASE WHEN minute<excluded.minute THEN 1 ELSE hits+1 END
        WHERE minute<excluded.minute OR hits<8`,
        )
        .bind(bucket, minute)
        .run()
      if (result.meta.changes !== 1) return fail(429, 'rate_limited')
      await db
        .prepare('DELETE FROM staging_login_limits WHERE minute<?')
        .bind(minute - 10)
        .run()
    }
    const h = new Headers({ ...bridge, origin: stagingOrigin })
    if (cookies.length) h.set('cookie', cookies[0])
    if (req.method === 'POST') {
      h.set('content-type', 'application/json')
      h.set('x-gbos-csrf', '1')
    }
    // Bearer for administrative ledger access is never forwarded from a browser.
    const body =
      req.method !== 'POST'
        ? undefined
        : path === '/api/auth/logout' && !req.body
          ? '{}'
          : await readLimited(req.body, 8192)
    const response = await send(stagingBackend + path + (path === '/api/chat/status' ? '?workspace=2' : ''), {
      method: req.method,
      headers: h,
      body,
      redirect: 'manual',
      cache: 'no-store',
      signal,
    })
    if (
      (response.status >= 300 && response.status < 400) ||
      !response.headers.get('content-type')?.startsWith('application/json')
    )
      return fail(502, 'invalid_backend_response')
    const out = new Headers(headers)
    const session = response.headers.get('set-cookie')
    if (session && path.startsWith('/api/auth/')) {
      if (!/^gbos_session=(?:[A-Za-z0-9_-]{43})?; Path=\/; HttpOnly; Max-Age=\d+; SameSite=Lax; Secure$/.test(session))
        return fail(502, 'invalid_session_cookie')
      out.set('set-cookie', session)
    }
    return Response.json(await response.json(), { status: response.status, headers: out })
  } catch (err) {
    if (err instanceof EdgeError) return fail(err.status, err.code)
    return fail(err instanceof Error && err.name === 'TimeoutError' ? 504 : 503, 'staging_dependency_unavailable')
  }
}
