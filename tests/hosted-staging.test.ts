import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { createApi } from '../server/api'
import { LedgerDb } from '../server/db'
import { SessionStore } from '../server/session'
import { initializeStaging, checkHost, volume } from '../server/staging'
import { copyStage } from '../server/staging-copy'
import { stagingOrganization as orgId } from '../src/lib/staging-realm'

const rootDirs: string[] = []
afterEach(() => {
  for (const dir of rootDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const sha = 'b'.repeat(40)
const mount = '267 199 8:1 / /data rw,relatime - ext4 /dev/root rw'
const env = {
  GBOS_DEPLOYMENT: 'staging',
  GBOS_DB_PATH: volume,
  GBOS_RELEASE: sha,
  RENDER_GIT_COMMIT: sha,
  RENDER_EXTERNAL_HOSTNAME: 'estockmerge-bun-staging.onrender.com',
}
test('Dedicated host verifies release, volume, writable mount and assigned hostname independently of browser input', () => {
  expect(() => checkHost(env, mount)).not.toThrow()
  for (const bad of [
    '',
    mount.replace('rw,', 'ro,'),
    mount.replace('ext4', 'tmpfs'),
    mount.replace('/data', '/data-other'),
    mount + '\n' + mount,
  ])
    expect(() => checkHost(env, bad)).toThrow()
  for (const change of [
    { GBOS_DEPLOYMENT: 'production' },
    { GBOS_DB_PATH: ':memory:' },
    { RENDER_GIT_COMMIT: 'c'.repeat(40) },
    { RENDER_EXTERNAL_HOSTNAME: 'estockmerge.com' },
  ])
    expect(() => checkHost({ ...env, ...change }, mount)).toThrow()
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'stage-copy-'))
  rootDirs.push(dir)
  const path = join(dir, 'staging.sqlite')
  initializeStaging(path)
  return { dir, path }
}

test('Staging recovery preserves the ledger, checks trusted SHA and cannot replace newer stores or restore sessions', async () => {
  const { dir, path } = fixture()
  const db = new LedgerDb(path)
  const token = crypto.randomUUID(),
    auth = 'Bearer ' + token
  const api = createApi(db, { orgId, token })
  const draft = {
    orgId,
    idempotencyKey: 'reviewed-1',
    type: 'cashbook.income',
    source: { module: 'cashbook', recordId: 'c1' },
    occurredAt: '2026-11-22T10:00:00.000Z',
    accountingDate: '2026-11-22',
    currency: 'USDC',
    amountMinor: '100001',
    payload: { category: 'Outras receitas', description: 'fixture', cashEntryId: 'c1' },
    confirmation: 'confirmed',
  } as const
  try {
    expect(api.postEvent(auth, draft).ok).toBe(true)
    const login = new SessionStore(300000, db, 'test').create(orgId, ['chat:write'], 'tester')
    const initial = api.getLedger(auth)
    const backup = join(dir, 'backup'),
      file = join(backup, 'staging.sqlite')
    const saved = await copyStage('backup', path, backup)
    expect(saved.entries).toBe(1)
    expect(saved.events).toBe(1)
    expect(statSync(file).mode & 0o077).toBe(0)
    expect(statSync(backup).mode & 0o077).toBe(0)
    expect(
      api.postEvent(auth, {
        ...draft,
        idempotencyKey: 'reviewed-2',
        source: { ...draft.source, recordId: 'c2' },
        payload: { ...draft.payload, cashEntryId: 'c2' },
      }).ok,
    ).toBe(true)
    const target = join(dir, 'recovered')
    await expect(copyStage('restore', file, target, '0'.repeat(64))).rejects.toThrow('snapshot_unverified')
    await expect(copyStage('restore', file, dir, saved.sha256)).rejects.toThrow()
    const result = await copyStage('restore', file, target, saved.sha256)
    expect(result.ledgerHash).toBe(saved.ledgerHash)
    const replay = new LedgerDb(join(target, 'staging.sqlite'))
    try {
      const restored = createApi(replay, { token, orgId })
      expect(restored.getLedger(auth)).toEqual(initial)
      expect(restored.postEvent(auth, draft).duplicate).toBe(true)
      expect(restored.getLedger(auth).journal).toHaveLength(1)
      expect(new SessionStore(300000, replay, 'test').validate(login.id)).toBeNull()
    } finally {
      replay.close()
    }
    expect(api.getLedger(auth).journal).toHaveLength(2)
    writeFileSync(file + '-wal', 'interrupted')
    await expect(copyStage('restore', file, join(dir, 'foreign'), saved.sha256)).rejects.toThrow('snapshot_unverified')
  } finally {
    db.close()
  }
})

test('Staging snapshot refuses interrupted migrations and foreign financial stores', async () => {
  const { dir, path } = fixture()
  const db = new Database(path)
  try {
    db.exec('BEGIN IMMEDIATE; DELETE FROM schema_migrations WHERE version=9; ROLLBACK')
    expect((await copyStage('backup', path, join(dir, 'consistent'))).schema).toBe(9)
    db.exec("UPDATE staging_identity SET org='other'")
    await expect(copyStage('backup', path, join(dir, 'foreign'))).rejects.toThrow('invalid_staging_database')
    db.exec("UPDATE staging_identity SET org='estockmerge-staging';DELETE FROM schema_migrations WHERE version=9")
    await expect(copyStage('backup', path, join(dir, 'partial'))).rejects.toThrow()
    mkdirSync(join(dir, 'incomplete'))
    await expect(copyStage('restore', path, join(dir, 'incomplete'))).rejects.toThrow()
  } finally {
    db.close()
  }
})

test('Staging expiry and logout are final even across reopening and attempted renewal', () => {
  const { path } = fixture()
  const db = new LedgerDb(path)
  const sessions = new SessionStore(300000, db, 'ephemeral')
  const { id } = sessions.create(orgId, ['chat:write'], 'fixture')
  try {
    db.db.query('UPDATE web_sessions SET expires_at=?').run(Date.now() + 1000)
    expect(sessions.renew(id)!.expiresAt).toBeGreaterThan(Date.now() + 60000)
    db.db.query('UPDATE web_sessions SET expires_at=?').run(Date.now() - 1)
    expect(sessions.renew(id)).toBeNull()
  } finally {
    db.close()
  }
  const reopened = new LedgerDb(path)
  try {
    const fresh = new SessionStore(300000, reopened, 'ephemeral')
    expect(fresh.validate(id)).toBeNull()
    const next = fresh.create(orgId, ['chat:write'], 'fixture')
    fresh.revoke(next.id)
    expect(fresh.renew(next.id)).toBeNull()
  } finally {
    reopened.close()
  }
})
