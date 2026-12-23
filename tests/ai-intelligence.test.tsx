import { beforeEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { createChatApi } from '../server/chat'
import { SessionStore } from '../server/session'
import { ForbiddenError } from '../server/api'
import { loginUsers } from '../server/login'
import { type AiMessage } from '../server/ai'
import { capabilityKeys, providers, scopes, validAnalysis } from '../src/lib/ai-contract'
try {
  GlobalRegistrator.register()
} catch {
  /* DOM already installed */
}
const { operationsCatalog, specialtyIcon } = await import('../src/components/agents/catalog')
const { Markdown } = await import('../src/components/chat/Markdown')
const { draftAgent, saveAgent, readAgents, duplicateAgent, deleteAgent, migrateAgents, canAnalyze } =
  await import('../src/lib/agent-workspace')
const { aiWorkspaceScope, captureLegacyOwner, legacyAvailable, workspaceKey } = await import('../src/lib/ai-storage')
const { chatWorkspace, migrateChats, configureChatTransport } = await import('../src/lib/chat')
const { emptyData } = await import('../src/lib/store')
const { analysisContext } = await import('../src/lib/agent-context')
const question = 'Review the selected indicators'
const org = 'demo'
function sample() {
  const d = emptyData()
  d.ledger.orgId = org
  d.products.push({
    id: 'product',
    sku: 'private-SKU',
    name: 'private product name',
    category: 'demo',
    unit: 'ea',
    costCurrency: 'USDC', cost: 0.1,
    price: 0.2,
    stock: 1,
    minStock: 2,
    environment: 'mainnet',
  })
  return d
}
const selection = {
  mode: 'inventory',
  agent: 'template:inventory',
  instructions: '',
  provider: 'default',
  model: '',
} as const
function receipt(org: string) {
  return {
    id: crypto.randomUUID(),
    org,
    agent: 'template:inventory',
    at: new Date().toISOString(),
    model: 'fixture',
    provider: 'openai',
    capabilities: ['inventory' as const],
  }
}
const context = () => analysisContext(sample(), selection, ['inventory'])
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  configureChatTransport(null)
})

