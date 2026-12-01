/** Offline inspection of a disposable backup copy. The input file is only read. */
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
GlobalRegistrator.register()
const { parseBackup } = await import('../src/lib/backup')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { recoverOpening, openingCandidates } = await import('../src/lib/accounting/opening-stock')
const { trialBalance } = await import('../src/lib/accounting/engine')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { financialCashFlow } = await import('../src/lib/accounting/cash-flow')
const { inventoryValue } = await import('../src/lib/costing')
const { isCurrency } = await import('../src/lib/accounting/money')
const [path, unitCost, currency] = process.argv.slice(2)
if (!path || !unitCost || !isCurrency(currency)) throw Error('Supply a backup copy, documented original unit cost and currency')
const raw = readFileSync(path,'utf8')
const parsed = parseBackup(raw)
if (!parsed.ok) throw Error('Invalid backup')
const { migrateErpEnvironments } = await import('../src/lib/store')
const before = migrateErpEnvironments(parsed.data)
const envelope = JSON.parse(raw) as { exportedAt?: unknown }
if (typeof envelope.exportedAt !== 'string') throw Error('Missing export timestamp')
const now = new Date(envelope.exportedAt)
if (!Number.isFinite(now.getTime())) throw Error('Invalid export timestamp')
const ctx = { actor:{kind:'user' as const, role:'owner' as const, id:'offline-test'}, now:now.toISOString() }
const openings = openingCandidates(before)
assert.equal(openings.length,1,'This check requires a single identifiable opening candidate')
const move = openings[0]
const apply = (d:typeof before) => recoverOpening(d,move.id,unitCost,currency,'Offline regression authorization',ctx)
const after = apply(before)
assert.notEqual(before,after)
assert.deepEqual(after.ledger.journal.slice(0,-1),before.ledger.journal)
assert.equal(after.ledger.journal.length,before.ledger.journal.length+1)
for (const key of ['products','moves','entries','requests','accounts','shipments','receipts','treasuryOps'] as const)
  assert.deepEqual(after[key],before[key],key)
assert.deepEqual(apply(structuredClone(after)),after,'A restored copy must not post twice')
const period = {from:move.date.slice(0,7)+'-01', to:move.date.slice(0,7)+'-31', label:'Reference'}
const snapshot = (d:typeof before) => {
  const book = trialBalance(d.ledger,{currency})[0]
  assert.ok(book.balanced)
  const k = treasuryReportKpis(d,'mainnet',period)
  const {gateway:g,journal,identifiers} = financialCashFlow(d,period,now)
  return {journals:d.ledger.journal.length, lines:d.ledger.journal.reduce((n,j)=>n+j.lines.length,0),
    debit:book.totalDebit, credit:book.totalCredit, inventoryMinor:book.rows.find(r=>r.code==='1200')?.balance ?? 0n,
    physicalValue:inventoryValue(d.products.filter(p=>p.environment==='mainnet'),currency),
    inventoryFindings:buildReconciliation(d).filter(i=>i.reason==='inventory_difference' || i.reason==='opening_missing').length,
    revenue:k.revenue,cogs:k.cogs,gross:k.grossProfit,opex:k.opex,profit:k.profit,cashIn:k.inflow,cashOut:k.outflow,
    gatewayIn:g.inflow,gatewayOut:g.outflow,gatewayFees:g.fees,gatewayNet:g.afterFees,identifiers,
    postedCash:Object.fromEntries(journal),remainingReviews:buildReconciliation(d).filter(i=>i.state!=='matched').map(i=>i.reason)}
}
console.log(JSON.stringify({before:snapshot(before), after:snapshot(after)},(_key:string,v:unknown):unknown=>typeof v==='bigint'?v.toString():v,2))
