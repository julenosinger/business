import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createHash } from 'node:crypto'
import { retentionStatus, type Inventory } from '../infra/real-recovery/retention'
import { compare, verify } from '../infra/real-recovery/conferir.mjs'
import { readPreservationHead } from '../src/lib/erp-persistence'
import { preparePreservation } from '../src/lib/preservation'
import type { Submission } from '../src/lib/gateway-submission'
GlobalRegistrator.register()
const { emptyData, hydrateStore } = await import('../src/lib/store')
const { parseBackup } = await import('../src/lib/backup')
const { postEvent } = await import('../src/lib/accounting/engine')
const hash = (body: string) => createHash('sha256').update(body).digest('hex')
const origin = 'https://preserve.invalid'

function fixture() {
  const d = emptyData()
  const now = '2026-12-17T20:00:00.000Z'
  d.settings.company = 'Synthetic'
  for (const n of ['2', '1']) {
    const result = postEvent(
      d.ledger,
      {
        orgId: 'local',
        idempotencyKey: 'original-' + n,
        type: 'cashbook.income',
        source: { module: 'cashbook', recordId: n },
        occurredAt: now,
        accountingDate: now.slice(0, 10),
        currency: 'USDC',
        amountMinor: '364',
        confirmation: 'confirmed',
        environment: 'mainnet',
        payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: n },
      },
      { now, actor: { id: 'u', kind: 'user' } },
    )
    if (!result.ok) throw Error('fixture')
    d.ledger = result.ledger
  }
  const h = { revision: 5, generation: 2, legacy: null as null | string, data: d }
  const workspace = JSON.stringify(['local', d.settings.company])
  const receipt = {
    key: 'gbos:submitted:v1:' + encodeURIComponent(workspace) + ':mainnet:a',
    network: 'mainnet',
    workspace,
    at: now,
    op: { kind: 'spend', chain: 'arc', amount: '0.25', transferId: 'unconfirmed' },
  } as Submission
  const source = { read: () => Promise.resolve(structuredClone(h)), pending: () => [receipt], origin }
  return { h, d, receipt, source }
}

test('Read-only preservation does not initialize a database, hydrate an empty Store or invoke restore', () => {
  expect(readPreservationHead).toThrow('erp_not_open')
})

test('Order, raw minor amounts, evidence and idempotency survive independent verification, no active import', async () => {
  const { d, source } = fixture()
  const before = JSON.stringify(d)
  const v = await preparePreservation(d, source)
  const independent = verify(Buffer.from(v.file), v.digest)
  expect(JSON.stringify(independent.data)).toEqual(before)
  expect(independent.summary.balancedEntries).toBe(2)
  expect(independent.summary.pendingReceipts).toBe(1)
  expect(independent.data.ledger.events.map((e: { idempotencyKey: string }) => e.idempotencyKey)).toEqual([
    'original-2',
    'original-1',
  ])
  expect(independent.data.ledger.journal[0].lines[0].amountMinor).toBe('364')
  expect(independent.rows).toEqual(v.manifest.rows)
  expect(independent.rows.find((r: { path: string }) => r.path === 'products').count).toBe(0)
  expect(independent.rows.find((r: { path: string }) => r.path === 'enterpriseReceipts').count).toBeNull()
  expect(parseBackup(v.file).ok).toBe(false)
  expect(JSON.stringify(d)).toBe(before)
  expect(v.digest).toBe(hash(v.file))
  expect((await preparePreservation(d, source)).manifest.rows).toEqual(v.manifest.rows)
})

test('Old production backup remains identifiable without pretending absent modules or side receipts are empty', () => {
  const { d } = fixture()
  Reflect.deleteProperty(d, 'services')
  const raw = JSON.stringify(
    { app: 'global-business-os', version: 1, exportedAt: new Date().toISOString(), data: d },
    null,
    2,
  )
  const r = verify(Buffer.from(raw), hash(raw))
  expect(r.summary.status).toBe('LEGACY_PARTIAL')
  expect(r.summary.unknownCollections).toContain('services')
  expect(r.summary.pendingReceipts).toBeNull()
  expect(parseBackup(raw).ok).toBe(true)
})

