// Production uses only the existing Bun cookie. No Preview member, session or
// spending window participates, even if a Preview cookie is present.
import { capabilityKeys, record, validId } from '../../src/lib/ai-contract'
import type { AiDatabase } from './copilot'
import { EdgeError, readLimited, sha } from './june'

export const officialOrigin = 'https://estockmerge.com'
export const actionKeys = ['customer', 'supplier', 'purchase', 'sale', 'map_sheet'] as const
export interface EnterpriseEnv {
  AI_ENTERPRISE_ORIGIN?: string
  AI_ENTERPRISE_DB?: AiDatabase
  GBOS_BACKEND_ORIGIN?: string
}
export interface Principal {
  tenant: string
  org: string
  user_id: string
  capabilities: string
  actions: string[]
  digest: string
  expires: number
  admin: number
  history: string
}
export interface Enterprise {
  db: AiDatabase
  principal: Principal
  verify: () => Promise<Principal>
  ceiling: number
  userDaily: number
  until: number
}

export async function enterpriseAccess(req: Request, env: EnterpriseEnv, send: typeof fetch): Promise<Enterprise> {
  const db = env.AI_ENTERPRISE_DB
  let upstream: URL
  try {
    upstream = new URL(env.GBOS_BACKEND_ORIGIN ?? '')
  } catch {
    throw new EdgeError(503, 'backend_not_configured')
  }
  if (
    !db ||
    upstream.protocol !== 'https:' ||
    upstream.origin === officialOrigin ||
    upstream.username ||
    upstream.password ||
    upstream.href !== upstream.origin + '/'
  )
    throw new EdgeError(503, 'runtime_not_configured')
  const verify = () => verifiedPrincipal(req, send, upstream.origin, officialOrigin, 'production')
  const principal = await verify()
  const limits = await db
    .prepare(
      `SELECT ceiling,user_daily,until_ms FROM ai_enterprise_realm
    WHERE tenant=? AND origin=? AND NOT EXISTS(SELECT 1 FROM ai_members)`,
    )
    .bind(principal.tenant, officialOrigin)
    .first<{ ceiling: number; user_daily: number; until_ms: number }>()
  if (
    !limits ||
    ![limits.ceiling, limits.user_daily, limits.until_ms].every((n) => Number.isSafeInteger(n) && n > 0) ||
    limits.until_ms <= Date.now() ||
    limits.user_daily > limits.ceiling
  )
    throw new EdgeError(403, 'policy_required')
  return { db, principal, verify, ceiling: limits.ceiling, userDaily: limits.user_daily, until: limits.until_ms }
}

// One SQLite statement reserves all budgets. Recheck the configuration at
// admission, including unallocated and uncertain prior runs. No reset on login.
export const enterpriseGuard = `EXISTS(SELECT 1 FROM ai_enterprise_realm
  WHERE tenant=?1 AND origin='https://estockmerge.com' AND until_ms>?9 AND ceiling=?14
    AND NOT EXISTS(SELECT 1 FROM ai_members)
    AND user_daily>=?10+COALESCE((SELECT SUM(reserved) FROM ai_runs WHERE tenant=?1 AND user_id=?2 AND created>=?12),0))`

// A session identifies the user independently of any provider allowance.
export async function verifiedPrincipal(
  req: Request,
  send: typeof fetch,
  backend: string,
  origin: string,
  realm: 'staging' | 'production',
  bridge?: Record<string, string>,
): Promise<Principal> {
  const cookies = req.headers
    .get('cookie')
    ?.split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('gbos_session='))
  if (cookies?.length !== 1 || !/^gbos_session=[A-Za-z0-9_-]{43}$/.test(cookies[0]!))
    throw new EdgeError(401, 'unauthorized')
  const cookie = cookies[0]!

  const res = await send(backend + '/api/ai/principal', {
    method: 'POST',
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
    headers: {
      cookie,
      ...bridge,
      origin,
      'x-gbos-csrf': '1',
      'x-gbos-expected-deployment': realm,
      'content-type': 'application/json',
    },
    body: '{}',
  })
  if (res.status === 401 || res.status === 403)
    throw new EdgeError(res.status, res.status === 401 ? 'unauthorized' : 'forbidden')
  if (res.status !== 200 || !res.headers.get('content-type')?.startsWith('application/json'))
    throw new EdgeError(503, 'identity_unavailable')
  const p: unknown = JSON.parse(await readLimited(res.body, 4096))
  if (
    !record(p) ||
    p.deployment !== realm ||
    !validId(p.org) ||
    p.org === 'local' ||
    p.workspace !== p.org ||
    !validId(p.user) ||
    !Array.isArray(p.capabilities) ||
    !p.capabilities.every((c) => capabilityKeys.includes(c)) ||
    !Array.isArray(p.actions) ||
    !p.actions.every((k) => actionKeys.includes(k)) ||
    typeof p.expires !== 'number' ||
    !Number.isSafeInteger(p.expires) ||
    p.expires <= Date.now()
  )
    throw new EdgeError(403, 'forbidden')
  return {
    tenant: p.org,
    org: p.org,
    user_id: p.user,
    capabilities: JSON.stringify(p.capabilities),
    actions: p.actions,
    digest: await sha('enterprise:' + cookie),
    expires: p.expires,
    admin: 0,
    history: await sha(JSON.stringify([p.org, p.user])),
  }
}
