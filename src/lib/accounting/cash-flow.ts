import type { AppData } from '../types'
import type { Period } from '../selectors'
import { chargeBreakdown } from '../payment-tag'
import { treasuryMovements, movementRange } from '../treasury-movement'
import { postedCashFlow } from './posted-cash-flow'

/** The enterprise total nets transfers between cash assets within one journal and currency. */
export function financialCashFlow(data: AppData, p: Period, now = new Date()) {
  const journal=postedCashFlow(data.ledger,p)
  const rows = treasuryMovements(data.treasuryOps, data.requests, undefined, data.ledger)
  let identifiers = 0n
  const gateway = movementRange(rows, Date.parse(p.from), Date.parse(p.to), now, data.settings.accountingTimeZone,
    row => { if (row.request) identifiers += chargeBreakdown(row.request).tag ?? 0n })
  return { journal, gateway, identifiers }
}
