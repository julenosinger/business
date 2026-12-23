import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Database } from 'bun:sqlite'
import { checkStaging, initializeStaging, verifyVolume } from '../server/staging'
import { snapshot } from '../server/snapshot'
import { LedgerDb } from '../server/db'
import { createApi } from '../server/api'
import { SessionStore } from '../server/session'
import { sessionScope, loginUsers } from '../server/login'
import { stagingOrigin, stagingBackend, stagingOrganization as orgId } from '../src/lib/staging-realm'
import { forwardApi } from '../functions/api/[[path]]'
import type { AiDatabase } from '../server/edge/copilot'

const scratch: string[] = []
function prepare() {
  const dir = mkdtempSync(join(tmpdir(), 'staging-'))
  scratch.push(dir)
  const file = join(dir, 'staging.sqlite')
  initializeStaging(file)
  return file
}
afterEach(() => {
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true })
})
const token = crypto.randomUUID()
const secret = crypto.randomUUID()
const bridge = crypto.randomUUID() + crypto.randomUUID()
const users = loginUsers(undefined, JSON.stringify([{ id: 'tester', permissions: ['chat:write'], secret }]))
const release = 'a'.repeat(40)
test('Staging only accepts the isolated volume, synthetic identity and distinct bridge', () => {
  const path = prepare()
  const env = {
    GBOS_ORG_ID: orgId,
    GBOS_DB_PATH: path,
    GBOS_ALLOWED_ORIGIN: stagingOrigin,
    GBOS_RELEASE: release,
    GBOS_COOKIE_SECURE: '1',
    GBOS_API_TOKEN: token,
    GBOS_STAGING_KEY: bridge,
  }
  expect(() => checkStaging(env, users)).not.toThrow()
  for (const change of [
    { GBOS_ORG_ID: 'local' },
    { GBOS_ALLOWED_ORIGIN: 'https://estockmerge.com' },
    { GBOS_DB_PATH: ':memory:' },
    { GBOS_COOKIE_SECURE: '0' },
    { GBOS_API_TOKEN: secret },
    { GBOS_LOGIN_SECRET: secret },
    { JUNE_API_KEY: 'x' },
    { GBOS_AI_PROVIDER: 'june' },
    { GBOS_DEPOSITOR_MAINNET: 'x' },
    { GBOS_STAGING_KEY: token },
    { GBOS_RELEASE: 'unknown' },
  ])
    expect(() => checkStaging({ ...env, ...change }, users)).toThrow()
  expect(() => checkStaging(env, [])).toThrow()
  expect(() => checkStaging(env, [{ ...users[0], permissions: ['payments:write'] }])).toThrow()
  expect(() => initializeStaging(path)).toThrow()
})
test('Missing mount, foreign database, truncated file, out-of-order or future migration halt before backend boot', () => {
  const path = prepare()
  expect(() => verifyVolume(path + '-missing')).toThrow()
  const db = new Database(path)
  db.exec("INSERT INTO schema_migrations VALUES (10,'later')")
  expect(() => verifyVolume(path)).toThrow()
  db.exec('DELETE FROM schema_migrations WHERE version IN (10,4)')
  expect(() => verifyVolume(path)).toThrow()
  db.close()
  const other = prepare()
  const closed = new Database(other)
  closed.exec("UPDATE staging_identity SET org='foreign'")
  closed.close()
  expect(() => verifyVolume(other)).toThrow()
  writeFileSync(other, 'truncated')
  expect(() => verifyVolume(other)).toThrow()
})
test('File-backed journal survives rollback, restart, replay and restore without resurrecting revoked cookies', () => {
  const path = prepare()
  const scope = sessionScope(token, orgId, 'staging', users)
  const db = new LedgerDb(path)
  try {
    const login = new SessionStore(300000, db, scope).create(orgId, ['chat:write'], 'tester')
    const api = createApi(db, { orgId, token })
    const draft = {
      orgId,
      idempotencyKey: 'unique-1',
      type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'c1' },
      occurredAt: '2026-11-22T10:00:00.000Z',
      accountingDate: '2026-11-22',
      currency: 'USDC',
      amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'fixture', cashEntryId: 'c1' },
      confirmation: 'confirmed',
    } as const
    const auth = 'Bearer ' + token
    expect(api.postEvent(auth, draft).ok).toBe(true)
    const initial = api.getLedger(auth)
    expect(initial.journal).toHaveLength(1)
    expect(() =>
      db.db
        .transaction(() => {
          db.db.exec("UPDATE orgs SET ledger_json='{}'")
          throw Error('simulated abort')
        })
        .immediate(),
    ).toThrow()
    expect(api.getLedger(auth)).toEqual(initial)
    snapshot('backup', path, path + '.snapshot')
    expect(() => snapshot('backup', path, path + '.snapshot')).toThrow()
    for (const remaining of [[], [{ ...users[0], permissions: ['chat:write', 'ai:read:inventory'] }]]) {
      expect(
        new SessionStore(300000, db, sessionScope(token, orgId, 'staging', remaining)).validate(login.id),
      ).toBeNull()
    }
    new SessionStore(300000, db, scope).revoke(login.id)
    const dir = mkdtempSync(join(tmpdir(), 'restore-'))
    scratch.push(dir)
    const saved = join(dir, 'staging.sqlite')
    snapshot('restore', path + '.snapshot', saved)
    verifyVolume(saved)
    for (const f of [saved, path]) {
      const next = new LedgerDb(f)
      try {
        const reader = createApi(next, { orgId, token })
        expect(reader.getLedger(auth)).toEqual(initial)
        expect(reader.postEvent(auth, draft).ok).toBe(true)
        const replay = reader.getLedger(auth)
        expect(replay.audit.slice(0, -1)).toEqual(initial.audit)
        expect(replay.audit.at(-1)?.action).toBe('event.duplicate')
        expect({ ...replay, audit: initial.audit }).toEqual(initial)
        expect(next.db.query('SELECT COUNT(*) FROM events').values()).toEqual([[1]])
        expect(new SessionStore(300000, next, scope).validate(login.id)).toBeNull()
      } finally {
        next.close()
      }
    }
  } finally {
    db.close()
  }
})
test('Isolated Pages refuses alias drift, production or pilot bindings and raw client identity before relay', async () => {
  let calls = 0
  const send = async () => {
    calls++
    return Response.json({})
  }
  const env = {
    GBOS_STAGING_KEY: bridge,
    CF_PAGES_BRANCH: 'rc',
    CF_PAGES_COMMIT_SHA: release,
    GBOS_STAGING_BACKEND_ORIGIN: stagingBackend,
    AI_ENTERPRISE_ORIGIN: stagingOrigin,
    AI_ENTERPRISE_DB: {} as AiDatabase,
  }
  const req = (path: string, change = {}, headers = {}, origin = stagingOrigin) =>
    forwardApi({ env: { ...env, ...change }, request: new Request(origin + path, { headers }) }, send as typeof fetch)
  for (const origin of [
    'https://estockmerge.com',
    'https://rc.estockmerge-ai-preview.pages.dev',
    'http://rc.estockmerge-erp-staging.pages.dev',
    'https://other.estockmerge-erp-staging.pages.dev',
  ])
    expect((await req('/api/health', {}, {}, origin)).status).toBe(404)
  for (const change of [
    { GBOS_STAGING_BACKEND_ORIGIN: 'https://estockmerge.com' },
    { GBOS_BACKEND_ORIGIN: 'https://other.invalid' },
    { AI_DB: {} },
    { JUNE_API_KEY: 'blocked' },
    { AI_PILOT_SPEND: 'revoked' },
    { AI_ENTERPRISE_DB: undefined },
    { CF_PAGES_COMMIT_SHA: 'wrong' },
  ])
    expect((await req('/api/health', change)).status).toBe(503)
  for (const path of [
    '/api/ai/principal',
    '/api/ledger/events',
    '/api/ledger/settle',
    '/api/copilot/session',
    '/api/payment-intents',
  ])
    expect((await req(path)).status).toBe(404)
  expect((await req('/api/health', {}, { origin: 'https://evil.invalid' })).status).toBe(403)
  expect((await req('/api/health', {}, { cookie: 'gbos_session=a; gbos_session=b' })).status).toBe(401)
  expect(calls).toBe(0)
})
