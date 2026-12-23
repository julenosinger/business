// Used only inside a new local directory managed by erp_cms_rehearsal.py.
import assert from 'node:assert/strict'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  copyFileSync,
  constants,
  chmodSync,
} from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { initializeStaging } from '../server/staging'
import { copyStage } from '../server/staging-copy'
import { LedgerDb } from '../server/db'
import { createApi } from '../server/api'
import { stagingOrganization as orgId } from '../src/lib/staging-realm'
import { preparePreservation } from '../src/lib/preservation'
import { inspect } from '../infra/erp-certification/preflight'
import { validateEntry } from '../src/lib/accounting/engine'

const root = resolve(process.argv[3])
assert.equal(resolve(root, '..'), resolve(tmpdir()))
assert.match(basename(root), /^erp-cms-test-[a-zA-Z0-9_-]+$/)
const path = join(root, 'staging.sqlite')
const detached = join(root, 'snapshot')
if (process.argv[2] === 'fixture') {
  assert.deepEqual(readdirSync(root), [])
  GlobalRegistrator.register()
  const { emptyData } = await import('../src/lib/store')
  const d = emptyData()
  d.settings.company = 'Synthetic disposable operator'
  d.enterpriseReceipts = []
  d.ledger.purchaseOrders = []
  d.products.push({
    environment: 'mainnet',
    id: 'sample',
    name: 'demo',
    unit: 'un',
    sku: 'item',
    stock: 98,
    minStock: 0,
    category: '',
    price: 0.2,
    cost: 0.1,
    costCurrency: 'USDC',
  })
  const { file } = await preparePreservation(d, {
    read: () => Promise.resolve({ data: structuredClone(d), generation: 1, revision: 3, legacy: null }),
    pending: () => [],
    origin: 'https://synthetic.invalid',
  })
  writeFileSync(join(root, 'browser.json'), file, { mode: 0o600, flag: 'wx' })
  const legacy = structuredClone(d)
  delete legacy.enterpriseReceipts
  delete legacy.ledger.purchaseOrders
  writeFileSync(
    join(root, 'legacy.json'),
    JSON.stringify({ app: 'global-business-os', version: 1, exportedAt: '2026-12-15T10:00:00.000Z', data: legacy }, null, 2),
    { mode: 0o600, flag: 'wx' },
  )
  initializeStaging(path)
  const live = new LedgerDb(path)
  try {
    live.db.exec('PRAGMA wal_autocheckpoint=0; PRAGMA wal_checkpoint(TRUNCATE)')
    const token = randomBytes(32).toString('hex')
    const api = createApi(live, { orgId, token })
    const draft = {
      orgId,
      idempotencyKey: 'offline-probe',
      type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'sample' },
      occurredAt: '2026-12-01T10:00:00.000Z',
      accountingDate: '2026-12-01',
      currency: 'USDC',
      amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'sample' },
      confirmation: 'confirmed',
    } as const
    assert.ok(api.postEvent('Bearer ' + token, draft).ok)
    assert.ok(api.postEvent('Bearer ' + token, draft).duplicate)
    assert.ok(statSync(path + '-wal').size > 32)
    const before = inspect(path, validateEntry)
    const original = await copyStage('backup', path, detached)
    assert.equal(original.entries, 1)
    assert.equal(original.events, 1)
    assert.equal(original.ledgerHash, before.ledgerHash)
    assert.equal(inspect(path, validateEntry).financialHash, before.financialHash)
    writeFileSync(join(root, 'metrics.json'), JSON.stringify({ original, logical: before.financialHash }), {
      flag: 'wx',
      mode: 0o600,
    })
  } finally {
    live.close()
  }
} else {
  assert.equal(process.argv[2], 'check')
  const { original, logical } = JSON.parse(readFileSync(join(root, 'metrics.json'), 'utf8'))
  const dir = join(root, 'clean')
  mkdirSync(dir, { mode: 0o700 })
  const source = join(dir, 'staging.sqlite')
  copyFileSync(join(root, 'staging-new', 'quarantine.sqlite'), source, constants.COPYFILE_EXCL)
  chmodSync(source, 0o600)
  const fresh = join(root, 'fresh')
  const copy = await copyStage('restore', source, fresh, original.sha256)
  assert.equal(copy.ledgerHash, original.ledgerHash)
  assert.equal(copy.entries, 1)
  const recovered = join(fresh, 'staging.sqlite')
  const db = new LedgerDb(recovered)
  try {
    const after = inspect(recovered, validateEntry)
    assert.equal(after.sessions, 0)
    assert.equal(after.financialHash, logical)
    assert.equal(after.counts.events, 1)
  } finally {
    db.close()
  }
}
