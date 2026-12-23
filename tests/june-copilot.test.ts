import { afterEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { nativeCopilot, type AiDatabase, type CopilotEnv } from '../server/edge/copilot'
import { approvedModels, catalogue, chooseModel, completion, juneOrigin, sha } from '../server/edge/june'
import { nativeBranch } from '../src/lib/june-contract'
import { capabilityKeys, scopes, specialties } from '../src/lib/ai-contract'
import { report as makeReport } from '../src/lib/business-tools'
import { forwardApi } from '../functions/api/[[path]]'
const origin = 'https://abc12345.global-business-os-746.pages.dev'
const model = 'fixture/small',
  other = 'fixture/large'
const databases: Database[] = []
afterEach(() => {
  while (databases.length) databases.pop()!.close()
})
function sqlite() {
  const db = new Database(':memory:')
  databases.push(db)
  db.exec('PRAGMA foreign_keys=ON')
  db.exec(readFileSync(new URL('../infra/ai-preview/001-copilot.sql', import.meta.url), 'utf8'))
  const adapter = {
    prepare(sql: string) {
      const s = db.prepare(sql)
      return {
        bind(...args: (number | string | null)[]) {
          return {
            first: async () => s.get(...args),
            all: async () => ({ results: s.all(...args) }),
            run: async () => ({ meta: s.run(...args) }),
            execute: () => s.run(...args),
          }
        },
      }
    },
    batch: async (stmts: { execute(): unknown }[]) => db.transaction(() => stmts.map((stmt) => stmt.execute()))(),
  } as unknown as AiDatabase
  return { db, adapter }
}
async function setup(opts: { stream?: boolean; credits?: number } = {}) {
  const { db, adapter } = sqlite()
  const secret = crypto.randomUUID(),
    env: CopilotEnv = {
      CF_PAGES_BRANCH: nativeBranch,
      AI_PREVIEW_ORIGIN: origin,
      AI_DB: adapter,
      GBOS_AI_PROVIDER: 'june',
      JUNE_API_KEY: crypto.randomUUID(),
      JUNE_API_BASE_URL: juneOrigin,
      JUNE_DEFAULT_MODEL: model,
      JUNE_MODEL_POLICY: JSON.stringify({ [model]: 1000, [other]: 5000 }),
      JUNE_STREAMING: opts.stream ? '1' : '0',
    }
  const grants = JSON.stringify(capabilityKeys)
  db.query('INSERT INTO ai_members VALUES(?,?,?,?,?,1)').run(await sha(secret), 'alpha', 'alpha', 'staff', grants)
  db.query('INSERT INTO ai_policy VALUES(?,?,?,?,?)').run(
    'alpha',
    model,
    'default',
    opts.credits ?? 500000,
    opts.credits ?? 500000,
  )
  const outgoing: { url: string; body: { messages: { role: string; content: string }[] } }[] = []
  let reject = 0
  const send = (async (u: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ authorization: 'Bearer ' + env.JUNE_API_KEY })
    expect(init.redirect).toBe('manual')
    if (u === juneOrigin + '/models')
      return Response.json({
        data: [{ id: model }, { id: other }, { id: 'fixture/not-approved' }, { id: model }, { id: 'invalid id' }],
      })
    expect(u).toBe(juneOrigin + '/chat/completions')
    outgoing.push({ url: u, body: JSON.parse(String(init.body)) })
    if (reject) return Response.json({ error: env.JUNE_API_KEY }, { status: reject })
    if (opts.stream)
      return new Response(
        'data: {"choices":[{"delta":{"content":"One "}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"two"},"finish_reason":"stop"}],"usage":{"prompt_tokens":13,"completion_tokens":2}}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      )
    return Response.json({
      choices: [{ message: { content: 'Synthetic test response' } }],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    })
  }) as unknown as typeof fetch
  let cookie = ''
  async function request(
    path: string,
    b?: unknown,
    options: { cookie?: string; origin?: string; env?: CopilotEnv; csrf?: string } = {},
  ) {
    const req = new Request(origin + '/api/copilot/' + path, {
      method: b === undefined ? 'GET' : 'POST',
      headers: {
        origin: options.origin ?? origin,
        'content-type': 'application/json',
        'x-gbos-csrf': options.csrf ?? '1',
        cookie: options.cookie ?? cookie,
      },
      body: b === undefined ? undefined : JSON.stringify(b),
    })
    return nativeCopilot(req, options.env ?? env, send)
  }
  async function login(key = secret) {
    const r = await request('login', { secret: key })
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? ''
    return r
  }
  const ctx = {
    version: 2,
    org: 'alpha',
    source: 'browser_snapshot',
    environment: 'mainnet',
    currency: 'USDC',
    period: { from: '2026-12-01', to: '2026-12-03' },
    asOf: '2026-12-03T00:00:00.000Z',
    mode: 'inventory',
    agent: 'template:inventory',
    provider: 'default',
    model: '',
    instructions: '',
    data: { inventory: { products: 1, belowMinimum: 0, inventoryValueMinor: '4800000' } },
  }
  const turn = (id = crypto.randomUUID()) => ({
    id,
    conversation: 'conversation-1',
    context: ctx,
    message: 'Explain the sources.',
  })
  return {
    db,
    env,
    ctx,
    send,
    request,
    login,
    outgoing,
    turn,
    setReject: (n: number) => {
      reject = n
    },
    secret,
    getCookie: () => cookie,
  }
}
test('native branch and origin boundaries, binding presence and Bun route isolation', async () => {
  const a = await setup()
  const req = new Request(origin + '/api/copilot/status')
  const unconfigured = await forwardApi({ request: req, env: { CF_PAGES_BRANCH: nativeBranch } })
  expect(await unconfigured.json()).toMatchObject({
    runtime: 'june-edge',
    state: 'local_reports_only',
    bindings: { key: false, database: false },
  })
  expect((await nativeCopilot(req, { ...a.env, CF_PAGES_BRANCH: 'main' })).status).toBe(404)
  expect(
    (await forwardApi({ request: new Request(origin + '/api/ledger'), env: { CF_PAGES_BRANCH: nativeBranch } })).status,
  ).toBe(503)
  expect(
    (await a.request('status', undefined, { env: { ...a.env, AI_PREVIEW_ORIGIN: 'https://estockmerge.com' } })).status,
  ).toBe(200)
  expect((await a.request('login', { secret: a.secret }, { csrf: '' })).status).toBe(403)
  expect((await a.request('login', { secret: a.secret }, { origin: 'https://estockmerge.com' })).status).toBe(403)
})
test('server membership, expiring host-only sessions and revocation', async () => {
  const a = await setup()
  expect((await a.request('chat', a.turn())).status).toBe(401)
  expect((await a.request('login', { secret: 'x'.repeat(48), org: 'alpha' })).status).toBe(401)
  const login = await a.login()
  expect(login.status).toBe(200)
  expect(login.headers.get('set-cookie')).toContain('HttpOnly; SameSite=Strict')
  expect(login.headers.get('set-cookie')).not.toContain('Domain=')
  expect(await (await a.request('status')).json()).toMatchObject({
    authenticated: true,
    org: 'alpha',
    state: 'available',
    verifiedAt: null,
  })
  const saved = a.getCookie()
  expect((await a.request('logout', {})).status).toBe(200)
  expect((await a.request('chat', a.turn(), { cookie: saved })).status).toBe(401)
  await a.login()
  a.db.exec('UPDATE ai_sessions SET expires=0')
  expect((await a.request('chat', a.turn())).status).toBe(401)
  expect(a.outgoing.length).toBe(0)
})
test('catalogue intersection, economical routing and pinned origin', async () => {
  const a = await setup(),
    ids = (await catalogue(a.env, a.send)).ids
  expect(ids).toEqual([other, 'fixture/not-approved', model])
  const caps = approvedModels(a.env)
  expect(chooseModel(ids, caps, '', other, true, false)).toBe(model)
  expect(chooseModel(ids, caps, '', other, true, true)).toBe(other)
  expect(() => chooseModel(ids, caps, 'fixture/not-approved', model, false, false)).toThrow('model_unavailable')
  await expect(
    catalogue({ ...a.env, JUNE_API_KEY: crypto.randomUUID(), JUNE_API_BASE_URL: 'https://example.com' }, a.send),
  ).rejects.toThrow('provider_not_configured')
})
test('two turns, usage, receipts, repeat prevention, tenant and membership isolation', async () => {
  const a = await setup()
  await a.login()
  const turn = a.turn()
  expect(await (await a.request('chat', turn)).json()).toMatchObject({
    ok: true,
    receipt: { org: 'alpha', agent: 'template:inventory', model, provider: 'june', id: turn.id },
  })
  expect(await (await a.request('chat', turn)).json()).toHaveProperty('text', 'Synthetic test response')
  expect(a.outgoing.length).toBe(1)
  expect((await a.request('chat', { ...turn, message: 'Changed' })).status).toBe(409)
  await a.request('chat', { ...a.turn(), message: 'And its period?' })
  expect(a.outgoing[1].body.messages.some((v: { role: string }) => v.role === 'assistant')).toBe(true)
  expect(await (await a.request('status')).json()).toMatchObject({
    inputTokens: 24,
    outputTokens: 6,
    reservedMonthly: 2000,
  })
  expect((await a.request('chat', { ...a.turn(), context: { ...a.ctx, org: 'beta' } })).status).toBe(403)
  a.db.exec("UPDATE ai_members SET capabilities='[]',admin=0")
  expect((await a.request('chat', a.turn())).status).toBe(403)
  expect((await a.request('settings', { workspace: 'alpha', daily: 0, monthly: 0 })).status).toBe(403)
  expect(a.outgoing.length).toBe(2)
})
test('atomic admission, conservative uncertainty and lifetime multi-tenant ceiling', async () => {
  const a = await setup({ credits: 1000 })
  await a.login()
  const responses = await Promise.all([a.request('chat', a.turn()), a.request('chat', a.turn())])
  expect(responses.map((r) => r.status).sort()).toEqual([200, 429])
  expect(a.outgoing.length).toBe(1)
  a.db.exec(
    "UPDATE ai_policy SET daily=500000,monthly=500000; INSERT INTO ai_runs(tenant,user_id,request_id,conversation,fingerprint,agent,grants,model,created,reserved,state,session_digest) SELECT 'another',user_id,request_id,conversation,fingerprint,agent,grants,model,created,499000,'uncertain',session_digest FROM ai_runs",
  )
  expect(await (await a.request('chat', a.turn())).json()).toEqual({ error: 'budget_exhausted' })
  expect(a.outgoing.length).toBe(1)
})
test('provider failures and credentials remain private, ambiguous retries never dispatch again', async () => {
  const a = await setup()
  await a.login()
  a.setReject(402)
  const turn = a.turn(),
    response = await a.request('chat', turn)
  expect(response.status).toBe(402)
  expect(await response.text()).not.toContain(a.env.JUNE_API_KEY!)
  expect((await a.request('chat', turn)).status).toBe(409)
  expect((await a.request('chat', { ...a.turn(), message: 'GBOS_LOGIN_SECRET=' + a.secret })).status).toBe(422)
  expect(a.outgoing.length).toBe(1)
  expect(a.db.query('SELECT state,reserved FROM ai_runs').get()).toEqual({ state: 'uncertain', reserved: 1000 })
})
test('native SSE deltas and terminal receipt, incomplete streams never settle', async () => {
  const a = await setup({ stream: true })
  await a.login()
  const r = await a.request('chat', a.turn())
  expect(r.headers.get('content-type')).toContain('ndjson')
  const frames = (await r.text())
    .trim()
    .split('\n')
    .map((v) => JSON.parse(v))
  expect(frames[0]).toEqual({ delta: 'One ' })
  expect(frames[1]).toEqual({ delta: 'two' })
  expect(frames[2].receipt.provider).toBe('june')
  await expect(
    completion(
      a.env,
      model,
      [],
      new AbortController().signal,
      () => {},
      (async () =>
        new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n', {
          headers: { 'content-type': 'text/event-stream' },
        })) as unknown as typeof fetch,
    ),
  ).rejects.toThrow('response_interrupted')
})
test('all twelve deterministic specialties retain provenance and reject forged evidence', async () => {
  for (const specialty of specialties) {
    const a = await setup()
    await a.login()
    const ctx = { ...a.ctx, mode: specialty, agent: 'template:' + specialty, data: {} as Record<string, unknown> }
    const { metrics } = await import('../src/lib/ai-contract')
    for (const cap of scopes[specialty])
      ctx.data[cap] = Object.fromEntries(metrics[cap].map((k) => [k, k.endsWith('Minor') ? '0' : 0]))
    const report = makeReport(
      {
        version: 1,
        id: 'report',
        agent: ctx.agent,
        tool: specialty,
        org: 'alpha',
        workspace: 'alpha',
        currency: 'USDC',
        ...ctx.period,
      },
      'browser_snapshot',
      ctx.asOf,
    )
    const input = { ...a.turn(), context: ctx, report }
    expect((await a.request('chat', input)).status).toBe(200)
    const snapshot = JSON.parse(a.outgoing[0].body.messages[1].content)
    expect(snapshot.report.source).toBe('browser_snapshot')
    expect(snapshot.report.tool).toBe(specialty)
    expect((await a.request('chat', { ...input, report: { ...report, source: 'server_verified' } })).status).toBe(422)
    expect(
      (await a.request('chat', { ...input, context: { ...ctx, data: { ...ctx.data, executePayment: {} } } })).status,
    ).toBe(400)
  }
})

