// Everything, including the production hostname, is intercepted inside workerd.
// A separate disposable D1 exercises the enterprise-only SQL admission path.
import { strict as assert } from 'node:assert'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
interface Statement {
  bind(...params: (string | number)[]): Statement
  run(): Promise<unknown>
  first(name: string): Promise<number | null>
}
interface LocalWorker {
  dispose(): Promise<void>
  getD1Database(name: string): Promise<{ prepare(query: string): Statement }>
  dispatchFetch(url: string, init: RequestInit): Promise<Response>
}
const { Miniflare } = (await import(process.env.MINIFLARE_MODULE || 'miniflare')) as {
  Miniflare: new (config: Record<string, unknown>) => LocalWorker
}
const origin = 'https://estockmerge.com',
  model = 'openai/gpt-6-luna'
const scratch = await mkdtemp(join(tmpdir(), 'erp-release-'))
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
let sends = 0,
  revoked = false
const cookie = 'gbos_session=' + 'a'.repeat(43)
const runtime = new Miniflare({
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: '2025-04-01',
  d1Databases: ['AI_ENTERPRISE_DB'],
  d1Persist: scratch,
  bindings: {
    CF_PAGES_BRANCH: 'main',
    AI_ENTERPRISE_ORIGIN: origin,
    GBOS_BACKEND_ORIGIN: 'https://erp.invalid',
    GBOS_AI_PROVIDER: 'june',
    JUNE_API_KEY: 'fixture-only',
    JUNE_API_BASE_URL: 'https://api.blockchain.info/ai/api/v1',
    JUNE_DEFAULT_MODEL: model,
    JUNE_MODEL_POLICY: JSON.stringify({ [model]: 10000 }),
    AI_CATALOGUE_FREE: '1',
  },
  outboundService: (req: Request) => {
    if (req.url === 'https://erp.invalid/api/ai/principal') {
      assert.equal(req.headers.get('cookie'), cookie)
      assert.equal(req.headers.get('authorization'), null)
      if (revoked) return Response.json({}, { status: 401 })
      return Response.json({
        user: 'u',
        org: 'acme',
        workspace: 'acme',
        deployment: 'production',
        expires: Date.now() + 600000,
        capabilities: [],
        actions: [],
      })
    }
    assert.equal(req.headers.get('cookie'), null)
    if (req.url === 'https://api.blockchain.info/ai/api/v1/models') return Response.json({ data: [{ id: model }] })
    assert.equal(req.url, 'https://api.blockchain.info/ai/api/v1/chat/completions')
    sends++
    return Response.json({
      choices: [{ message: { content: 'Fixture' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 3 },
    })
  },
})
try {
  const db = await runtime.getD1Database('AI_ENTERPRISE_DB')
  for (const name of ['ai-preview/001-copilot', 'ai-preview/002-proposals', 'ai-enterprise/001-realm']) {
    const sql = await readFile('infra/' + name + '.sql', 'utf8')
    for (const query of sql
      .replace(/^--.*$/gm, '')
      .split(';')
      .filter((q) => q.trim()))
      await db.prepare(query).run()
  }
  const status = async (): Promise<{ state: string }> =>
    (await runtime.dispatchFetch(origin + '/api/copilot/status', { headers: { cookie } })).json() as Promise<{
      state: string
    }>
  assert.equal((await status()).state, 'policy_required')
  await db
    .prepare('INSERT INTO ai_enterprise_realm VALUES (1,?,?,?,?,?)')
    .bind('acme', origin, 50000, 10000, Date.now() + 600000)
    .run()
  await db.prepare('INSERT INTO ai_policy VALUES (?,?,?,?,?)').bind('acme', model, 'default', 30000, 50000).run()
  assert.equal((await status()).state, 'available')
  const chat = (id: string) =>
    runtime.dispatchFetch(origin + '/api/copilot/chat', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json', 'x-gbos-csrf': '1' },
      body: JSON.stringify({
        message: 'hi',
        conversation: id,
        id,
        context: {
          version: 2,
          org: 'acme',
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
        },
      }),
    })
  const replies = await Promise.all(['a', 'b'].map(chat))
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 429])
  const winner = (await replies.find((r) => r.ok)!.json()) as { receipt: { id: string } }
  assert.equal((await chat(winner.receipt.id)).status, 200)
  assert.equal((await status()).state, 'budget_exhausted')
  assert.equal(sends, 1)
  revoked = true
  assert.equal((await chat(winner.receipt.id)).status, 401)
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM ai_members').first('n'), 0)
  assert.equal(await db.prepare('SELECT SUM(reserved) n FROM ai_runs').first('n'), 10000)
  console.log(
    'Enterprise workerd + D1 disposable: deny by default, concurrent user cap, replay, revocation. Synthetic identity and provider. No outbound requests.',
  )
} finally {
  await runtime.dispose()
  await rm(scratch, { recursive: true, force: true })
}
