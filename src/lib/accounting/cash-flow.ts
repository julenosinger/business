import { reportingContext, include, projection } from '../reporting-fx'
import type { AppData } from '../types'
import type { Period } from '../selectors'
import { chargeBreakdown } from '../payment-tag'
import { treasuryMovements, movementRange } from '../treasury-movement'
import { postedCashFlow, postedCashRows } from './posted-cash-flow'

/** The enterprise total nets transfers between cash assets within one journal and currency. */
export function financialCashFlow(data: AppData, p: Period, now = new Date()) {
  const journal=postedCashFlow(data.ledger,p)
  const rows = treasuryMovements(data.treasuryOps, data.requests, undefined, data.ledger)
  let identifiers = 0n
  const gateway = movementRange(rows, Date.parse(p.from), Date.parse(p.to), now, data.settings.accountingTimeZone,
    row => { if (row.request) identifiers += chargeBreakdown(row.request).tag ?? 0n })
  return { journal, gateway, identifiers }
}

export function projectedCashFlow(data: AppData, period: Period) {
  const ctx = reportingContext(data), inflow = projection(ctx.target), outflow = projection(ctx.target)
  for (const {entry,net} of postedCashRows(data.ledger,period)) {
    include(net > 0n ? inflow : outflow,ctx.convert(entry.id,entry.accountingDate,
      {currency:entry.currency,refs:[entry.id]},net > 0n ? net : -net))
  }
  return {inflow,outflow}
}
