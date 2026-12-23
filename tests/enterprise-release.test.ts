import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { createApi } from '../server/api'
import { createHandler } from '../server/handler'
import { createChatApi } from '../server/chat'
import { LedgerDb } from '../server/db'
import { loginUsers } from '../server/login'
import { SessionStore } from '../server/session'
import { forwardApi } from '../functions/api/[[path]]'
import { officialOrigin as origin } from '../server/edge/enterprise'
import { juneOrigin, sha } from '../server/edge/june'
import { pilotModel as model } from '../server/edge/pilot'
import type { AiDatabase, CopilotEnv } from '../server/edge/copilot'
import { capabilityKeys, specialties, scopes, metrics } from '../src/lib/ai-contract'
import { historyScope } from '../src/lib/june-contract'

const close: Array<() => void> = []
const old = process.env.GBOS_DEPLOYMENT
afterEach(() => {
  if (old === undefined) delete process.env.GBOS_DEPLOYMENT
  else process.env.GBOS_DEPLOYMENT = old
  while (close.length) close.pop()!()
})
const action = { kind: 'customer', name: 'Example', email: '' }
const context = {
  version: 2,
  org: 'alpha',
  agent: 'general',
  mode: 'general',
  currency: 'USDC',
  environment: 'mainnet',
  asOf: '2026-12-13T00:00:00.000Z',
  period: { from: '2026-12-01', to: '2026-12-13' },
  source: 'browser_snapshot',
  model: '',
  provider: 'default',
  data: {},
  instructions: '',
}
const turn = () => ({ context, message: 'Explain cash flow', id: crypto.randomUUID(), conversation: 'thread' })

// Only the provider and the Cloudflare SQL transport are fixtures. Run the actual
// Pages function, Bun handler, session store, tool queries and reservation SQL.
async function site(permissions = ['chat:write', ...capabilityKeys.map((c) => 'ai:read:' + c)]) {
  process.env.GBOS_DEPLOYMENT = 'production'
  const ledger = new LedgerDb(':memory:')
  const sessions = new SessionStore(3600000, ledger, 'test')
  const secret = crypto.randomUUID()
  const users = loginUsers(
    undefined,
    JSON.stringify([
      { id: 'one', permissions, secret },
      { id: 'two', permissions, secret: crypto.randomUUID() },
    ]),
  )
  const handle = createHandler({
    db: ledger,
    api: createApi(ledger, { orgId: 'alpha', token: 'fixture' }),
    chat: createChatApi({ sessions, provider: null }),
    sessions,
    users,
    allowedOrigin: origin,
    cookieSecure: true,
    sessionMaxAge: 3600,
  })
  const sql = new Database(':memory:')
  close.push(() => {
    sql.close()
    ledger.close()
  })
  for (const file of ['ai-preview/001-copilot', 'ai-preview/002-proposals', 'ai-enterprise/001-realm'])
    sql.exec(readFileSync('infra/' + file + '.sql', 'utf8'))
  sql
    .query('INSERT INTO ai_enterprise_realm VALUES(1,?,?,?,?,?)')
    .run('alpha', origin, 50000, 30000, Date.now() + 600000)
  sql.query('INSERT INTO ai_policy VALUES(?,?,?,?,?)').run('alpha', model, 'default', 40000, 50000)
  const db = {
    prepare(query: string) {
      return {
        bind(...args: (number | string | null)[]) {
          const stmt = sql.prepare(query)
          return {
            first: async () => stmt.get(...args),
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => ({ meta: stmt.run(...args) }),
            execute: () => stmt.run(...args),
          }
        },
      }
    },
    batch: async (items: { execute(): unknown }[]) => sql.transaction(() => items.map((x) => x.execute()))(),
  } as unknown as AiDatabase
  const env: CopilotEnv = {
    CF_PAGES_BRANCH: 'main',
    AI_ENTERPRISE_ORIGIN: origin,
    GBOS_BACKEND_ORIGIN: 'https://erp.invalid',
    AI_ENTERPRISE_DB: db,
    GBOS_AI_PROVIDER: 'june',
    JUNE_API_BASE_URL: juneOrigin,
    JUNE_DEFAULT_MODEL: model,
    JUNE_API_KEY: crypto.randomUUID(),
    JUNE_MODEL_POLICY: JSON.stringify({ [model]: 10000 }),
    AI_CATALOGUE_FREE: '1',
  }
  const calls: string[] = []
  const fake = { outage: false, onComplete: () => {}, answer: 'Synthetic test' }
  const send = (async (url: string | URL, init: RequestInit) => {
    const u = new URL(url)
    if (u.origin === 'https://erp.invalid') {
      expect(new Headers(init.headers).has('authorization')).toBe(false)
      return handle(new Request(u, init))
    }
    if (u.href === juneOrigin + '/models') return Response.json({ data: [{ id: model }] })
    if (u.href !== juneOrigin + '/chat/completions') throw Error('Unexpected destination')
    calls.push(String(init.body))
    fake.onComplete()
    if (fake.outage) return Response.json({ error: secret }, 503)
    return Response.json({
      choices: [{ message: { content: fake.answer }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    })
  }) as typeof fetch
  async function request(path: string, body?: unknown, cookie = '', headers: Record<string, string> = {}) {
    const req = new Request(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, origin, 'content-type': 'application/json', 'x-gbos-csrf': '1', ...headers },
      body: JSON.stringify(body),
    })
    return forwardApi({ request: req, env }, send)
  }
  const login = async (index = 0) => {
    const response = await request('auth/login', { secret: users[index]!.secret })
    const value = response.headers.get('set-cookie')!
    expect(value).toContain('HttpOnly')
    expect(value).toContain('SameSite=Lax')
    expect(value).toContain('Secure')
    expect(value).not.toContain('Domain=')
    return value.split(';')[0]!
  }
  const cookie = await login()
  const status = async (c = cookie) => (await request('copilot/status', undefined, c)).json()
  const chat = (payload: unknown, c = cookie, h = {}) => request('copilot/chat', payload, c, h)
  return { sql, ledger, cookie, calls, request, chat, login, env, status, sessions, fake, secret }
}

