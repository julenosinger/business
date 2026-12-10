import type { CurrencyCode } from '../types'
import type { LedgerState } from './types'
import type { Period } from '../selectors'
import { journalNet } from './obligations'

/** Read-only posted cash projection, shared with the SQLite reporting adapter. */
export function* postedCashRows(ledger: LedgerState, p: Period) {
  for (const j of ledger.journal) {
    if (j.orgId !== ledger.orgId || j.environment !== 'mainnet' || j.accountingDate < p.from || j.accountingDate > p.to)
      continue
    const cash = journalNet(ledger, j, 'cash')
    const wallet = journalNet(ledger, j, 'usdc_wallet')
    const gateway = journalNet(ledger, j, 'usdc_gateway')
    if (cash === null || wallet === null || gateway === null) continue
    const net = cash + wallet + gateway
    if (!net) continue
    yield {entry:j, net}
  }
}
export function postedCashFlow(ledger: LedgerState, p: Period) {
  const journal = new Map<CurrencyCode, { inflow: bigint; outflow: bigint }>()
  for (const {entry:j,net} of postedCashRows(ledger,p)) {
    const row = journal.get(j.currency) ?? { inflow: 0n, outflow: 0n }
    if (net > 0n) row.inflow += net
    else row.outflow -= net
    journal.set(j.currency, row)
  }
  return journal
}
