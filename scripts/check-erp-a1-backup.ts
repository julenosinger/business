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
  backupContainsDepositProof: false, receiptDateDiscrepancy: true, shipmentBefore: shipment.status, shipmentAfter: delivery.value.status }))

// Optional public RPC check on Arc. The resulting accounting simulation operates on a disposable copy.
if (process.argv[3] === '--arc-rpc') {
  const { createPublicClient, http } = await import('viem')
  const { getChain } = await import('../src/onchain-facts')
  const { verifyGatewayDirectRequest } = await import('../src/lib/gateway-direct')
  const { verifyDeposit } = await import('../src/lib/gateway-deposit-proof')
  const { finishReceiptLedger } = await import('../src/lib/accounting/direct-receipt')
  async function readArc() {
    await GlobalRegistrator.unregister()
    const client = createPublicClient({ transport: http(getChain(5042)!.rpcUrls[0]) })
    const [chainId, finalized, receipt] = await Promise.all([
      client.getChainId(), client.getBlock({ blockTag: 'finalized' }), client.getTransactionReceipt({ hash: req.txHash as `0x${string}` }),
    ])
    const block = await client.getBlock({ blockNumber: receipt.blockNumber })
    assert(finalized.number !== null)
    return { chainId, finalizedThrough: finalized.number, receipt, block }
  }
  assert(verifyGatewayDirectRequest(req, data.settings, 'mainnet').ok)
  const read = await readArc()
  const proof = verifyDeposit(req, req.txHash!, read)
  assert(proof)
  assert.equal(proof.receivedMinor, '400274')
  const verified = { ...req, depositEvidence: proof, depositAccountingDate: businessDate(proof.creditedAt, 'America/Sao_Paulo') }
  const credited = finishReceiptLedger({ ...fixed, requests: fixed.requests.map((r) => r.id === req.id ? verified : r) }, verified, ctx)
  const balances = trialBalance(credited.ledger, { currency: 'USDC' })[0]
  assert.equal(balances.rows.find((r) => r.code === '1020')?.balance, -599726n)
  assert.equal(balances.rows.find((r) => r.code === '2300')?.balance, 274n)
  assert.deepEqual(credited.accounts, data.accounts)
  assert.deepEqual(credited.entries, data.entries)
  assert.deepEqual(credited.ledger.journal.slice(0, data.ledger.journal.length), data.ledger.journal)
  assert.equal(finishReceiptLedger(credited, verified, ctx), credited)
  console.log(JSON.stringify({ source: process.argv[3], chainId: proof.chainId, txHash: proof.txHash, block: proof.blockNumber,
    blockHash: proof.blockHash, logIndex: proof.logIndex, creditedAt: proof.creditedAt, receivedMinor: proof.receivedMinor,
    commercialMinor: '400000', unallocatedMinor: '274', gatewayChangeMinor: '-599726', historicalJournalPreserved: true }))
}
