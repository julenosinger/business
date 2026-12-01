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
const { trialBalance, closePeriod } = await import('../src/lib/accounting/engine')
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
  const { recoverOperation, receiptPeriodPlan, differencePlan } = await import('../src/lib/accounting/operational-recovery')
  const { reconcileTreasuryOp } = await import('../src/lib/settlement-service')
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
  const op = data.treasuryOps.find(o => o.kind === 'spend')!
  const mint = await reconcileTreasuryOp(op)
  assert.equal(mint.status, 'confirmed', JSON.stringify(mint.verification.reason))
  assert.equal(mint.verification.gatewayProof?.kind, 'spend')
  const shipped = recoverOperation(data, {kind:'delivery', id:shipment.id}, ctx)
  assert.equal(shipped.shipments[0].status, 'delivered')
  assert.equal(recoverOperation(shipped, {kind:'delivery', id:shipment.id}, ctx), shipped)
  const datePlan = receiptPeriodPlan(credited, 'GR-0001')!
  assert.equal(datePlan.date, '2026-11-30')
  const action = {kind:'date' as const, id:'GR-0001', document:'Acceptance record in the isolated exercise'}
  for (const month of ['2026-11','2026-12']) {
    const locked = { ...credited, ledger:closePeriod(credited.ledger,month,'mainnet',ctx).ledger }
    assert.equal(recoverOperation(locked,action,ctx),locked)
  }
  const corrected = recoverOperation(credited, action, ctx)
  assert.equal(corrected.ledger.journal.length, credited.ledger.journal.length + 2)
  assert.equal(corrected.ledger.journal[corrected.ledger.journal.length - 2]?.reversalOf, datePlan.entry.id)
  assert.equal(corrected.ledger.journal[corrected.ledger.journal.length - 1]?.accountingDate, datePlan.date)
  assert.deepEqual(corrected.ledger.journal[corrected.ledger.journal.length - 1]?.lines, datePlan.entry.lines)
  assert.equal(recoverOperation(corrected, action, ctx), corrected)
  assert(!buildReconciliation(corrected).some(i=>i.reason === 'receipt_date_mismatch'))
  const totals = trialBalance(corrected.ledger,{currency:'USDC'})[0]
  const amount = (code: string) => totals.rows.find(a=>a.code===code)?.balance ?? 0n
  const available = {inventory:amount('1200'),gateway:amount('1020'),revenue:amount('4000'),cogs:amount('5000'),
    receivable:amount('1100'), payable:amount('2000'), advance:amount('1300'), difference:amount('2300')}
  assert.deepEqual(available,{inventory:10800000n,gateway:-599726n,revenue:400000n,cogs:200000n,receivable:0n,payable:0n,advance:0n,difference:274n})
  assert(totals.balanced)
  assert.equal(corrected.products[0].stock,108)
  assert.deepEqual(corrected.receipts,data.receipts)
  assert.equal(Math.round(corrected.entries.reduce((n,e)=>n+(e.type==='in'?e.amount:-e.amount),0)*1e6),-600000)
  const classify = {kind:'difference' as const, id:req.id, document:'Hypothetical documented classification for testing only',credit:'revenue_other' as const}
  assert.equal(recoverOperation(corrected,{...classify,document:''},ctx),corrected)
  const classified = recoverOperation(corrected,classify,ctx)
  assert(differencePlan(classified,req.id)?.resolved)
  assert.equal(recoverOperation(classified,classify,ctx),classified)
  assert.deepEqual(readFileSync(path),bytes)
  console.log(JSON.stringify({spendBlock:String(mint.verification.blockNumber),spendLog:mint.verification.gatewayProof?.logIndex,
    dateBefore:datePlan.entry.accountingDate,dateAfter:datePlan.date,quantity:108, commercialCashMinor:'-600000',ledger:available,
    balanced:totals.balanced,repeatEffects:0}, (_k:string,v:unknown):unknown => typeof v==='bigint'?String(v):v))

}