test('twelve unique template definitions have distinct icons, descriptions and read scopes', () => {
  const templates = operationsCatalog()
  expect(templates).toHaveLength(12)
  expect(new Set(templates.map((t) => renderToStaticMarkup(specialtyIcon(t.specialty)))).size).toBe(12)
  for (const t of templates) {
    expect(t.description.length).toBeGreaterThan(12)
    expect(scopes[t.specialty].length).toBeGreaterThan(0)
  }
  expect(providers.deepseek).toBe('planned')
  expect(providers.gemini).toBe('planned')
})
test('create, edit, pause, duplicate and delete preserve workspace boundaries and refuse stale saves', () => {
  const a = draftAgent('inventory', 'Planner')
  saveAgent(org, a)
  const active = { ...a, status: 'active' as const }
  saveAgent(org, active, a)
  expect(() => saveAgent(org, { ...a, name: 'stale' }, a)).toThrow('stale_configuration')
  const copy = duplicateAgent(org, active, 'Copy')
  expect(copy.status).toBe('paused')
  expect(copy.id).not.toBe(a.id)
  expect(readAgents('other')).toEqual([])
  expect(() => deleteAgent('other', copy)).toThrow()
  deleteAgent(org, active)
  expect(readAgents(org)).toEqual([copy])
})
test('configuration state cannot grant runtime, organization, model or data access', () => {
  const a = { ...draftAgent('inventory', 'Planner'), status: 'active' as const }
  const ready = {
    kind: 'ready' as const,
    org,
    provider: 'openai',
    model: 'fixture',
    capabilities: ['inventory' as const],
    verifiedAt: null,
  }
  expect(canAnalyze({ kind: 'unavailable' }, org, a)).toBe(false)
  expect(canAnalyze(ready, 'other', a)).toBe(false)
  expect(canAnalyze(ready, org, { ...a, status: 'paused' })).toBe(false)
  expect(canAnalyze(ready, org, { ...a, provider: 'anthropic' })).toBe(false)
  expect(canAnalyze(ready, org, { ...a, model: 'different' })).toBe(false)
  expect(canAnalyze(ready, org, { ...a, capabilities: ['payroll'] })).toBe(false)
  expect(canAnalyze(ready, org, a)).toBe(true)
})
test('explicit legacy copy binds the original workspace, preserves IDs/bytes and never resurrects deleted records', () => {
  const legacy = [
    {
      id: 'old',
      name: 'Existing',
      specialty: 'sales',
      description: 'Sales review',
      createdAt: '2026-12-01',
      status: 'paused',
    },
  ]
  const original = JSON.stringify(legacy)
  localStorage.setItem('gbos:v1', JSON.stringify(sample()))
  localStorage.setItem('gbos:agents', original)
  const conversation = {
    id: 'before',
    title: 'Stored conversation',
    createdAt: '2026-12-01',
    messages: [{ id: 'm', role: 'user', at: '2026-12-01', text: 'Prior question' }],
  }
  localStorage.setItem('gbos:chat', JSON.stringify([conversation]))
  captureLegacyOwner()
  expect(legacyAvailable('other', 'agents')).toBe(false)
  migrateAgents('other')
  expect(readAgents('other')).toHaveLength(0)
  migrateAgents(org)
  migrateChats(org)
  const a = readAgents(org)[0]!
  expect(a.id).toBe('old')
  expect(a.capabilities).toEqual(['sales'])
  deleteAgent(org, a)
  migrateAgents(org)
  expect(readAgents(org)).toHaveLength(0)
  expect(localStorage.getItem('gbos:agents')).toBe(original)
  expect(chatWorkspace(org).snapshot().conversations).toContainEqual(conversation)
  expect(chatWorkspace('other').snapshot().conversations).toHaveLength(0)
})
test('malformed or unknown-version storage remains recoverable without overwrites', () => {
  localStorage.setItem('gbos:agents', '[{}]')
  localStorage.setItem('gbos:v1', JSON.stringify(sample()))
  captureLegacyOwner()
  expect(() => migrateAgents(org)).toThrow('invalid_legacy')
  expect(localStorage.getItem('gbos:agents')).toBe('[{}]')
  const key = workspaceKey(org) + 'agents:broken'
  localStorage.setItem(key, '{"version":9}')
  expect(() => saveAgent(org, draftAgent('sales', 'Example'))).toThrow('invalid_workspace')
  expect(localStorage.getItem(key)).toBe('{"version":9}')
})
test('a tenant restores only its messages; late completions stay attached to the originating agent', async () => {
  const a = chatWorkspace('source'),
    b = chatWorkspace('other-chat')
  let finish!: () => void
  configureChatTransport(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, text: 'Fixture result', receipt: receipt('source') })
      }),
  )
  a.actions.send(question, { ...context(), org: 'source' })
  b.actions.send(question, { ...context(), org: 'source' })
  a.actions.newConversation()
  finish()
  await Bun.sleep(0)
  expect(a.snapshot().conversations[0]?.agent).toBe('template:inventory')
  expect(a.snapshot().conversations[0]?.messages.at(-1)?.status).toBe('done')
  expect(b.snapshot().conversations).toHaveLength(0)
})
test('recoverable failures can retry the exact earlier question without duplicating turns', async () => {
  const s = chatWorkspace('retry')
  const ctx = { ...context(), org: 'retry' }
  configureChatTransport(async () => ({ ok: false, error: 'provider_error' }))
  s.actions.send(question, ctx)
  await Bun.sleep(0)
  const id = s.snapshot().conversations[0]!.messages[1]!.id
  configureChatTransport(async () => ({ ok: true, text: 'Fixture retry', receipt: receipt('retry') }))
  s.actions.send('Different question', ctx, id)
  await Bun.sleep(0)
  expect(s.snapshot().conversations[0]!.messages[1]!.status).toBe('error')
  s.actions.send(question, ctx, id)
  await Bun.sleep(0)
  expect(s.snapshot().conversations[0]!.messages.map((m) => m.text)).toEqual([question, 'Fixture retry'])
})
test('all twelve read contracts return supported metric shapes; only permitted aggregates leave the store', () => {
  const data = sample(),
    before = JSON.stringify(data)
  const ctx = analysisContext(data, { ...selection, mode: 'general', agent: 'general' }, capabilityKeys)
  expect(validAnalysis(ctx)).toBe(true)
  expect(ctx.data.inventory).toEqual({ products: 1, belowMinimum: 1, inventoryValueMinor: '100000' })
  expect(ctx.data.cashFlow?.journalInflowMinor).toBe('0')
  expect(JSON.stringify(ctx)).not.toContain('private')
  expect(JSON.stringify(data)).toBe(before)
  expect(validAnalysis({ ...ctx, environment: 'testnet' })).toBe(false)
  expect(validAnalysis({ ...ctx, source: 'server_verified' })).toBe(false)
  expect(validAnalysis({ ...context(), data: { payroll: { openSalaryObligations: 2 } } })).toBe(false)
  expect(validAnalysis({ ...context(), data: { inventory: { products: 1, belowMinimum: 1, name: 'private' } } })).toBe(false)
})
test('server enforces organization, explicit read grants, provider preference and untrusted context boundaries', async () => {
  const sessions = new SessionStore()
  const user = sessions.create(org, ['chat:write', 'ai:read:inventory'], 'analyst')
  const other = sessions.create('other', ['chat:write'], 'owner')
  const limited = sessions.create(org, ['chat:write'], 'reviewer')
  let messages: AiMessage[] = []
  const api = createChatApi({
    sessions,
    provider: {
      id: 'openai',
      model: 'fixture',
      generate: async (input) => {
        messages = input
        return 'Fixture result'
      },
    },
  })
  const ctx = { ...context(), instructions: 'Private style preference' }
  const request = { message: question, context: ctx }
  await expect(api.chat(other.id, request)).rejects.toThrow(ForbiddenError)
  await expect(api.chat(limited.id, request)).rejects.toThrow(ForbiddenError)
  expect(await api.chat(user.id, { ...request, context: { ...ctx, model: 'different' } })).toEqual({
    ok: false,
    error: 'provider_mismatch',
  })
  expect(await api.chat(user.id, { ...request, context: { ...ctx, instructions: 'GBOS_LOGIN_SECRET=demo' } })).toEqual({
    ok: false,
    error: 'sensitive_input',
  })
  expect(messages).toHaveLength(0)
  expect(api.status(user.id, true).workspace?.verifiedAt).toBeNull()
  const response = await api.chat(user.id, request)
  expect(response).toMatchObject({
    ok: true,
    text: 'Fixture result',
    receipt: { org, agent: ctx.agent, capabilities: ['inventory'] },
  })
  expect(messages[0]!.role).toBe('system')
  expect(messages[0]!.content).not.toContain(ctx.instructions)
  expect(messages[1]!.role).toBe('user')
  expect(messages[1]!.content).toContain(ctx.instructions)
  expect(messages[1]!.content).not.toContain('private product name')
  expect(api.status(user.id, true).workspace?.verifiedAt).toBeTruthy()
  expect(api.status(other.id, true).workspace?.verifiedAt).toBeNull()
  expect(api.status(undefined, true).workspace).toBeUndefined()
  expect(
    loginUsers(
      undefined,
      JSON.stringify([{ id: 'analyst', secret: 'synthetic-long-login', permissions: ['chat:write', 'ai:read:inventory'] }]),
    ),
  ).toHaveLength(1)
})
test('no provider returns only unavailability and no execution receipt', async () => {
  const sessions = new SessionStore(),
    user = sessions.create(org)
  const api = createChatApi({ sessions, provider: null })
  expect(await api.chat(user.id, { message: question, context: context() })).toMatchObject({ ok: true, unavailable: true })
  expect(api.status(user.id, true).workspace?.verifiedAt).toBeNull()
})
test('Markdown renders text, emphasis, lists and code; model HTML and images stay inert', () => {
  const html = renderToStaticMarkup(
    createElement(Markdown, { text: '# Summary\n- **USDC**\n- <b>literal</b>\n```\n<img src="example">\n```' }),
  )
  expect(html).toContain('<strong>USDC</strong>')
  expect(html).toContain('<ul')
  expect(html).toContain('<pre')
  expect(html).toContain('&lt;b&gt;literal&lt;/b&gt;')
  expect(html).not.toContain('<img')
})