test('Stale UI, legacy writers, generation changes and side receipts force a new review', async () => {
  for (const change of ['revision', 'generation', 'legacy', 'pending', 'body']) {
    const { h, d, receipt, source } = fixture()
    const v = await preparePreservation(d, source)
    if (change === 'revision') h.revision++
    if (change === 'generation') h.generation++
    if (change === 'legacy') h.legacy = 'stale'
    if (change === 'pending') receipt.at = 'another'
    if (change === 'body') d.ledger.journal.reverse()
    await expect(v.verifyHead()).rejects.toThrow()
  }
  const { d, source } = fixture()
  const old = structuredClone(d)
  old.settings.company = 'Wrong'
  await expect(preparePreservation(old, source)).rejects.toThrow()
  let i = 0
  await expect(
    preparePreservation(d, { ...source, read: async () => ({ ...(await source.read()), revision: ++i + 10 }) }),
  ).rejects.toThrow()
})

test('Invalid collections, unserializable data, failed reads and cross-tenant evidence never yield a copy', async () => {
  for (const which of [
    'absent',
    'bad',
    'NaN',
    'Date',
    'foreign',
    'domain',
    'receipt',
    'payment',
    'profile',
    'sparse',
  ]) {
    const { d, source, receipt } = fixture()
    if (which === 'absent') Reflect.deleteProperty(d, 'accounts')
    if (which === 'bad') Reflect.set(d, 'returns', null)
    if (which === 'NaN') Reflect.set(d.settings, 'limit', Number.NaN)
    if (which === 'Date') Reflect.set(d.settings, 'model', new Date())
    if (which === 'foreign') d.ledger.orgId = 'outside'
    if (which === 'domain') d.ledger.journal[0].orgId = 'other'
    if (which === 'receipt') receipt.workspace = 'another'
    if (which === 'payment') Reflect.set(d, 'paymentIntents', [{ organizationId: 'other' }])
    if (which === 'profile') d.settings.aiWorkspaceId = 'invalid'
    if (which === 'sparse') d.products.length = 1
    await expect(preparePreservation(d, source)).rejects.toThrow()
  }
  const { d, source } = fixture()
  await expect(
    preparePreservation(d, {
      ...source,
      pending: () => {
        throw Error('access')
      },
    }),
  ).rejects.toThrow()
  await expect(preparePreservation(d, { ...source, read: () => Promise.reject(Error('idb')) })).rejects.toThrow()
})

test('A new hash alone does not make duplicate events, chart mismatches or a broken journal valid', async () => {
  const { d, source } = fixture()
  const v = await preparePreservation(d, source)
  expect(() => verify(Buffer.from(v.file), 'a'.repeat(64))).toThrow()
  for (const file of [
    v.file.replace('original-1', 'original-3'),
    v.file.replace('"version":1', '"version":1,"version":1'),
    v.file.slice(0, -1),
  ]) {
    expect(() => verify(Buffer.from(file), hash(file))).toThrow()
  }
  for (const which of ['duplicate', 'entry', 'currency', 'amount', 'date', 'journal', 'reference']) {
    const f = fixture()
    const l = f.d.ledger
    if (which === 'duplicate') l.events.push(l.events[0])
    if (which === 'entry') l.journal[1].eventId = l.journal[0].eventId
    if (which === 'amount') l.journal[0].lines[0].amountMinor = '365'
    if (which === 'date') l.journal[0].accountingDate = '2026-02-30'
    if (which === 'currency') l.journal[0].currency = 'BRL'
    if (which === 'journal') l.journal.pop()
    if (which === 'reference') l.chart = []
    const copy = await preparePreservation(f.d, f.source)
    expect(() => verify(Buffer.from(copy.file), copy.digest)).toThrow()
  }
})