test('Production accepts only a live, scoped ERP session, without secondary login', async () => {
  const { status, cookie, request, chat, login, env, calls } = await site()
  const initial = await status()
  expect(initial).toMatchObject({
    authenticated: true,
    enterprise: true,
    state: 'available',
    org: 'alpha',
    workspace: 'alpha',
    interactive: true,
  })
  expect(initial.synthetic).toBeUndefined()
  expect(historyScope('alpha', initial)).not.toBe(historyScope('alpha', await status(await login(1))))
  expect(historyScope('alpha', initial)).toBe(historyScope('alpha', await status(await login())))
  expect((await status('__Host-gbos_ai=pilot')).authenticated).toBe(false)
  expect((await chat(turn(), 'wallet=owner')).status).toBe(401)
  expect((await chat(turn(), cookie + '; ' + cookie)).status).toBe(401)
  expect((await request('copilot/login', { secret: 'owner' })).status).toBe(404)
  expect((await request('copilot/session', { workspace: 'alpha' })).status).toBe(404)
  expect((await chat(turn(), cookie, { origin: 'https://untrusted.invalid' })).status).toBe(403)
  expect((await chat(turn(), cookie, { 'x-gbos-csrf': '0' })).status).toBe(403)
  expect((await chat({ ...turn(), context: { ...context, org: 'other' } })).status).toBe(403)
  expect((await chat({ ...turn(), context: { ...context, workspace: 'other' } })).status).toBe(400)
  expect((await request('auth/logout', {}, cookie)).status).toBe(200)
  expect((await chat(turn())).status).toBe(401)
  expect((await status()).state).toBe('authentication_required')
  expect(calls).toHaveLength(0)
  expect(JSON.stringify(initial)).not.toContain(env.JUNE_API_KEY!)
})
test('The pilot budget and D1 cannot opt production into spending', async () => {
  const { env, chat, status, sql, calls } = await site()
  env.AI_DB = env.AI_ENTERPRISE_DB
  expect((await status()).state).toBe('policy_required')
  delete env.AI_DB
  env.AI_PILOT_ACCESS = 'continuous-v1'
  expect((await chat(turn())).status).toBe(403)
  delete env.AI_PILOT_ACCESS
  sql.exec("UPDATE ai_enterprise_realm SET tenant='another'")
  expect((await chat(turn())).status).toBe(403)
  sql.exec("UPDATE ai_enterprise_realm SET tenant='alpha',until_ms=1")
  expect((await status()).state).toBe('policy_required')
  expect((await chat(turn())).status).toBe(403)
  expect(calls).toHaveLength(0)
})
test('Renewal is conditional, scoped and cannot revive revoked or expired sessions', async () => {
  const { cookie, ledger, request, sessions, status } = await site()
  const id = cookie.split('=')[1]!
  ledger.db.query('UPDATE web_sessions SET expires_at=?').run(Date.now() + 6000)
  expect((await status()).renewSession).toBe(true)
  expect((await request('auth/renew', {}, cookie, { origin: 'https://wrong.invalid' })).status).toBe(403)
  expect((await request('auth/renew', {}, cookie)).headers.get('set-cookie')).toContain('HttpOnly')
  expect(sessions.validate(id)!.expiresAt).toBeGreaterThan(Date.now() + 300000)
  ledger.db.exec('UPDATE web_sessions SET expires_at=0')
  expect((await request('auth/renew', {}, cookie)).status).toBe(401)
  sessions.revoke(id)
  expect(sessions.renew(id)).toBeNull()
})
test('Per-user allowance survives relogin, concurrent attempts and identical retries', async () => {
  const { chat, login, calls, sql, status } = await site()
  sql.exec('UPDATE ai_enterprise_realm SET user_daily=10000')
  const a = turn()
  const other = { ...turn(), conversation: 'other' }
  const results = await Promise.all([chat(a), chat(other)])
  expect(results.filter((r) => r.ok)).toHaveLength(1)
  expect(calls).toHaveLength(1)
  expect((await status(await login())).state).toBe('budget_exhausted')
  expect((await chat(results[0].ok ? a : other)).status).toBe(200)
  expect(calls).toHaveLength(1)
  expect((await status(await login(1))).state).toBe('available')
  expect(sql.query('SELECT SUM(reserved) AS cost FROM ai_runs').get()).toEqual({ cost: 10000 })
})
test('Uncertain response retains reservation and cannot trigger a second paid dispatch', async () => {
  const { chat, sql, calls, fake, secret } = await site()
  fake.outage = true
  const a = turn()
  const r = await chat(a)
  expect(r.status).toBe(502)
  expect(await r.text()).not.toContain(secret)
  expect((await chat(a)).status).toBe(409)
  expect(sql.query('SELECT state,reserved FROM ai_runs').get()).toEqual({ state: 'uncertain', reserved: 10000 })
  expect(calls).toHaveLength(1)
})
test('Revocation during completion prevents response caching and receipt issuance', async () => {
  const { chat, sql, ledger, fake } = await site()
  fake.onComplete = () => ledger.db.exec('DELETE FROM web_sessions')
  expect((await chat(turn())).status).toBe(401)
  expect(sql.query('SELECT COUNT(*) AS n FROM ai_memory').get()).toEqual({ n: 0 })
})
for (const key of specialties)
  test('ERP agent ' + key + ': isolated context, follow-up, evidence and denied permission', async () => {
    const { chat, calls, env, cookie, sql } = await site()
    const data = Object.fromEntries(
      scopes[key].map((cap) => [cap, Object.fromEntries(metrics[cap].map((k) => [k, k.endsWith('Minor') ? '0' : 0]))]),
    )
    const ctx = { ...context, agent: 'template:' + key, mode: key, data }
    const a = { ...turn(), context: ctx }
    const first = await chat(a)
    expect(first.status).toBe(200)
    const receipt = (await first.json()).receipt
    expect(receipt.agent).toBe(ctx.agent)
    expect(receipt.verifiedReport.source).toBe('server_verified')
    expect(receipt.verifiedReport.input.org).toBe('alpha')
    expect(receipt.verifiedReport.input.tool).toBe(key)
    const restricted = await site(['chat:write'])
    expect((await restricted.chat(a)).status).toBe(403)
    expect(restricted.calls).toHaveLength(0)
    expect((await chat({ ...a, id: crypto.randomUUID(), message: 'Next' })).status).toBe(200)
    expect(calls[1]).toContain(a.message)
    expect(calls[1]).not.toContain(cookie)
    expect(calls[1]).not.toContain(env.JUNE_API_KEY!)
    expect((await chat({ ...a, context: { ...ctx, agent: 'template:' + key + '-forged' } })).status).toBe(400)
    expect(sql.query('SELECT COUNT(*) AS n FROM ai_runs').get()).toEqual({ n: 2 })
    expect(scopes[key].length).toBeGreaterThan(0)
  })
