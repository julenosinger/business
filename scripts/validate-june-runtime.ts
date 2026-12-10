/** Local workerd + D1 integration. No external HTTP, paid providers or deployed databases. */
import { build } from 'esbuild'
import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {AiDatabase} from '../server/edge/copilot'
import type {JuneStatus} from '../src/lib/june-contract'
interface LocalWorker {getD1Database(name:string):Promise<AiDatabase>; dispatchFetch(url:string,init?:RequestInit):Promise<Response>;dispose():Promise<void>}
const { Miniflare } = await import(process.env.MINIFLARE_MODULE || 'miniflare') as {Miniflare:new(options:Record<string,unknown>)=>LocalWorker}
const scratch = await mkdtemp(join(tmpdir(), 'estockmerge-copilot-'))
const bundle = await build({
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
const origin = 'https://abcdef12.global-business-os-746.pages.dev',
  model = 'fixture/local',
  secret = randomUUID() + randomUUID()
let providerCalls = 0
const runtime = (branch = 'work/ai-intelligence-2.2-june-cloudflare') =>
  new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: '2025-04-01',
    d1Databases: ['AI_DB'],
    d1Persist: scratch,
    bindings: {
      CF_PAGES_BRANCH: branch,
      CF_PAGES_COMMIT_SHA: 'test-release',
      AI_PREVIEW_ORIGIN: origin,
      GBOS_AI_PROVIDER: 'june',
      JUNE_API_KEY: 'synthetic-only',
      JUNE_DEFAULT_MODEL: model,
      JUNE_API_BASE_URL: 'https://api.blockchain.info/ai/api/v1',
      JUNE_MODEL_POLICY: JSON.stringify({ [model]: 1000 }),
    },
    outboundService: (req:Request) => {
      assert.equal(req.headers.get('authorization'), 'Bearer synthetic-only')
      if (req.url === 'https://api.blockchain.info/ai/api/v1/models') return Response.json({ data: [{ id: model }] })
      assert.equal(req.url, 'https://api.blockchain.info/ai/api/v1/chat/completions')
      providerCalls++
      return Response.json({
        choices: [{ message: { content: 'Synthetic integration response' } }],
        usage: { prompt_tokens: 24, completion_tokens: 4 },
      })
    },
  })
let worker = runtime()
let cookie = ''
const post = (path:string, b:unknown) =>
  worker.dispatchFetch(origin + '/api/copilot/' + path, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json', 'x-gbos-csrf': '1' },
    body: JSON.stringify(b),
  })
try {
  const db = await worker.getD1Database('AI_DB')
  const sql = await readFile(new URL('../infra/ai-preview/001-copilot.sql', import.meta.url), 'utf8')
  for (const statement of sql
    .replace(/^--.*$/gm, '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean))
    await db.prepare(statement).run()
  await db
    .prepare('INSERT INTO ai_members VALUES(?,?,?,?,?,1)')
    .bind(createHash('sha256').update(secret).digest('hex'), 'fixture', 'fixture', 'operator', '["inventory"]')
    .run()
  await db.prepare('INSERT INTO ai_policy VALUES(?,?,?,?,?)').bind('fixture', model, 'default', 1000, 1000).run()
  const login = await post('login', { secret })
  assert.equal(login.status, 200)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
  const ctx = {
    version: 2,
    org: 'fixture',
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
  const input = { message: 'Read inventory', context: ctx, id: randomUUID(), conversation: 'demo' }
  const other = { ...input, id: randomUUID() }
  const responses = await Promise.all([post('chat', input), post('chat', other)])
  const codes = responses.map((r) => r.status)
  assert.deepEqual([...codes].sort(), [200, 429])
  const accepted = codes[0] === 200 ? input : other
  assert.equal(providerCalls, 1)
  await worker.dispose()
  worker = runtime()
  const status = await (await worker.dispatchFetch(origin + '/api/copilot/status', { headers: { cookie } })).json() as JuneStatus
  assert.equal(status.authenticated, true)
  assert.equal(status.org, 'fixture')
  assert.equal(status.inputTokens, 24)
  assert.equal(status.reservedMonthly, 1000)
  const replay = await (await post('chat', accepted)).json() as {receipt:{id:string}}
  assert.equal(replay.receipt.id, accepted.id)
  assert.equal(providerCalls, 1)
  assert.equal((await post('logout', {})).status, 200)
  assert.equal((await post('chat', accepted)).status, 401)
  console.log(
    'workerd/D1: schema, HTTPS session, concurrent admission, one provider dispatch, persisted usage, restart, replay and logout verified. Provider fixture only.',
  )
  await worker.dispose()
  worker = runtime('work/ai-intelligence-2.3a-integration')
  const res = await worker.dispatchFetch(origin + '/api/copilot/status')
  assert.equal(res.status,200)
  assert.match(res.headers.get('content-type') ?? '',/application\/json/)
  assert.equal(res.headers.get('x-gbos-pages-release'),'test-release')
  assert.equal(((await res.json()) as JuneStatus).state,'local_reports_only')
  assert.equal((await post('chat',accepted)).status,503)
  assert.equal(providerCalls,1)
  console.log('Integration branch: JSON status 200, release header, local_reports_only and chat 503 with synthetic bindings.')

} finally {
  await worker.dispose()
  await rm(scratch, { recursive: true, force: true })
}