test('Retention accounts for all versions, distinct restored slots, free allowance and rotation. Never authorizes an upload.', () => {
  const now = Date.now()
  const g = { version: 'v', size: 100000000, when: now - 1, schedule: 'daily' as const, independentlyRestored: true }
  const info: Inventory = {
    bucket: 'estockmerge-erp-staging-vault-8fb5301',
    private: true,
    observedAt: now,
    completeIncludingVersions: true,
    unfinishedUploads: 0,
    objectLock: false,
    activeLifecycleRules: 0,
    confirmedFreeStorage: 100000000,
    freeTransfer: 100000000,
    confirmedZeroIncrementalCost: true,
    generations: [g, { ...g, version: 'v2' }, { ...g, version: 'hidden', schedule: 'other' }],
  }
  const plan = retentionStatus(info, 100000000, now)
  expect(plan).toEqual({
    versions: 3,
    bytes: 300000000,
    projectedBytes: 400000000,
    missingDaily: 6,
    missingWeekly: 4,
    rotationReview: false,
    transferAuthorized: false,
    deletionAuthorized: false,
  })
  const twelve = Array.from({ length: 12 }, (_, i) => ({ ...g, version: String(i) }))
  for (const patch of [
    { bucket: 'other' },
    { private: false },
    { objectLock: true },
    { observedAt: now - 310000 },
    { generations: twelve },
    { unfinishedUploads: 1 },
    { activeLifecycleRules: 1 },
    { confirmedFreeStorage: 0 },
    { freeTransfer: 1 },
    { completeIncludingVersions: false },
    { confirmedZeroIncrementalCost: false },
    { generations: [g, g] },
    { generations: [{ ...g, size: -1 }] },
  ])
    expect(() => retentionStatus({ ...info, ...patch }, 100000000, now)).toThrow()
  expect(retentionStatus({ ...info, generations: twelve.slice(0, 11) }, 100000000, now).rotationReview).toBe(true)
  expect(() => retentionStatus(info, 100000001, now)).toThrow()
})

test('Comparisons need a forward date and matching evidence, preserve immutable anchors, and only count differences', async () => {
  const { d, source } = fixture()
  Reflect.set(d, 'treasuryOps', [
    { id: 't1', kind: 'spend', status: 'confirmed', receiptEvidence: { txHash: '0x' + '1'.repeat(64) } },
  ])
  const v = await preparePreservation(d, source)
  const now = verify(Buffer.from(v.file), v.digest)
  const before = structuredClone(now)
  before.exportedAt = '2026-12-03T00:00:00.000Z'
  now.exportedAt = '2026-12-17T00:00:00.000Z'
  now.data.contacts.push({ id: 'untouched' })
  expect(compare(before, now).delta.contacts).toEqual({ added: 1, changed: 0, missing: 0, reordered: false })
  expect(compare(before, now).alignedPaymentReferences).toBe(1)
  expect(() => compare(now, before)).toThrow()
  now.data.settings.company = 'different'
  expect(() => compare(before, now)).toThrow()
  now.data.settings.company = 'Synthetic'
  now.data.treasuryOps[0].receiptEvidence.txHash = '0x' + '2'.repeat(64)
  expect(() => compare(before, now)).toThrow()
})

test('Intent, attempt and reservation use distinct source keys, not a generic id; same journal is not posted twice', async () => {
  const { d, source } = fixture()
  for (const [k, key] of [
    ['paymentIntents', 'intentId'],
    ['paymentAttempts', 'attemptId'],
    ['paymentReservations', 'reservationId'],
  ])
    Reflect.set(d, k, [{ [key]: 'k', organizationId: 'local' }])
  const v = await preparePreservation(d, source)
  const valid = verify(Buffer.from(v.file), v.digest)
  expect(valid.summary.balancedEntries).toBe(2)
  expect(valid.data.paymentIntents[0].intentId).toBe('k')
  d.paymentIntents.push(d.paymentIntents[0])
  const invalid = await preparePreservation(d, source)
  expect(() => verify(Buffer.from(invalid.file), invalid.digest)).toThrow()
})

test('An omitted order history survives hydration and a genuinely empty list remains known', () => {
  const { d } = fixture()
  delete d.ledger.purchaseOrders
  const before = JSON.stringify(d.ledger)
  const hydrated = hydrateStore(JSON.stringify(d))
  expect(hydrated.ledger.purchaseOrders).toBeUndefined()
  expect(JSON.stringify(hydrated.ledger)).toBe(before)
  const known = hydrateStore(JSON.stringify({ ...d, ledger: { ...d.ledger, purchaseOrders: [] } }))
  expect(known.ledger.purchaseOrders).toEqual([])
  const legacy = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: d }))
  expect(legacy.ok && legacy.data.ledger.purchaseOrders).toEqual([])
  expect(JSON.stringify(d.ledger)).toBe(before)
})