test('Only an explicitly granted ERP action can be confirmed with its exact digest', async () => {
  for (const granted of [false, true]) {
    const { chat, request, cookie, fake, sql } = await site([
      'chat:write',
      'ai:read:sales',
      ...(granted ? ['ai:propose:customer'] : []),
    ])
    fake.answer = JSON.stringify({ version: 1, action })
    const a = turn(),
      point = { revision: 2, generation: 1 }
    expect((await chat({ ...a, reviewPoint: point })).status).toBe(200)
    const body = {
      workspace: 'alpha',
      org: 'alpha',
      environment: 'mainnet',
      conversation: a.conversation,
      id: a.id,
      point,
      digest: await sha(JSON.stringify(action)),
    }
    const confirm = (b: unknown) => request('copilot/authorize', b, cookie)
    expect((await confirm({ ...body, commitDigest: '1'.repeat(64) })).ok).toBe(false)
    expect((await confirm({ ...body, commitDigest: body.digest })).ok).toBe(granted)
    expect(sql.query('SELECT COUNT(*) AS n FROM ai_runs').get()).toEqual({ n: 1 })
  }
})

test('A browser owner label and proposal grants cannot authorize interactive ERP commits', async () => {
  const digest = await sha('fixture')
  const p = { scope: 'alpha', kind: 'products', digest }
  const denied = await site(['chat:write', 'ai:read:inventory', 'ai:propose:map_sheet'])
  expect((await denied.request('ai/approve-local', p, denied.cookie)).status).toBe(403)
  const allowed = await site(['chat:write', 'ai:read:inventory', 'ai:approve:products'])
  const call = (body: unknown) => allowed.request('ai/approve-local', body, allowed.cookie)
  expect(await (await call(p)).json()).toMatchObject({ ...p, actor: 'one' })
  for (const body of [
    { ...p, scope: 'beta' },
    { ...p, kind: 'purchase' },
    { ...p, kind: 'payroll' },
    { ...p, owner: true },
    { ...p, digest: 'x' },
  ])
    expect((await call(body)).status).toBe(403)
  await allowed.request('auth/logout', {}, allowed.cookie)
  expect((await call(p)).status).toBe(401)
  expect(allowed.calls).toHaveLength(0)
})

