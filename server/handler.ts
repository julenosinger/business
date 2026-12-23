import { stagingOrigin, stagingOrganization } from '../src/lib/staging-realm'
import { trustedBridge } from './staging'
import { createHash } from 'node:crypto'
import { capabilityKeys, record, validId } from '../src/lib/ai-contract'
import { actionKeys, officialOrigin } from './edge/enterprise'
/**
 * Handler HTTP do backend (fase UI 2.4.2) — testável, separado do bootstrap do servidor.
 *
 * Contém o roteamento, autenticação (sessão cookie para o chat; Bearer mestre para o ledger),
 * CORS e defesa CSRF. O bootstrap (`index.ts`) apenas configura e liga o `Bun.serve`.
 */
import { runStoredTool } from './business-tools'
import { validInput } from '../src/lib/business-tools'
import { authenticate, loginUsers, type LoginUser } from './login'
import { ForbiddenError, UnauthorizedError, type LedgerApi } from './api'
import type { ChatApi, ChatRequest } from './chat'
import { CSRF_HEADER, SessionStore, SESSION_COOKIE, clearSessionCookieHeader, parseCookies, sessionCookieHeader } from './session'
import { getPaymentIntent, getPublicCheckout, createCheckoutAttempt, beginDepositSubmission, registerDepositSubmission, getCheckoutStatus } from './payments'
import { serveStatic } from './static'
import type { LedgerDb } from './db'

export interface HandlerConfig {
  api: LedgerApi
  chat: ChatApi
  sessions: SessionStore
  db: LedgerDb
  users?: LoginUser[]
  loginSecret?: string
  allowedOrigin?: string
  cookieSecure: boolean
  sessionMaxAge: number
  /** Diretório do frontend compilado (ex.: `dist`) para servir o SPA na mesma origem. */
  staticDir?: string
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } })

export function createHandler(cfg: HandlerConfig): (req: Request) => Promise<Response> | Response {
  const users = cfg.users ?? loginUsers(cfg.loginSecret)
  const cors = (): Record<string, string> =>
    cfg.allowedOrigin ? { 'access-control-allow-origin': cfg.allowedOrigin, 'access-control-allow-credentials': 'true', vary: 'Origin' } : {}

  const sessionId = (req: Request): string | undefined => parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]

  return async (req) => {
    const url = new URL(req.url)
    const method = req.method

    const deployment = process.env.GBOS_DEPLOYMENT || 'standalone'
    const stage = deployment === 'staging'
    const deployedErp = deployment === 'production' && cfg.allowedOrigin === officialOrigin
    if (deployedErp && url.pathname.startsWith('/api/auth/') &&
        (req.headers.get('origin') !== officialOrigin || req.headers.get(CSRF_HEADER) !== '1' || !cfg.cookieSecure))
      return json({ error: 'forbidden' }, 403)
    if (stage && url.pathname !== '/api/health') {
      if (!trustedBridge(req) || cfg.api.cfg.orgId!==stagingOrganization || !cfg.cookieSecure ||
          cfg.allowedOrigin!==stagingOrigin || req.headers.get('origin')!==stagingOrigin)
        return json({error:'forbidden'},403)
      if (method==='POST' && req.headers.get(CSRF_HEADER)!=='1') return json({error:'csrf'},403)
      // Enforce the staging boundary independently of Pages. A service key
      // alone must never make mutation or settlement routes reachable.
      if (method === 'GET' ? !['/api/chat/status','/api/ledger','/api/operations/status'].includes(url.pathname)
        : method !== 'POST' || !['/api/auth/login','/api/auth/logout','/api/auth/renew','/api/ai/principal','/api/ai/tools/run','/api/ai/approve-local'].includes(url.pathname))
        return json({error:'forbidden'},403)
    }
    const expectedDeployment = req.headers.get('x-gbos-expected-deployment')
    if (expectedDeployment && expectedDeployment !== deployment) return json({error:'deployment_mismatch'}, 403)
    const origin = req.headers.get('origin')
    if (!['GET', 'HEAD'].includes(method) && origin && origin !== url.origin && origin !== cfg.allowedOrigin)
      return json({ error: 'origin_mismatch' }, 403)
    if (method === 'POST' && (url.pathname === '/api/auth/login' ||
        (sessionId(req) && (url.pathname === '/api/obligations/sync' || url.pathname.startsWith('/api/payment-intents')))) &&
        req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return json({ error: 'json_required' }, 415)

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...cors(), 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': `content-type, ${CSRF_HEADER}`, 'access-control-max-age': '600' },
      })
    }

    try {
      if (url.pathname === '/api/health') {
        if (method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { allow: 'GET' })
        const release = process.env.GBOS_RELEASE || process.env.RENDER_GIT_COMMIT || null
        try {
          cfg.db.db.query('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1').get()
          return json({ service: 'gbos-bun', release, deployment, database: cfg.db.path === ':memory:' ? 'memory' : 'file' }, 200, { 'cache-control': 'no-store' })
        } catch {
          return json({ service: 'gbos-bun', release, error: 'database_unavailable' }, 503)
        }
      }
      if (method === 'POST' && url.pathname === '/api/auth/login') {
        const body: unknown = await req.json().catch(() => null)
        if (!record(body) || ((stage || deployedErp) && (Object.keys(body).length !== 1 || typeof body.secret !== 'string')))
          return json({ error: 'invalid_input' }, 400, cors())
        if (!users.length) return json({ error: 'login_disabled' }, 403, cors())
        const user = authenticate(users, body?.secret)
        if (!user) return json({ error: 'unauthorized' }, 401, cors())
        const session = cfg.sessions.create(cfg.api.cfg.orgId, user.permissions, user.id)
        if ((stage || deployedErp) && sessionId(req)) cfg.sessions.revoke(sessionId(req)!)
        return json({ ok: true }, 200, { ...cors(), 'set-cookie': sessionCookieHeader(session.id, cfg.cookieSecure, cfg.sessionMaxAge) })
      }
      if (method === 'POST' && url.pathname === '/api/auth/logout') {
        if (!req.headers.get(CSRF_HEADER)) return json({ error: 'csrf' }, 403, cors())
        const sid = sessionId(req)
        if (sid) cfg.sessions.revoke(sid)
        return json({ ok: true }, 200, { ...cors(), 'set-cookie': clearSessionCookieHeader(cfg.cookieSecure) })
      }

      if (url.pathname === '/api/ai/principal' || url.pathname==='/api/ai/approve-local' || url.pathname === '/api/auth/renew') {
        if (method !== 'POST') return json({error:'method_not_allowed'},405)
        const required = stage ? stagingOrigin : officialOrigin
        if ((!stage && deployment !== 'production') || !cfg.cookieSecure || cfg.allowedOrigin !== required ||
            origin !== required || req.headers.get(CSRF_HEADER) !== '1' ||
            req.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new ForbiddenError()
        const sid=sessionId(req)
        const s=cfg.sessions.validate(sid)
        if (!s) throw new UnauthorizedError()
        const user=users.find(u=>u.id===s.userId)
        if (!user || !validId(s.organizationId) || s.organizationId==='local' || s.organizationId!==cfg.api.cfg.orgId ||
            !s.permissions.includes('chat:write') || !user.permissions.includes('chat:write')) throw new ForbiddenError()
        if (url.pathname === '/api/auth/renew') {
          const live=cfg.sessions.renew(sid)
          if (!live) throw new UnauthorizedError()
          return json({ok:true},200,{'set-cookie':sessionCookieHeader(live.id,true,Math.floor((live.expiresAt-Date.now())/1000))})
        }
        const both=(permission:string)=>s.permissions.includes(permission)&&user.permissions.includes(permission)
        if (url.pathname==='/api/ai/approve-local') {
          const payload:unknown=await req.json()
          if(!record(payload)||Object.keys(payload).length!==3 || payload.scope!==s.organizationId ||
            typeof payload.kind!=='string'||!['products','sale','purchase','customer','supplier'].includes(payload.kind)||
            typeof payload.digest!=='string'||!/^[a-f0-9]{64}$/.test(payload.digest))throw new ForbiddenError()
          const capability=payload.kind==='products'?'inventory':['customer','sale'].includes(payload.kind)?'sales':'purchasing'
          if(!both('ai:approve:'+payload.kind)||!both('ai:read:'+capability) || !cfg.sessions.validate(sid))throw new ForbiddenError()
          return json({scope:s.organizationId,kind:payload.kind,digest:payload.digest,actor:s.userId,
            sessionView:createHash('sha256').update('approval:'+s.id).digest('hex').slice(0,24)})
        }
        return json({deployment,org:s.organizationId,workspace:s.organizationId,user:s.userId,expires:s.expiresAt,
          capabilities:capabilityKeys.filter(c=>s.userId==='owner'||both('ai:read:'+c)),
          actions:actionKeys.filter(k=>both('ai:propose:'+k))})
      }

      if (url.pathname === '/api/ai/tools/run') {
        if (method !== 'POST') return json({error:'method_not_allowed'},405,{allow:'POST'})
        const sid=sessionId(req)
        if (!cfg.sessions.validate(sid)) throw new UnauthorizedError()
        if (req.headers.get(CSRF_HEADER)!=='1') return json({error:'csrf'},403,cors())
        if (req.headers.get('content-type')?.split(';')[0]!=='application/json') return json({error:'json_required'},415,cors())
        const reader=req.body?.getReader()
        if(!reader) return json({error:'invalid_input'},400,cors())
        const decoder=new TextDecoder(), deadline=AbortSignal.timeout(3000)
        const cancel=()=>{void reader.cancel()}
        deadline.addEventListener('abort',cancel,{once:true})
        let size=0, body=''
        try {
          for(;;){
            const part=await reader.read()
            if(deadline.aborted)return json({error:'read_timeout'},408,cors())
            if(part.done)break
            size+=part.value.byteLength
            if(size>2048){await reader.cancel();return json({error:'input_too_large'},413,cors())}
            body+=decoder.decode(part.value,{stream:true})
          }
        }finally{deadline.removeEventListener('abort',cancel);reader.releaseLock()}
        const input:unknown=JSON.parse(body+decoder.decode())
        if(!validInput(input))return json({error:'invalid_input'},400,cors())
        const session=cfg.sessions.validate(sid)
        if(!session)throw new UnauthorizedError()
        return json(runStoredTool(cfg.db,session,input,cfg.api.cfg.orgId,process.env.GBOS_AI_WORKSPACE_ID,process.env.GBOS_AI_TOOL_AGENTS),200,cors())
      }
      if (method === 'POST' && url.pathname === '/api/chat') {
        if (!req.headers.get(CSRF_HEADER)) return json({ error: 'csrf' }, 403, cors())
        return json(await cfg.chat.chat(sessionId(req), (await req.json()) as ChatRequest), 200, cors())
      }
      if (method === 'GET' && url.pathname === '/api/chat/status') {
        return json(cfg.chat.status(sessionId(req), url.searchParams.get('workspace')==='2'), 200, cors())
      }

      const auth = req.headers.get('authorization') ?? undefined
      if (stage && !auth && (url.pathname === '/api/ledger' || url.pathname === '/api/operations/status')
          && cfg.sessions.validate(sessionId(req))) throw new ForbiddenError()
      if (method === 'GET' && url.pathname === '/api/operations/status') {
        if (auth !== `Bearer ${cfg.api.cfg.token}`) throw new UnauthorizedError()
        const org = cfg.api.cfg.orgId
        const monitor = cfg.db.db.query('SELECT checked_at,outcome FROM checkout_monitor_status WHERE org_id=?').get(org)
        const jobs = cfg.db.db.query(`SELECT operation,status,last_error_code AS reason,COUNT(*) AS count,MIN(next_retry_at) AS next_retry
          FROM automation_jobs WHERE organization_id=? AND environment='mainnet'
          GROUP BY operation,status,last_error_code ORDER BY operation,status,last_error_code`).all(org)
        return json({ monitor, jobs }, 200, { 'cache-control': 'no-store' })
      }
      if (method === 'GET' && url.pathname === '/api/ledger') return json(cfg.api.getLedger(auth))
      if (method === 'POST' && url.pathname === '/api/ledger/events') return json(cfg.api.postEvent(auth, (await req.json()) as never))
      if (method === 'POST' && url.pathname === '/api/ledger/settle') return json(await cfg.api.settle(auth, (await req.json()) as never))

      // Autenticação comercial: Bearer (admin) OU sessão com permissão `payments:write`.
      const resolvePaymentOrg = (req: Request): string => {
        if (auth === `Bearer ${cfg.api.cfg.token}`) return cfg.api.cfg.orgId
        const session = cfg.sessions.validate(sessionId(req))
        if (!session) throw new UnauthorizedError()
        if (session.organizationId !== cfg.api.cfg.orgId || !session.permissions.includes('payments:write')) throw new ForbiddenError()
        return session.organizationId
      }

      // Mainnet-only: rejeita Testnet explicitamente (sem conversão silenciosa para Mainnet).
      const resolveEnvironment = (value: unknown): { env: 'mainnet' } | { error: string } => {
        if (value === 'mainnet') return { env: 'mainnet' }
        if (value === 'testnet') return { error: 'testnet_discontinued' }
        return { error: 'invalid_environment' }
      }

      // Sincronização autoritativa da obrigação comercial (projeção do checkout).
      if (method === 'POST' && url.pathname === '/api/obligations/sync') {
        const body = (await req.json()) as { environment?: unknown } & Record<string, unknown>
        const resolved = resolveEnvironment(body.environment)
        if ('error' in resolved) return json({ error: resolved.error }, 400, cors())
        const result = cfg.api.syncObligationForOrg(resolvePaymentOrg(req), resolved.env, body as never)
        return json(result, result.ok ? 200 : 409, cors())
      }

      // Cobrança Gateway compartilhável (autenticada pela organização).
      if (method === 'POST' && url.pathname === '/api/payment-intents') {
        const body = (await req.json()) as { environment?: unknown } & Record<string, unknown>
        const resolved = resolveEnvironment(body.environment)
        if ('error' in resolved) return json({ error: resolved.error }, 400, cors())
        const result = cfg.api.createPaymentIntentForOrg(resolvePaymentOrg(req), resolved.env, body as never)
        return json(result, result.ok ? 200 : 409, cors())
      }
      if (method === 'GET' && url.pathname === '/api/payment-intents') {
        const env = url.searchParams.get('environment')
        const resolved = resolveEnvironment(env)
        if ('error' in resolved) return json({ error: resolved.error }, 400, cors())
        return json(cfg.api.listPaymentIntentsForOrg(resolvePaymentOrg(req), resolved.env), 200, cors())
      }
      const intentMatch = url.pathname.match(/^\/api\/payment-intents\/([^/]+)(\/share)?$/)
      if (intentMatch && method === 'GET' && !intentMatch[2]) {
        const intent = getPaymentIntent(cfg.db, resolvePaymentOrg(req), intentMatch[1]!)
        return intent ? json(intent, 200, cors()) : json({ error: 'not_found' }, 404, cors())
      }
      if (intentMatch && method === 'POST' && intentMatch[2]) {
        const result = cfg.api.sharePaymentIntentForOrg(resolvePaymentOrg(req), intentMatch[1]!)
        return json(result, result.ok ? 200 : 404, cors())
      }

      // Checkout público (sem autenticação): dados comerciais mínimos, nunca dados privados.
      const checkoutMatch = url.pathname.match(/^\/api\/checkout\/([A-Za-z0-9_-]+)$/)
      if (method === 'GET' && checkoutMatch) {
        const noStore = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
        const checkout = getPublicCheckout(cfg.db, checkoutMatch[1]!)
        if (!checkout) return json({ error: 'not_found' }, 404, { ...cors(), ...noStore })
        return json(checkout, 200, { ...cors(), ...noStore })
      }
      const checkoutStatusMatch = url.pathname.match(/^\/api\/checkout\/([A-Za-z0-9_-]+)\/status$/)
      if (method === 'GET' && checkoutStatusMatch) {
        const status = getCheckoutStatus(cfg.db, checkoutStatusMatch[1]!)
        return status ? json(status, 200, cors()) : json({ error: 'not_found' }, 404, cors())
      }
      const attemptMatch = url.pathname.match(/^\/api\/checkout\/([A-Za-z0-9_-]+)\/attempts$/)
      if (method === 'POST' && attemptMatch) {
        const body = (await req.json()) as { payer?: unknown }
        const result = createCheckoutAttempt(cfg.db, attemptMatch[1]!, String(body.payer ?? ''))
        return json(result, result.ok ? 200 : 409, cors())
      }
      const attemptActionMatch = url.pathname.match(/^\/api\/checkout\/([A-Za-z0-9_-]+)\/attempts\/([^/]+)\/(begin|submission)$/)
      if (method === 'POST' && attemptActionMatch) {
        const body = (await req.json()) as { payer?: unknown; txHash?: unknown }
        const [, token, attemptId, action] = attemptActionMatch
        if (action === 'begin') {
          const result = beginDepositSubmission(cfg.db, token!, attemptId!, String(body.payer ?? ''))
          return json(result, result.ok ? 200 : 409, cors())
        }
        const result = registerDepositSubmission(cfg.db, token!, attemptId!, String(body.txHash ?? ''))
        return json(result, result.ok ? 200 : 409, cors())
      }

      // SPA (same-origin): serve o frontend compilado quando staticDir estiver configurado.
      if (cfg.staticDir && !url.pathname.startsWith('/api/')) {
        const staticResponse = await serveStatic(req, cfg.staticDir)
        if (staticResponse) return staticResponse
      }

      return json({ error: 'not_found' }, 404)
    } catch (err) {
      if (err instanceof Error && err.message==='receipt_conflict') return json({error:'receipt_conflict'},409,cors())
      if (err instanceof Error && err.message==='scope_limit') return json({error:'scope_limit'},422,cors())
      if (err instanceof ForbiddenError) return json({ error: 'forbidden' }, 403, cors())
      if (err instanceof UnauthorizedError) return json({ error: 'unauthorized' }, 401, cors())
      if (err instanceof Error && err.message === 'org_mismatch') return json({ error: 'org_mismatch' }, 403, cors())
      if (err instanceof SyntaxError) return json({ error: 'invalid_json' }, 400, cors())
      return json({ error: 'internal_error' }, 500, cors())
    }
  }
}
