import { verifyRoutes } from '../infra/erp-staging/verify.ts'
// Local only. A real Bun child and workerd + D1. All worker egress goes
// through the loopback adapter, including the release/realm probe.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
interface StageResponse extends Response {
  json(): Promise<{
    provider: string | null
    state: string
    source: string
    release: string
    sessionView: string
    authenticated: boolean
    workspace: string
    input: { tool: string; org: string }
  }>
}
interface LocalRuntime {
  dispatchFetch(url: string, options: RequestInit): Promise<StageResponse>
  getD1Database(
    name: string,
  ): Promise<{ prepare(sql: string): { run(): Promise<unknown>; first(name: string): Promise<number> } }>
  dispose(): Promise<void>
}
const { Miniflare } = (await import(process.env.MINIFLARE_MODULE || 'miniflare')) as {
  Miniflare: new (config: Record<string, unknown>) => LocalRuntime
}
const root = await mkdtemp(join(tmpdir(), 'erp-staging-'))
const release = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const paired = process.argv.includes('--preview-pair')
const backendRelease = paired ? 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3' : release
const cwd = paired ? join(root, 'backend') : process.cwd()
const origin = 'https://rc.estockmerge-erp-staging.pages.dev'
const backend = 'https://estockmerge-bun-staging.onrender.com'
const org = 'estockmerge-staging'
const random = () => randomBytes(32).toString('base64url')
const key = random(),
  secret = random(),
  token = random()
const user = {
  id: 'auditor',
  secret,
  permissions: ['chat:write', 'ai:read:ledger', 'ai:read:reconciliation', 'ai:approve:customer', 'ai:read:sales'],
}
const { specialties, capabilityKeys } = await import('../src/lib/ai-contract.ts')
const analyst = {
  id: 'analyst',
  secret: random(),
  permissions: ['chat:write', ...capabilityKeys.map((k) => 'ai:read:' + k)],
}
const env = {
  PATH: process.env.PATH,
  HOME: root,
  GBOS_STAGING_KEY: key,
  GBOS_ALLOWED_ORIGIN: origin,
  GBOS_DEPLOYMENT: 'staging',
  GBOS_API_TOKEN: token,
  GBOS_RELEASE: backendRelease,
  GBOS_ORG_ID: org,
  GBOS_COOKIE_SECURE: '1',
  GBOS_DB_PATH: join(root, 'staging.sqlite'),
  GBOS_LOGIN_USERS: JSON.stringify([user, analyst]),
  PORT: '0',
}
let child: import('node:child_process').ChildProcess,
  local = '',
  worker: LocalRuntime | undefined,
  http: import('node:http').Server | undefined
