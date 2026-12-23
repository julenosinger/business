import { reportingContext, projection, include, displayMinor, type FxLine } from '../reporting-fx'
import { CAT_PAYROLL, CAT_LOGISTICS } from '../types'
import { journalNet } from './obligations'
import { toDisplayNumber } from './money'
import { sumAmounts } from '../costing'
import type { AppData, CurrencyCode } from '../types'
import type { NetworkId } from '../network'
import {
  inPeriod,
  monthPeriod,
  kpisForEnvironment,
  monthlySeriesForEnvironment,
  expensesByCategoryForEnvironment,
  type Period,
} from '../selectors'

/** The commercial cash book already owns the principal. Add only proven ledger-only income or expense. */
function treasuryResult(data: AppData, p: Period, network: NetworkId) {
  const currency = data.settings.currency,
    totals = new Map<string, bigint>()
  const incompleteCategories = new Set<string>()
  const missingFx = new Map<CurrencyCode, bigint>()
  const ctx = reportingContext(data), expenseLines = projection(currency), incomeLines = projection(currency)
  let otherIncome = 0n
  const fees = new Map(data.ledger.fees.filter((f) => f.evidenceKind && f.status === 'confirmed').map((f) => [f.id, f]))
  // The cash book includes every carrier payment. Only documentary expense
  // recognition belongs in profit. Capitalized freight reaches profit through COGS.
  const freightBills=new Set<string>()
  for(const doc of [...data.purchases.map(p=>p.inbound),...data.sales.map(s=>s.delivery)])
    if(doc?.billId&&doc.org===data.ledger.orgId)freightBills.add(doc.billId)
  const original = new Map(
    data.ledger.events
      .filter((e) => e.journalEntryId && e.orgId === data.ledger.orgId)
      .map((e) => [e.journalEntryId, e]),
  )
  for (const entry of data.ledger.journal) {
    const event = original.get(entry.reversalOf ?? entry.id)
    if (
      !event ||
      entry.orgId !== data.ledger.orgId ||
      entry.environment !== network ||
      !inPeriod(entry.accountingDate, p)
    )
      continue
    if ((event.type==='purchase.recorded'||event.type==='payable.created')&&
        typeof event.payload.accountId==='string'&&freightBills.has(event.payload.accountId)) {
      const amount=journalNet(data.ledger,entry,'expense_freight')
      if(amount){
        const line=ctx.convert(entry.id,entry.accountingDate,{currency:entry.currency,refs:[event.id,entry.id]},amount)
        include(expenseLines,line)
        if(line.converted===null){
          incompleteCategories.add(CAT_LOGISTICS)
          missingFx.set(entry.currency,(missingFx.get(entry.currency)??0n)+amount)
        }else totals.set(CAT_LOGISTICS,(totals.get(CAT_LOGISTICS)??0n)+line.converted)
      }
      continue
    }
    const fee = event.type === 'fee.confirmed' && fees.get(String(event.payload.feeRecord))
    const income =
      event.type === 'adjustment' &&
      event.payload.debit === 'unallocated_receipt' &&
      event.payload.credit === 'revenue_other' &&
      event.idempotencyKey === `request:${event.payload.requestId}:classify:${event.payload.correctsEntryId}`
    const salary = event.type === 'payroll.accrued'
    if (!fee && !income && !salary) continue
    let amount = journalNet(
      data.ledger,
      entry,
      salary ? 'expense_payroll' : fee ? (fee.kind === 'gateway' ? 'expense_fees' : 'expense_network') : 'revenue_other',
    )
    if (!amount) continue
    const line = ctx.convert(entry.id,entry.accountingDate,{currency:entry.currency,refs:[event.id,entry.id]},amount)
    include(fee || salary ? expenseLines : incomeLines,line)
    if (line.converted === null) {
      if (fee || salary) incompleteCategories.add(salary ? CAT_PAYROLL : fee && fee.kind === "gateway" ? "Tarifas financeiras" : "Taxas de transação")
      missingFx.set(entry.currency,(missingFx.get(entry.currency) ?? 0n) + amount)
      continue
    }
    amount = line.converted
    if (fee || salary) {
      const category = salary ? CAT_PAYROLL : fee && fee.kind === 'gateway' ? 'Tarifas financeiras' : 'Taxas de transação'
      totals.set(category, (totals.get(category) ?? 0n) + amount)
    } else otherIncome -= amount
  }
  // The cash book remains the source for cash flow. Replace the payroll payment's
  // expense contribution with the salary accrual in its accounting period.
  const accrued = new Set(data.ledger.events.filter(e=>e.orgId===data.ledger.orgId && e.environment===network &&
    e.type==='payroll.accrued' && e.journalEntryId).map(e=>e.payload.accountId))
  const salaries = new Set(data.accounts.filter(a=>a.source==='payroll' && a.environment===network &&
    (accrued.has(a.id) || data.treasuryOps.some(o=>o.accountId===a.id))).map(a=>a.id))
  for (const e of data.entries) {
    if(e.sourceKind!=='account'||!e.sourceId||e.environment!==network||e.type!=='out'||!inPeriod(e.date,p))continue
    const payroll=e.category===CAT_PAYROLL&&salaries.has(e.sourceId)
    if(!payroll&&!(e.category===CAT_LOGISTICS&&freightBills.has(e.sourceId)))continue
    const line=ctx.convert(e.id,e.date,ctx.entrySource(e),-e.amount)
    include(expenseLines,line)
    if(line.converted!==null) totals.set(e.category,(totals.get(e.category) ?? 0n)+line.converted)
  }
  const expense = toDisplayNumber(
    [...totals.values()].reduce((a, b) => a + b, 0n),
    currency,
  )
  return { totals, incompleteCategories, missingFx, expenseLines, incomeLines, income: toDisplayNumber(otherIncome, currency), expense }
}