test('a mismatched server receipt cannot mark a configured chat execution complete', async () => {
  const store = chatWorkspace('receipt-check'),
    ctx = { ...context(), org: 'receipt-check' }
  configureChatTransport(async () => ({ ok: true, text: 'Wrong scope', receipt: receipt('another-scope') }))
  store.actions.send(question, ctx)
  await Bun.sleep(0)
  expect(store.snapshot().conversations[0]!.messages.at(-1)?.status).toBe('error')
  expect(store.snapshot().conversations[0]!.messages.at(-1)?.text).not.toBe('Wrong scope')
})

test('historical local ledgers with different company names do not share configurations or conversations', () => {
  const first = aiWorkspaceScope('local', 'First business'),
    second = aiWorkspaceScope('local', 'Second business')
  expect(first).not.toBe(second)
  saveAgent(first, draftAgent('sales', 'First planner'))
  expect(readAgents(second)).toEqual([])
  expect(chatWorkspace(first, 'local')).not.toBe(chatWorkspace(second, 'local'))
  expect(aiWorkspaceScope('persistent-org', 'Renamed business')).toBe('persistent-org')
})

test('read-only sales and results preserve sub-cent USDC and the approved report projection', () => {
  const d = sample()
  d.settings.currency = 'USDC'
  d.sales.push({
    id: 'synthetic',
    currency: 'USDC',
    date: '2026-12-02',
    customerName: 'excluded name',
    items: [],
    total: 0.005,
    cogs: 0.002,
    method: 'usdc',
    environment: 'mainnet',
  })
  const ctx = analysisContext(
    d,
    { ...selection, agent: 'general', mode: 'general' },
    ['sales', 'intelligence'],
    new Date('2026-12-02T15:00:00Z'),
  )
  expect(validAnalysis(ctx)).toBe(true)
  expect(ctx.data.sales?.salesRevenueMinor).toBe('5000')
  expect(ctx.data.intelligence?.reportGrossProfitMinor).toBe('3000')
  expect(ctx.data.intelligence?.reportNetResultMinor).toBe('3000')
  expect(JSON.stringify(ctx)).not.toContain('excluded name')
})