async function start() {
  const service = spawn('bun', ['server/index.ts'], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
  child = service
  const port = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Bun startup timeout')), 15000)
    service.once('exit', () => {
      clearTimeout(timer)
      reject(Error('Bun stopped'))
    })
    service.stdout.on('data', (b) => {
      const found = /"port":(\d+)/.exec(String(b))
      if (found) {
        clearTimeout(timer)
        resolve(found[1])
      }
    })
  })
  local = 'http://127.0.0.1:' + port
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit')
    child.kill('SIGKILL')
    await ended
  }
}
let rejectedEgress = 0
try {
  if (paired) {
    // Run the unmodified server from the live commit in a disposable directory.
    assert.equal(execFileSync('git', ['rev-parse', backendRelease + '^{tree}'], {encoding:'utf8'}).trim(),
      'd256a7385f342ab1519dfefa3d30ba0aa6386982')
    await mkdir(cwd)
    execFileSync('git', ['archive', '--output=' + join(root, 'source.tar'), backendRelease])
    execFileSync('tar', ['-xf', join(root, 'source.tar'), '-C', cwd])
    await symlink(join(process.cwd(), 'node_modules'), join(cwd, 'node_modules'), 'dir')
    execFileSync('node', ['infra/erp-preview/compile.mjs', root])
  }
  execFileSync('bun', ['server/staging.ts', 'init'], { cwd, env })
  await start()
  const { outputFiles } = await build({
    stdin: {
      contents:
        "import {onRequest} from './functions/api/[[path]].ts';export default {fetch:(request,env)=>onRequest({request,env})}",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    write: false,
    target: 'es2022',
  })
  const runtime = new Miniflare({
    modules: true,
    script: paired ? await readFile(join(root, '_worker.js'), 'utf8') : outputFiles[0].text,
    compatibilityDate: '2025-04-01',
    d1Databases: ['AI_ENTERPRISE_DB'],
    d1Persist: join(root, 'd1'),
    bindings: {
      CF_PAGES_BRANCH: 'rc',
      CF_PAGES_COMMIT_SHA: release,
      GBOS_STAGING_BACKEND_ORIGIN: backend,
      GBOS_STAGING_KEY: key,
      AI_ENTERPRISE_ORIGIN: origin,
    },
    outboundService: async (req: Request) => {
      const url = new URL(req.url)
      if (url.origin !== backend) {
        rejectedEgress++
        throw Error('nonlocal outbound')
      }
      const headers = new Headers(req.headers)
      for (const k of ['host', 'connection', 'content-length', 'transfer-encoding']) headers.delete(k)
      const res = await fetch(local + url.pathname + url.search, {
        method: req.method,
        headers,
        redirect: 'manual',
        body: req.method === 'POST' ? await req.arrayBuffer() : undefined,
      })
      return new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers })
    },
  })
  worker = runtime
  const db = await runtime.getD1Database('AI_ENTERPRISE_DB')
  const api = (path: string, body?: unknown, cookie = '', extra: Record<string, string> = {}) =>
    runtime.dispatchFetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', 'x-gbos-csrf': '1', cookie, ...extra },
      body: body ? JSON.stringify(body) : undefined,
    })
  assert.equal((await api('health')).status, 503)
  for (let i = 0; i < 2; i++)
    for (const name of [
      'ai-preview/001-copilot',
      'ai-preview/002-proposals',
      'ai-enterprise/001-realm',
      'erp-staging/003-stage',
    ]) {
      const input = await readFile('infra/' + name + '.sql', 'utf8')
      for (const sql of input
        .replace(/^--.*$/gm, '')
        .split(';')
        .filter((s) => s.trim()))
        await db.prepare(sql).run()
    }
  const monitor = await readFile('infra/erp-staging/observe.sql', 'utf8')
  assert.equal(await db.prepare(monitor).first('alarm'), 0)
  console.log('Local workerd contracts', release, backendRelease, (await verifyRoutes(release, api, paired)).evidence)
  assert.equal((await (await api('health')).json()).release, backendRelease)
  assert.equal((await api('ledger')).status, 401)
  assert.equal((await api('operations/status')).status, 401)
  assert.equal((await api('chat/status')).status, 200)
  assert.equal((await (await api('copilot/status')).json()).state, 'authentication_required')
  assert.equal((await fetch(local + '/api/chat/status')).status, 403)
  assert.equal((await api('auth/login', { secret }, '', { 'x-gbos-csrf': '' })).status, 403)
  assert.equal((await api('auth/login', { secret }, '', { origin: 'https://estockmerge.com' })).status, 403)
  const forged = await api('auth/login', { secret, org: 'other', owner: true }, '', { 'cf-connecting-ip': '192.0.2.70' })
  assert.equal(forged.status,400)
  assert.equal(forged.headers.has('set-cookie'),false)
  const login = async (prev = '', credential = secret) => {
    const r = await api('auth/login', { secret: credential }, prev)
    assert.equal(r.status, 200)
    const cookie = r.headers.get('set-cookie')
    assert.ok(cookie?.includes('HttpOnly') && cookie.endsWith('SameSite=Lax; Secure') && !cookie.includes('Domain='))
    return cookie!.split(';')[0]
  }
  const first = await login(),
    cookie = await login(first)
  const status = async (c: string) => (await api('copilot/status', null, c)).json()
  assert.equal((await status(first)).authenticated, false)
  const identity = await status(cookie)
  assert.equal(identity.authenticated, true)
  assert.equal(identity.workspace, org)
  assert.equal(identity.state, 'policy_required')
  const chat = await (await api('chat/status', null, cookie)).json()
  assert.equal(chat.authenticated, true)
  assert.equal(chat.provider, null)
  if (paired) assert.equal((chat.workspace as unknown as {renewSession: boolean}).renewSession, false)
  assert.equal((await api('ledger', null, cookie)).status, 403)
  assert.equal((await api('operations/status', null, cookie)).status, 403)
  assert.equal((await api('copilot/chat', { message: 'should never dispatch' }, cookie)).status, 403)
  assert.equal((await api('auth/renew', {}, cookie)).status, 200)
  const q = {
    version: 1,
    id: 'proof',
    workspace: org,
    org,
    agent: 'template:accounting',
    tool: 'accounting',
    currency: 'USDC',
    from: '2026-12-01',
    to: '2026-12-12',
  }
  const run = (body: unknown) => api('ai/tools/run', body, cookie)
  const results = await Promise.all([run(q), run(q)])
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  )
  const receipt = await results[0].json()
  assert.equal(receipt.source, 'server_verified')
  assert.deepEqual(await results[1].json(), receipt)
  assert.equal((await run({ ...q, to: '2026-12-13' })).status, 409)
  for (const delta of [
    { org: 'other' },
    { workspace: 'other' },
    { tool: 'payroll', agent: 'template:payroll' },
    { agent: 'template:inventory' },
  ])
    assert.equal((await run({ ...q, ...delta })).status, 403)
  assert.equal((await run({ ...q, owner: true, wallet: 'unverified' })).status, 400)
  const analystCookie = await login('', analyst.secret)
  assert.equal(specialties.length, 12)
  for (const tool of specialties) {
    const payload = { ...q, tool, agent: 'template:' + tool, id: 'agent-' + tool }
    const allowed = await api('ai/tools/run', payload, analystCookie)
    assert.equal(allowed.status, 200)
    const result = await allowed.json()
    assert.equal(result.source, 'server_verified')
    assert.equal(result.input.org, org)
    assert.equal(result.input.tool, tool)
    assert.equal((await api('ai/tools/run', { ...payload, workspace: 'other' }, analystCookie)).status, 403)
  }
  console.log('All 12 specialist templates verified over HTTP, foreign workspace refused.')
  const approval = { scope: org, kind: 'customer', digest: 'a'.repeat(64) }
  assert.equal((await api('ai/approve-local', approval, cookie)).status, 200)
  assert.equal((await api('ai/approve-local', { ...approval, kind: 'sale' }, cookie)).status, 403)
  console.log(
    'Bun HTTP + workerd + D1: health 200; anonymous chat status 200; protected ledger/jobs 401; authenticated enterprise status 200, spend closed; CSRF, actor, scope, receipts and grants passed.',
  )
  await stop()
  assert.ok((await api('health')).status >= 500)
  await start()
  assert.equal((await status(cookie)).sessionView, identity.sessionView)
  assert.deepEqual(await (await run(q)).json(), receipt)
  assert.equal((await api('auth/logout', {}, cookie)).status, 200)
  assert.equal((await status(cookie)).authenticated, false)
  const revoked = await login()
  await stop()
  env.GBOS_LOGIN_USERS = JSON.stringify([{ ...user, permissions: ['chat:write'] }])
  await start()
  assert.equal((await status(revoked)).authenticated, false)
  const restricted = await login()
  for (const tool of specialties) {
    assert.equal((await api('ai/tools/run', { ...q, tool, agent: 'template:' + tool }, restricted)).status, 403)
  }
  await stop()
  env.GBOS_LOGIN_USERS = JSON.stringify([user, analyst])
  await start()
  assert.equal((await status(cookie)).authenticated, false)
  assert.equal((await status(revoked)).authenticated, false)
  console.log('Hard restart on same SQLite volume, permission rotation, session and receipt recovery passed.')
  let browserClient = '192.0.2.60'
  http = createServer((req, res) => {
    void (async () => {
      try {
        const data: Buffer[] = []
        for await (const part of req) data.push(Buffer.from(part as Uint8Array))
        const headers: Record<string, string> = {}
        for (const k of ['origin', 'content-type', 'x-gbos-csrf', 'cookie'])
          if (typeof req.headers[k] === 'string') headers[k] = req.headers[k]
        headers['cf-connecting-ip'] = browserClient
        const reply = await runtime.dispatchFetch(origin + req.url, {
          method: req.method,
          headers,
          body: data.length ? Buffer.concat(data) : undefined,
        })
        res.writeHead(reply.status, Object.fromEntries(reply.headers))
        res.end(Buffer.from(await reply.arrayBuffer()))
      } catch {
        res.writeHead(500)
        res.end()
      }
    })()
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const browser = spawn('python', ['tests/browser/enterprise/staging.py'], { stdio: ['pipe', 'inherit', 'inherit'] })
  browser.stdin.end(JSON.stringify({ origin, port: (http.address() as import('node:net').AddressInfo).port, secret }))
  assert.equal((await once(browser, 'exit'))[0], 0)
  browserClient = '192.0.2.61'
  const interactive = spawn('python', ['tests/browser/enterprise/erp_login.py'], { stdio: ['pipe', 'inherit', 'inherit'] })
  interactive.stdin.end(JSON.stringify({ origin, port: (http.address() as import('node:net').AddressInfo).port, secret }))
  assert.equal((await once(interactive, 'exit'))[0], 0)
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM ai_runs').first('n'), 0)
  let limited = false
  for (let i = 0; i < 17; i++) {
    const result = await api('auth/login', { secret: 'wrong' }, '', { 'cf-connecting-ip': '192.0.2.25' })
    if (result.status === 429) {
      limited = true
      break
    }
    assert.equal(result.status, 401)
  }
  assert.ok(limited)
  assert.equal(await db.prepare(monitor).first('alarm'), 0)
  // Deliberate realm contamination on disposable D1 only. No provider calls.
  await db.prepare("INSERT INTO ai_policy VALUES('synthetic','fixture','default',0,0)").run()
  assert.equal(await db.prepare(monitor).first('alarm'), 1)
  assert.equal((await api('health')).status, 503)
  assert.equal(rejectedEgress, 0)
  console.log('Staging checks complete. No provider egress or billable reservations.')
} finally {
  http?.close()
  await worker?.dispose()
  await stop()
  await rm(root, { recursive: true, force: true })
}