export function treasuryReportKpis(data: AppData, network: NetworkId, p: Period) {
  const operational = kpisForEnvironment(data, network, p),
    extra = treasuryResult(data, p, network)
  const {projections} = operational
  const grossMinor = projections.revenue.completeMinor !== null && projections.cogs.completeMinor !== null ?
    projections.revenue.completeMinor - projections.cogs.completeMinor : null
  const opexMinor = projections.opex.completeMinor !== null && extra.expenseLines.completeMinor !== null ?
    projections.opex.completeMinor + extra.expenseLines.completeMinor : null
  const netMinor = grossMinor !== null && opexMinor !== null && extra.incomeLines.completeMinor !== null ?
    grossMinor - opexMinor - extra.incomeLines.completeMinor : null
  const pending: FxLine[] = [...Object.values(projections),extra.expenseLines,extra.incomeLines].flatMap(p=>p.lines.filter(l=>l.issue))
  return {
    ...operational, netMinor, pending, opexMinor, expenseEvidence:extra.expenseLines.lines,
    opex: displayMinor(opexMinor,data.settings.currency),
    additionalIncome: extra.income,
    profit: displayMinor(netMinor,data.settings.currency),
    unconverted: [...extra.missingFx].filter(([, amount]) => amount !== 0n).map(([code, minor]) => ({code, amount: toDisplayNumber(minor, code)})),
    unconvertedUsdc: extra.missingFx.get('USDC') ? toDisplayNumber(extra.missingFx.get('USDC')!, 'USDC') : undefined,
  }
}

export function treasuryReportSeries(data: AppData, network: NetworkId, months = 6) {
  return monthlySeriesForEnvironment(data, network, months).map((row, index) => {
    const k = treasuryReportKpis(data,network,monthPeriod(index + 1 - months))
    return { ...row, profit: k.profit }
  })
}

export function treasuryReportExpenses(data: AppData, network: NetworkId, p: Period) {
  const map = new Map(expensesByCategoryForEnvironment(data, network, p).map((row) => [row.category, row.total]))
  const extra = treasuryResult(data,p,network)
  for (const category of extra.incompleteCategories) map.set(category,NaN)
  for (const [category, amount] of extra.totals) {
    map.set(
      category,
      sumAmounts([map.get(category) ?? 0, toDisplayNumber(amount, data.settings.currency)], data.settings.currency),
    )
  }
  return [...map].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total)
}
