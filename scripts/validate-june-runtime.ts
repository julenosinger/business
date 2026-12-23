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
let origin = 'https://abcdef12.global-business-os-746.pages.dev',
  model = 'fixture/local',
  secret = randomUUID() + randomUUID()
let providerCalls = 0
let reply = 'Synthetic integration response'
const runtime = (branch = 'work/ai-intelligence-2.2-june-cloudflare', pilot?:number) =>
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
      AI_PILOT_MAX_MICRO_USD: String(pilot ?? 0),
      AI_PILOT_MAX_REQUESTS: '2',
      JUNE_MODEL_POLICY: JSON.stringify({ [model]: 1000 }),
    },
    outboundService: (req:Request) => {
      assert.equal(req.headers.get('authorization'), 'Bearer synthetic-only')
      if (req.url === 'https://api.blockchain.info/ai/api/v1/models') return Response.json({ data: [{ id: model }] })
      assert.equal(req.url, 'https://api.blockchain.info/ai/api/v1/chat/completions')
      providerCalls++
      return Response.json({
        choices: [{ finish_reason:'stop',message: { content: reply } }],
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

  await worker.dispose()
  const branch = 'work/ai-intelligence-2.3d-june-cloudflare'
  worker = runtime(branch,2000)
  assert.equal(((await (await worker.dispatchFetch(origin+'/api/copilot/status')).json()) as JuneStatus).state,'local_reports_only')
  await worker.dispose()
  origin = 'https://isolated.estockmerge-ai-preview.pages.dev'
  worker = runtime(branch)
  const zeroLogin=await post('login',{secret})
  assert.match(zeroLogin.headers.get('set-cookie')??'',/Secure; HttpOnly; SameSite=Strict/)
  cookie=zeroLogin.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await post('chat',{...input,id:randomUUID()})).status,429)
  assert.equal(providerCalls,1)
  await worker.dispose()
  worker=runtime(branch,2000)
  const fresh=await worker.getD1Database('AI_DB')
  const migration=await readFile(new URL('../infra/ai-preview/002-proposals.sql',import.meta.url),'utf8')
  for(let pass=0;pass<2;pass++)for(const statement of migration.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))
    await fresh.prepare(statement).run()
  await fresh.prepare("UPDATE ai_members SET capabilities=? WHERE user_id='operator'").bind('["sales","inventory"]').run()
  await fresh.prepare("UPDATE ai_policy SET daily=2000,monthly=2000 WHERE tenant='fixture'").run()
  const action={kind:'customer',name:'Synthetic merchant',email:''}
  reply=JSON.stringify({version:1,action})
  const turn={...input,id:randomUUID(),message:'Prepare customer',context:{...ctx,agent:'general',mode:'general'},reviewPoint:{revision:8,generation:1}}
  const result=await post('chat',turn)
  assert.equal(result.status,200,await result.clone().text())
  assert.equal(providerCalls,2)
  const digest=createHash('sha256').update(JSON.stringify(action)).digest('hex')
  const auth={id:turn.id,conversation:turn.conversation,workspace:'fixture',org:'fixture',environment:'mainnet',point:turn.reviewPoint,digest}
  assert.equal((await post('authorize',auth)).status,403)
  await fresh.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(createHash('sha256').update(secret).digest('hex'),'customer').run()
  assert.equal((await post('authorize',auth)).status,200)
  assert.equal((await post('authorize',{...auth,commitDigest:digest})).status,200)
  assert.equal((await post('authorize',{...auth,commitDigest:digest})).status,200)
  assert.equal((await post('authorize',{...auth,commitDigest:'0'.repeat(64)})).status,409)
  for (const extra of [{org:'foreign'},{workspace:'foreign'},{digest:'0'.repeat(64)},{point:{...auth.point,revision:9}},{id:'forged'},{environment:'testnet'}])
    assert.equal((await post('authorize',{...auth,...extra})).status,403)
  assert.equal((await post('chat',{...turn,id:randomUUID()})).status,429)
  assert.equal(providerCalls,2)
  await fresh.prepare('DELETE FROM ai_action_grants').run()
  assert.equal((await post('authorize',auth)).status,403)
  await fresh.prepare('UPDATE ai_sessions SET expires=0').run()
  assert.equal((await post('authorize',auth)).status,401)
  console.log('2.3D disposable D1: shared project isolation, zero budget, migration replay, cumulative prior reservations, membership, scoped proposal, explicit grant, stale revision, revocation and expiration passed.')

} finally {
  await worker.dispose()
  await rm(scratch, { recursive: true, force: true })
}
