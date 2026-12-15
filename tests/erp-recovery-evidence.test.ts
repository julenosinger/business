import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initializeStaging } from '../server/staging'
import { LedgerDb } from '../server/db'
import { inspect } from '../infra/erp-certification/preflight'
import { verifyCapacity, verifyReceipt, verifyRestore } from '../infra/erp-certification/receipt'
import { validateEntry } from '../src/lib/accounting/engine'
import { stagingOrganization } from '../src/lib/staging-realm'
import { copyStage } from '../server/staging-copy'

async function fixture(run: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'cert23-'))
  try {
    await run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
test('Inspect a live, isolated WAL twice without altering counters, sessions or business state', () =>
  fixture(async (root) => {
    const path = join(root, 'staging.sqlite')
    expect(() => inspect(path, validateEntry)).toThrow()
    initializeStaging(path)
    const live = new LedgerDb(path)
    try {
      const before = live.db.query('PRAGMA data_version').values()
      const inspectHere = () => inspect(path, validateEntry)
      const first = inspectHere()
      expect(first.schema).toBe(9)
      expect(first.integrity).toBe('ok')
      expect(first.journal).toBe('wal')
      expect(inspectHere().financialHash).toBe(first.financialHash)
      expect(live.db.query('PRAGMA data_version').values()).toEqual(before)
      live.db
        .query('INSERT INTO audit(org_id,at,action,detail) VALUES (?,?,?,?)')
        .run(stagingOrganization, '2026-01-01', 'test', 'private-fixture')
      const after = inspectHere()
      expect(after.financialHash).not.toEqual(first.financialHash)
      expect(after.counts.audit).toBe(1)
      expect(JSON.stringify(after)).not.toContain('private-fixture')
      expect(after.sessions).toBe(first.sessions)
      chmodSync(path, 0o644)
      expect(inspectHere).toThrow()
      chmodSync(path, 0o600)
      live.db.exec("INSERT INTO schema_migrations VALUES (10,'test')")
      expect(inspectHere).toThrow()
    } finally {
      live.close()
    }
  }))

test('Read-only inspection refuses foreign organization and missing live sidecars', () =>
  fixture(async (root) => {
    const path = join(root, 'staging.sqlite')
    initializeStaging(path)
    const db = new LedgerDb(path)
    try {
      db.db.exec("UPDATE staging_identity SET org='other'")
      expect(() => inspect(path, validateEntry)).toThrow()
      db.db.query('UPDATE staging_identity SET org=?').run(stagingOrganization)
      expect(inspect(path, validateEntry).schema).toBe(9)
    } finally {
      db.close()
    }
    expect(() => inspect(path, validateEntry)).toThrow()
  }))

test('Recovery evidence compares the logical snapshot separately from the physical restore', () =>
  fixture(async (root) => {
    const path = join(root, 'staging.sqlite')
    initializeStaging(path)
    const snap = await copyStage('backup', path, join(root, 'independent'))
    const restored = await copyStage(
      'restore',
      join(root, 'independent', 'staging.sqlite'),
      join(root, 'fresh'),
      snap.sha256,
    )
    const summary = { ...restored, events: Number(restored.events), receipts: Number(restored.receipts) }
    const seal = {
      ...snap,
      events: Number(snap.events),
      receipts: Number(snap.receipts),
      release: '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b',
      ciphertext: 'a'.repeat(64),
    }
    expect(verifyRestore(seal, summary).journal).toEqual('logical-match')
    for (const field of ['entries', 'events', 'receipts', 'ledgerHash', 'mode', 'schema', 'sha256'])
      expect(() => verifyRestore(seal, { ...summary, [field]: 'wrong' })).toThrow()
  }))

test('Operational caps include hidden versions, rotation headroom and both providers', () => {
  const limit = 100_000_000
  expect(() => verifyCapacity(limit * 11, 11, limit, limit, limit)).not.toThrow()
  for (const params of [
    [0, 12, 1, 2, 2],
    [limit * 11 + 1, 11, limit, limit, limit],
    [0, 0, limit + 1, 2 * limit, 2 * limit],
    [0, 0, 1, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 0, 1, NaN, 2],
    [0, 0, 0, 2, 2],
    [-1, 0, 1, 1, 1],
  ])
    expect(() => verifyCapacity(...(params as [number, number, number, number, number]))).toThrow()
})

test('Restricted object version, length, seal, private controls and weekly lock are all required', () =>
  fixture(async (root) => {
    // Synthetic B2 response, not a remote recovery or a cryptographic age round trip.
    const data = 'sample bytes'
    const file = join(root, 'sample')
    writeFileSync(file, data)
    const day = 86400000,
      stamp = Date.parse('2026-11-30T00:00:00.000Z'),
      utc = new Date(stamp).toISOString()
    const scope = { bucketId: 'isolated', accountId: 'owner' }
    const seal = {
      release: '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b',
      mode: 'backup',
      schema: 9,
      entries: 1,
      events: 1,
      receipts: 0,
      ledgerHash: 'c'.repeat(64),
      sha256: 'a'.repeat(64),
      ciphertext: createHash('sha256').update(data).digest('hex'),
    }
    const pin = { ...scope, fileId: 'verified-id', slot: 'weekly' as const, utc, seal }
    const bucket = {
      ...scope,
      bucketType: 'allPrivate',
      bucketName: 'estockmerge-erp-staging-vault-8fb5301',
      lifecycleRules: [],
      corsRules: [],
      fileLockConfiguration: {
        isClientAuthorizedToRead: true,
        value: {
          isFileLockEnabled: true,
          defaultRetention: { mode: 'governance', period: { duration: 7, unit: 'days' } },
        },
      },
    }
    const info = {
      ...scope,
      fileId: pin.fileId,
      fileName: 'staging/sqlite/' + seal.release + '/' + utc + '/weekly/staging.sqlite.age',
      action: 'upload',
      contentLength: data.length,
      uploadTimestamp: stamp,
      fileRetention: {
        isClientAuthorizedToRead: true,
        value: { mode: 'governance', retainUntilTimestamp: stamp + day * 28 },
      },
    }
    const at = stamp + 1
    expect((await verifyReceipt(pin, bucket, info, file, at)).bytes).toBe(data.length)
    const daily = {
      ...info,
      fileName: info.fileName.replace('/weekly/', '/daily/'),
      fileRetention: {
        isClientAuthorizedToRead: true,
        value: { mode: 'governance', retainUntilTimestamp: stamp + day * 7 },
      },
    }
    expect((await verifyReceipt({ ...pin, slot: 'daily' }, bucket, daily, file, at)).slot).toBe('daily')
    for (const bad of [
      { fileId: 'newest' },
      { bucketId: 'pilot' },
      { accountId: 'not-owner' },
      { action: 'hide' },
      { contentLength: 1 },
      { fileName: daily.fileName },
      { fileRetention: daily.fileRetention },
      { fileRetention: { ...info.fileRetention, isClientAuthorizedToRead: false } },
    ])
      await expect(verifyReceipt(pin, bucket, { ...info, ...bad }, file, at)).rejects.toThrow()
    for (const bad of [
      { bucketType: 'allPublic' },
      { lifecycleRules: [{}] },
      { corsRules: [{}] },
      { bucketName: 'other' },
      { fileLockConfiguration: { ...bucket.fileLockConfiguration, isClientAuthorizedToRead: false } },
    ])
      await expect(verifyReceipt(pin, { ...bucket, ...bad }, info, file, at)).rejects.toThrow()
    await expect(verifyReceipt(pin, bucket, info, file, stamp + day * 28)).rejects.toThrow()
    writeFileSync(file, data.toUpperCase())
    await expect(verifyReceipt(pin, bucket, info, file, at)).rejects.toThrow()
  }))
