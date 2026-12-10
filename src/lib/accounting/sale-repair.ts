import { can } from './auth'
import type { AppData } from '../types'
import { activeJournal, journalNet } from './obligations'
import { isDateClosed, postEvent, reverseEntry, type Ctx } from './engine'
import { fromNumber } from './money'
import type { EventDraft } from './types'

/** Only the historical wallet/receivable misclassification with an identifiable sale can be repaired automatically. */
export function saleRepairPlans(data: AppData) {
  const ledger = data.ledger
  return data.sales.flatMap((sale) => {
    if (sale.cogsStatus || sale.environment !== 'mainnet' || sale.method !== 'usdc' || sale.canceledAt || !sale.accountId) return []
    const account = data.accounts.find((a) => a.id === sale.accountId && a.source === 'sale' && a.sourceId === sale.id &&
      a.kind === 'receivable' && a.currency === 'USDC' && a.environment === sale.environment && a.amount === sale.total)
    const originals = ledger.events.filter((e) => e.type === 'sale.recorded' && e.source.recordId === sale.id && activeJournal(ledger, e))
    const original = originals[0]
    if (!account || originals.length !== 1 || original?.currency !== 'USDC' || original.payload.accountId !== account.id ||
        original.environment !== sale.environment || original.payload.cashEntryId) return []
    const entry = activeJournal(ledger, original)!
    const total = fromNumber(sale.total, 'USDC')
    const cost = fromNumber(sale.cogs, 'USDC')
    if (total === null || cost === null || total <= 0n || cost < 0n || original.amountMinor !== total.toString() ||
        entry.lines.length !== (cost > 0n ? 4 : 2) || journalNet(ledger, entry, 'usdc_wallet') !== total ||
        journalNet(ledger, entry, 'revenue_sales') !== -total || journalNet(ledger, entry, 'inventory') !== -cost ||
        journalNet(ledger, entry, 'cogs') !== cost) return []
    const draft: EventDraft = {
      orgId: ledger.orgId, type: 'sale.recorded', source: original.source, accountingDate: original.accountingDate,
      occurredAt: original.occurredAt, currency: original.currency, confirmation: 'confirmed', environment: original.environment,
      amountMinor: original.amountMinor, idempotencyKey: `sale:${sale.id}:correct:${entry.id}`,
      payload: { saleId: sale.id, accountId: account.id, paidNow: false, settleIn: 'cash', cogsMinor: cost.toString(), correctsEntryId: entry.id },
    }
    return [{ entry, account, sale, draft, closed: isDateClosed(ledger, entry.accountingDate, entry.environment) }]
  })
}

export function repairSale(data: AppData, entryId: string, ctx: Ctx) {
  const plan = saleRepairPlans(data).find((p) => p.entry.id === entryId)
  if (!plan || ctx.actor.kind !== 'user' || !can(ctx.actor.role, 'entry.reverse') || !can(ctx.actor.role, 'entry.post') || plan.closed) return data.ledger
  const reversal = reverseEntry(data.ledger, entryId, 'USDC sale recognition in receivables', ctx)
  if (!reversal.ok) return data.ledger
  const replacement = postEvent(reversal.ledger, plan.draft, ctx)
  return replacement.ok && !replacement.duplicate ? replacement.ledger : data.ledger
}
