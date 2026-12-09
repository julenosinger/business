import { accountByCode } from './chart'
import { minorFromString } from './money'
import type { AccountSubtype, EventDraft, EventType, FinancialEvent, JournalEntry, LedgerState } from './types'

const origins: Partial<Record<EventType, AccountSubtype>> = {
  'payable.created': 'payable',
  'receivable.created': 'receivable',
  'purchase.recorded': 'payable',
  'sale.recorded': 'receivable',
  'payroll.accrued': 'payroll_payable',
}

const settlements: Partial<Record<EventType, AccountSubtype>> = {
  'payable.settled': 'payable',
  'receivable.settled': 'receivable',
  'payroll.paid': 'payroll_payable',
}

export function activeJournal(ledger: LedgerState, event: FinancialEvent): JournalEntry | undefined {
  if (event.status !== 'posted' || event.orgId !== ledger.orgId) return undefined
  const entry = ledger.journal.find((j) => j.id === event.journalEntryId && j.eventId === event.id &&
    j.orgId === event.orgId && j.currency === event.currency && j.environment === event.environment && !j.reversalOf)
  return entry && !ledger.journal.some((j) => j.reversalOf === entry.id && j.orgId === entry.orgId) ? entry : undefined
}

export function journalNet(ledger: LedgerState, entry: JournalEntry, subtype: AccountSubtype): bigint | null {
  let net = 0n
  for (const line of entry.lines) {
    if (accountByCode(ledger, line.accountCode)?.subtype !== subtype) continue
    const amount = minorFromString(line.amountMinor)
    if (amount === null || amount <= 0n) return null
    net += line.side === 'debit' ? amount : -amount
  }
  return net
}

export function activeObligations(ledger: LedgerState, accountId: string) {
  return ledger.events.flatMap((event) => {
    const subtype = origins[event.type]
    if (!subtype || event.payload.accountId !== accountId) return []
    const entry = activeJournal(ledger, event)
    if (!entry || entry.links.accountId !== accountId || entry.idempotencyKey !== event.idempotencyKey) return []
    const net = journalNet(ledger, entry, subtype)
    const amount = minorFromString(event.amountMinor)
    const advance = event.type === 'purchase.recorded' ? journalNet(ledger, entry, 'supplier_advance') : 0n
    if (amount === null || amount <= 0n || advance === null || advance > 0n || amount + advance < 0n ||
        net !== (subtype === 'receivable' ? amount : -(amount + advance))) return []
    return [{ event, entry, subtype, amount: amount + advance }]
  })
}

export function settlementCapacity(ledger: LedgerState, draft: EventDraft): bigint | null {
  const subtype = settlements[draft.type]
  const id = draft.payload.accountId
  if (!subtype || typeof id !== 'string' || draft.source.recordId !== id) return null
  const sameContext = (event: FinancialEvent) => event.currency === draft.currency && event.environment === draft.environment
  const matching = activeObligations(ledger, id).filter((o) => o.subtype === subtype && sameContext(o.event))
  if (!matching.length && !commercialOrder(ledger, draft)) return null
  if (matching.length > 1 && !(matching.every((o) => o.event.type === 'purchase.recorded' && o.event.payload.receiptId &&
      o.event.source.recordId === matching[0].event.source.recordId) && new Set(matching.map((o) => o.event.payload.receiptId)).size === matching.length)) return null
  let remaining = matching.reduce((sum, o) => sum + o.amount, 0n)
  for (const event of ledger.events) {
    if (event.payload.accountId !== id || settlements[event.type] !== subtype || !sameContext(event)) continue
    const entry = activeJournal(ledger, event)
    if (!entry) continue
    const net = journalNet(ledger, entry, subtype)
    const amount = minorFromString(event.amountMinor)
    const advance = event.type === 'payable.settled' ? journalNet(ledger, entry, 'supplier_advance') : 0n
    if (amount === null || amount <= 0n || advance === null || advance < 0n || advance > amount ||
        net !== (subtype === 'receivable' ? -amount : amount - advance)) return null
    remaining -= amount - advance
  }
  if (subtype === 'payable') {
    for (const event of ledger.events) {
      if (event.type !== 'adjustment' || typeof event.payload.supplierCreditSource !== 'string' ||
          event.payload.accountId !== id || !sameContext(event)) continue
      const entry = activeJournal(ledger, event)
      if (!entry) continue
      const amount = minorFromString(event.amountMinor)
      if (amount === null || amount <= 0n || journalNet(ledger, entry, 'payable') !== amount ||
          journalNet(ledger, entry, 'supplier_advance') !== -amount) return null
      remaining -= amount
    }
  }
  return remaining
}

export const isObligationSettlement = (draft: EventDraft): boolean =>
  !!settlements[draft.type]

export function commercialOrder(ledger: LedgerState, draft: EventDraft) {
  if (draft.type !== 'payable.settled') return undefined
  return ledger.purchaseOrders?.find((o) => o.orgId === ledger.orgId && o.environment === draft.environment &&
    o.currency === draft.currency && o.accountId === draft.payload.accountId && o.purchaseId === draft.payload.purchaseId)
}

export function purchasePosition(ledger: LedgerState, draft: EventDraft): { advances: bigint; payments: bigint } | null {
  let advances = 0n
  let payments = 0n
  for (const event of ledger.events) {
    if (event.type === 'adjustment' && event.payload.supplierCreditSource === draft.payload.accountId &&
        event.payload.supplierCreditPurchase === draft.payload.purchaseId &&
        event.currency === draft.currency && event.environment === draft.environment) {
      const entry = activeJournal(ledger, event)
      if (!entry) continue
      const value = minorFromString(event.amountMinor)
      if (value === null || value <= 0n || journalNet(ledger, entry, 'supplier_advance') !== -value) return null
      advances -= value
      continue
    }
    if (event.payload.accountId !== draft.payload.accountId || event.payload.purchaseId !== draft.payload.purchaseId ||
        event.currency !== draft.currency || event.environment !== draft.environment) continue
    if (event.type !== 'payable.settled' && event.type !== 'purchase.recorded') continue
    const entry = activeJournal(ledger, event)
    if (!entry) continue
    const advance = journalNet(ledger, entry, 'supplier_advance')
    const amount = minorFromString(event.amountMinor)
    if (advance === null || amount === null) return null
    advances += advance
    if (event.type === 'payable.settled') payments += amount
  }
  return advances < 0n ? null : { advances, payments }
}