test('Enterprise login rejects forged claims, rotates the ERP cookie, and reuses it for a synthetic conversation', async () => {
  const { request, cookie, status, chat, secret, calls } = await site()
  expect((await request('auth/login', { secret }, '', { 'x-gbos-csrf': '0' })).status).toBe(403)
  expect((await request('auth/login', { secret }, '', { origin: 'https://different.invalid' })).status).toBe(403)
  expect((await request('auth/login', { secret, organizationId: 'other', permissions: ['payments:write'] })).status).toBe(400)
  expect((await request('chat/status?workspace=2', undefined, cookie+'; '+cookie)).status).toBe(401)
  const res = await request('auth/login', { secret }, cookie)
  expect(res.status).toBe(200)
  const fresh = res.headers.get('set-cookie')!.split(';')[0]
  expect(fresh).not.toBe(cookie)
  expect((await status(cookie)).authenticated).toBe(false)
  expect((await status(fresh)).authenticated).toBe(true)
  expect((await request('auth/renew', {}, fresh)).status).toBe(200)
  const first = turn()
  expect((await chat(first, fresh)).status).toBe(200)
  expect((await chat({ ...turn(), message:'Continue' }, fresh)).status).toBe(200)
  expect(calls[1]).toContain(first.message)
  expect(calls[1]).not.toContain(secret)
  expect((await request('auth/logout', {}, fresh)).status).toBe(200)
  expect((await chat(turn(), fresh)).status).toBe(401)
  expect(calls).toHaveLength(2)
})
