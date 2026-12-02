import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../server/handler'
import { createApi } from '../server/api'
import { createChatApi } from '../server/chat'
import { SessionStore } from '../server/session'
import { LedgerDb } from '../server/db'
import { emptyLedger, postEvent } from '../src/lib/accounting/engine'
import { validReport, type ToolInput, type ToolReport } from '../src/lib/business-tools'
import { forwardApi } from '../functions/api/[[path]]'
import { runStoredTool } from '../server/business-tools'

const q: ToolInput = {
  version: 1,
  id: 'one',
  org: 'synthetic',
  workspace: 'synthetic',
  tool: 'accounting',
  agent: 'template:accounting',
  currency: 'USDC',
  from: '2026-12-01',
  to: '2026-12-02',
}
const at = '2026-12-01T12:00:00.000Z'
function launch(path: string) {
  const db = new LedgerDb(path),
    sessions = new SessionStore(60000, db, 'validation')
  const handle = createHandler({
    api: createApi(db, { orgId: q.org, token: 'synthetic-api' }),
    sessions,
    db,
    chat: createChatApi({ sessions, provider: null }),
    sessionMaxAge: 60,
    cookieSecure: false,
  })
  const http = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handle })
  const post = (payload: unknown, id = '', headers: Record<string, string> = {}) =>
    fetch(new URL('/api/ai/tools/run', http.url), {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1', cookie: 'gbos_session=' + id, ...headers },
    })
  return {
    post,
    db,
    sessions,
    stop: () => {
      http.stop(true)
      db.close()
    },
  }
}
test('real HTTP, stored ledger, principal isolation, replay after database reopen and revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-tools-')),
    path = join(dir, 'reports.sqlite')
  let host = launch(path)
  try {
    const session = host.sessions.create(q.org)
    const ledger = postEvent(
      emptyLedger(q.org),
      {
        type: 'adjustment',
        orgId: q.org,
        currency: 'USDC',
        amountMinor: '1120000',
        accountingDate: q.from,
        occurredAt: at,
        idempotencyKey: 'evidence-one',
        source: { module: 'adjustment', recordId: 'synthetic-doc' },
        confirmation: 'confirmed',
        environment: 'mainnet',
        payload: { reason: 'fixture', debit: 'cash', credit: 'opening' },
      },
      { now: at, actor: { id: 'fixture', kind: 'user', role: 'owner' } },
    )
    expect(ledger.ok).toBe(true)
    host.db.saveLedger(q.org, ledger.ledger, at)
    const responses = await Promise.all([host.post(q, session.id), host.post(q, session.id)])
    const a = (await responses[0].json()) as ToolReport,
      b = await responses[1].json()
    expect(responses.map((r) => r.status)).toEqual([200, 200])
    expect(validReport(a, q, 'server_verified')).toBe(true)
    expect(b).toEqual(a)
    expect(a.rows.find((x) => x.key === 'debit')).toMatchObject({
      value: '1120000',
      provenance: 'derived_from_verified_records',
      refs: [ledger.ledger.journal[0].id],
    })
    expect(a.observedAt).toBe(at)
    expect((await host.post({ ...q, to: q.from }, session.id)).status).toBe(409)
    expect(host.db.db.query('SELECT COUNT(*) AS n FROM ai_tool_receipts').get()).toEqual({ n: 1 })
    expect(host.db.loadLedger(q.org)).toEqual(ledger.ledger)
    host.stop()
    host = launch(path)
    expect(await (await host.post(q, session.id)).json()).toEqual(a)
    host.sessions.revoke(session.id)
    expect((await host.post(q, session.id)).status).toBe(401)
  } finally {
    host.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('least privilege, CSRF, origin, strict schema and explicit unavailable server datasets', async () => {
  const host = launch(':memory:')
  try {
    const member = host.sessions.create(q.org, ['chat:write', 'ai:read:inventory'], 'analyst')
    expect((await host.post(q, member.id)).status).toBe(403)
    const inv = { ...q, id: 'read', agent: 'template:inventory', tool: 'inventory' } as const
    expect((await host.post({ ...inv, agent: 'template:finance' }, member.id)).status).toBe(403)
    expect((await host.post({ ...inv, agent: 'browser-config-id' }, member.id)).status).toBe(403)
    expect((await host.post({ ...inv, workspace: 'other' }, member.id)).status).toBe(403)
    const expired = host.sessions.create(q.org, ['chat:write', 'ai:read:inventory'], 'expired-reader')
    host.db.db.query('UPDATE web_sessions SET expires_at=0 WHERE user_id=?').run('expired-reader')
    expect((await host.post(inv, expired.id)).status).toBe(401)
    const outsider = host.sessions.create('foreign')
    expect((await host.post(inv, outsider.id)).status).toBe(403)
    expect((await host.post(inv, member.id, { 'x-gbos-csrf': '' })).status).toBe(403)
    expect((await host.post(inv, member.id, { origin: 'https://other.example' })).status).toBe(403)
    expect((await host.post({ ...inv, data: { inventoryValue: '123' } }, member.id)).status).toBe(400)
    expect((await host.post({ ...inv, instructions: 'x'.repeat(2500) }, member.id)).status).toBe(413)
    const r = (await (await host.post(inv, member.id)).json()) as ToolReport
    expect(r.rows.every((x) => x.value === null && x.quality === 'unavailable')).toBe(true)
    const configured = { ...inv, id: 'registered', agent: 'inventory-reader' }
    const binding = JSON.stringify([
      {
        org: q.org,
        workspace: q.workspace,
        agent: configured.agent,
        tool: 'inventory',
        enabled: true,
        capabilities: ['inventory'],
      },
    ])
    expect(runStoredTool(host.db, member, configured, q.org, undefined, binding).input.agent).toBe(configured.agent)
    expect(() => runStoredTool(host.db, member, configured, q.org, undefined, binding.replace('true', 'false'))).toThrow()
    expect(host.db.loadLedger(q.org)).toBeNull()
    const localSession = host.sessions.create('local'),
      local = { ...q, org: 'local', workspace: '~' + crypto.randomUUID() }
    expect(() => runStoredTool(host.db, localSession, local, 'local')).toThrow()
    expect(() => runStoredTool(host.db, localSession, local, 'local', 'other')).toThrow()
    expect(runStoredTool(host.db, localSession, local, 'local', local.workspace).observedAt).toBeNull()
  } finally {
    host.stop()
  }
})
test('phase-specific Preview cannot fall back to a production upstream', async () => {
  let calls = 0
  const r = await forwardApi(
    {
      request: new Request('https://isolated.example/api/ai/tools/run'),
      env: {
        CF_PAGES_BRANCH: 'work/ai-intelligence-2.1-verified-business-tools',
        GBOS_BACKEND_ORIGIN: 'https://production.example',
        GBOS_AI2_PREVIEW_ORIGIN: 'https://previous.example',
      },
    },
    async () => {
      calls++
      return Response.json({})
    },
  )
  expect(r.status).toBe(503)
  expect((await r.json()).error).toBe('backend_not_configured')
  expect(calls).toBe(0)
})