test('only independently read receipts can enter verified projections; custom agents need server assignments', async () => {
  const a = await setup()
  await a.login()
  const input = a.turn()
  const req = () =>
    new Request(origin + '/api/copilot/chat', {
      method: 'POST',
      headers: { origin, cookie: a.getCookie(), 'x-gbos-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  const response = await nativeCopilot(req(), a.env, a.send, async (q) =>
    makeReport(q, 'server_verified', new Date().toISOString(), null),
  )
  const result = await response.json()
  expect(result.receipt.verifiedReport.source).toBe('server_verified')
  expect(result.receipt.verifiedReport.observedAt).toBeNull()
  expect(a.outgoing[0].body.messages[1].content).toContain('"serverVerified":{"source":"server_verified"')
  expect((await a.request('chat', { ...a.turn(), context: { ...a.ctx, agent: 'unassigned-agent' } })).status).toBe(403)
})
test('member access tokens cannot authorize another local workspace or change its policy', async () => {
  const a = await setup()
  await a.login()
  a.db.exec("UPDATE ai_members SET org='local',tenant='~e967d39b-9312-47e2-80d1-104540030ba5'")
  const input = a.turn()
  expect(
    (
      await a.request('chat', {
        ...input,
        context: { ...a.ctx, org: 'local', workspace: '~ef0bc55a-e799-4091-abca-a4ab1f729775' },
      })
    ).status,
  ).toBe(403)
  expect(
    (await a.request('settings', { workspace: 'another', model, routing: 'default', daily: 500000, monthly: 500000 }))
      .status,
  ).toBe(403)
  expect(a.outgoing).toHaveLength(0)
})
test('default-model policy changes require server authorization and cannot expand the pilot budget', async () => {
  const a = await setup()
  await a.login()
  expect(
    (await a.request('settings', { workspace: 'alpha', model, routing: 'default', daily: 500001, monthly: 500001 }))
      .status,
  ).toBe(422)
  expect(
    (
      await a.request('settings', {
        workspace: 'alpha',
        model: other,
        routing: 'economical',
        daily: 12000,
        monthly: 24000,
      })
    ).status,
  ).toBe(200)
  expect(await (await a.request('status')).json()).toMatchObject({
    defaultModel: other,
    routing: 'economical',
    daily: 12000,
    monthly: 24000,
  })
  const input = a.turn()
  expect((await (await a.request('chat', input)).json()).receipt.model).toBe(model)
  expect(
    (await (await a.request('chat', { ...a.turn(), context: { ...a.ctx, model: other } })).json()).receipt.model,
  ).toBe(other)
})
test('provider redirect or caller cancellation cannot become a completed generation', async () => {
  const a = await setup()
  await expect(
    catalogue(
      { ...a.env, JUNE_API_KEY: crypto.randomUUID() },
      (async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://example.invalid/' },
        })) as unknown as typeof fetch,
    ),
  ).rejects.toThrow('provider_unavailable')
  const controller = new AbortController()
  const transport = (async (_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) =>
      init.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError'))),
    )) as unknown as typeof fetch
  const started = completion(a.env, model, [], controller.signal, () => {}, transport)
  controller.abort()
  await expect(started).rejects.toThrow('Cancelled')
})
