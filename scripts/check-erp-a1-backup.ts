// Offline regression on the supplied 2.0.1A validation export. No wallet, RPC or persistence.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData } from '../src/lib/types'

GlobalRegistrator.register()
const { parseBackup } = await import('../src/lib/backup')
const { openingCandidates, recoverOpening } = await import('../src/lib/accounting/opening-stock')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { receiptCompletesShipment, transitionShipment } = await import('../src/lib/logistics')
const { trialBalance } = await import('../src/lib/accounting/engine')
const { stockValue } = await import('../src/lib/selectors')
const { businessDate } = await import('../src/lib/business-date')

const path = process.argv[2]
if (!path) throw new Error('Usage: bun scripts/check-erp-a1-backup.ts <original backup.json>')
const bytes = readFileSync(path)
const digest = createHash('sha256').update(bytes).digest('hex')
assert.equal(digest, '43990700eec5987d739d3844f9d6f29536253ca7bd0aecde8b3988cecaf11ad8')
const parsed = parseBackup(bytes.toString())
if (!parsed.ok) throw new Error(parsed.error)
const data = parsed.data
const balance = (d: AppData) => trialBalance(d.ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === '1200')?.balance
const findings = buildReconciliation(data).map((i) => i.reason)
for (const expected of ['opening_missing', 'inventory_difference', 'receipt_date_mismatch', 'shipment_incomplete', 'no_evidence'] as const) assert(findings.includes(expected))
const opening = openingCandidates(data)[0]
assert.equal(opening.qty, 100)
assert.equal(opening.openingUnitCost, undefined)
assert.equal(stockValue(data), 10.8)
assert.equal(balance(data), 800000n)
const shipment = data.shipments.find((s) => s.id === 'SHP-0001')!
assert(receiptCompletesShipment(data, shipment))
const delivery = transitionShipment(data, shipment.id, 'delivered', { note: 'Offline GR-0001', deliveredAt: '2026-11-30' }, '2026-12-01T12:00:00Z', '2026-12-01', 'offline')
assert(delivery.ok)
assert.deepEqual(delivery.data.receipts, data.receipts)
assert.deepEqual(delivery.data.ledger, data.ledger)
const req = data.requests.find((r) => r.paymentRail === 'gateway_direct')!
assert.equal(req.fiatAmount, .4)
assert.equal(req.amount, '0.400274')
assert.equal(req.depositEvidence, undefined)
assert.equal(businessDate(data.receipts[0].receivedAt, 'America/Sao_Paulo'), '2026-11-30')
// 0.10 comes from the exercise, deliberately supplied as an external document in this in-memory simulation.
const ctx = { now: '2026-12-01T12:00:00Z', actor: { id: 'offline', kind: 'user' as const } }
const fixed = recoverOpening(delivery.data, opening.id, '0.10', 'USDC', 'Simulated opening document for the regression scenario', ctx)
assert.equal(balance(fixed), 10800000n)
assert.equal(recoverOpening(fixed, opening.id, '0.10', 'USDC', 'repeat', ctx), fixed)
assert.deepEqual(fixed.moves, data.moves)
assert.deepEqual(fixed.accounts, data.accounts)
assert.deepEqual(fixed.entries, data.entries)
assert.deepEqual(fixed.treasuryOps, data.treasuryOps)
assert.deepEqual(readFileSync(path), bytes)
console.log(JSON.stringify({ sha256: digest, historicalEntries: data.ledger.journal.length, simulationEntries: fixed.ledger.journal.length,
  inventoryBeforeMinor: String(balance(data)), inventoryAfterDocumentedOpeningMinor: String(balance(fixed)), operationalInventory: stockValue(data),
  historicalCredit: 'awaiting independent evidence', receiptDateDiscrepancy: true, shipmentBefore: shipment.status, shipmentAfter: delivery.value.status }))
