import type { AppData, CurrencyCode } from '../types'
import type { Period } from '../selectors'
import { inPeriod } from '../selectors'
import { chargeBreakdown } from '../payment-tag'
import { treasuryMovements, movementRange } from '../treasury-movement'
import { journalNet } from './obligations'

/** The enterprise total nets transfers between cash assets within one journal and currency. */
export function financialCashFlow(data: AppData, p: Period, now = new Date()) {
  const journal = new Map<CurrencyCode, { inflow: bigint; outflow: bigint }>()
  for (const j of data.ledger.journal) {
    if (j.orgId !== data.ledger.orgId || j.environment !== 'mainnet' || !inPeriod(j.accountingDate, p)) continue
    const cash = journalNet(data.ledger, j, 'cash')
    const wallet = journalNet(data.ledger, j, 'usdc_wallet')
    const gateway = journalNet(data.ledger, j, 'usdc_gateway')
    if (cash === null || wallet === null || gateway === null) continue
    const net = cash + wallet + gateway
    if (!net) continue
    const row = journal.get(j.currency) ?? { inflow: 0n, outflow: 0n }
    if (net > 0n) row.inflow += net
    else row.outflow -= net
    journal.set(j.currency, row)
  }
  const rows = treasuryMovements(data.treasuryOps, data.requests, undefined, data.ledger)
  let identifiers = 0n
  const gateway = movementRange(rows, Date.parse(p.from), Date.parse(p.to), now, data.settings.accountingTimeZone,
    row => { if (row.request) identifiers += chargeBreakdown(row.request).tag ?? 0n })
  return { journal, gateway, identifiers }
}
