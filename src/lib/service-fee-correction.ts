import { accountByCode, accountBySubtype } from './accounting/chart'
import { isDateClosed, postEvent, type Ctx } from './accounting/engine'
import { activeJournal } from './accounting/obligations'
import type { AppData, WorkOrder } from './types'
import type { CostError, ServiceCost } from './service-costs'
import {
  documentedFee,
  networkAlreadyRecorded,
  serviceFees,
  type FeeCorrection,
  type FeeDecision,
} from './service-fees'
import { expenseStatus } from './service-payments'

export function legacyFee(r: ServiceCost) {
  return (
    r.actual &&
    r.category === 'fee' &&
    r.source === 'expense' &&
    !r.serviceFee &&
    r.amountMinor !== '0' &&
    r.accountId === 'cost-' + r.id
  )
}

export function validDecision(x: FeeDecision) {
  return (
    typeof x.reason === 'string' &&
    x.reason.trim().length >= 3 &&
    x.reason.length <= 300 &&
    documentedFee(x.serviceFee, x.evidence, x.directTax) &&
    !x.evidence.trim().startsWith('OS-EXP-') &&
    x.evidence.trim().length >= 3
  )
}

// The original expense, liability, settlement and work-order row stay immutable.
// Only an evidenced, previously unclassified expense can be resolved here, once.
export function classifyFee(
  d: AppData,
  o: WorkOrder,
  r: ServiceCost,
  x: FeeDecision,
  day: string,
  ctx: Ctx,
): { correction: FeeCorrection; data: AppData } | CostError {
  if (!legacyFee(r) || r.state !== 'posted' || !validDecision(x)) return 'classification'
  if (!expenseStatus(d, o, r)) return 'ledger'
  if (isDateClosed(d.ledger, day, o.environment) || day < r.date) return 'period'
  const { serviceFee, directTax } = x
  const evidence = x.evidence.trim()
  const reason = x.reason.trim()
  if (serviceFee === 'network' && networkAlreadyRecorded(d, o, evidence)) return 'duplicate'
  const bill = d.accounts.find((a) => a.id === r.accountId)!
  const original = d.ledger.events.find((e) => e.id === r.eventId)!
  const entry = activeJournal(d.ledger, original)!
  const debit = entry.lines.find((l) => l.side === 'debit')
  const rule = serviceFees[serviceFee]
  const from = accountBySubtype(d.ledger, 'expense_operating')
  const to = accountBySubtype(d.ledger, rule.account)
  if (
    !from ||
    !to ||
    to.class !== 'expense' ||
    from.class !== 'expense' ||
    entry.lines.length !== 2 ||
    !debit ||
    debit.amountMinor !== r.amountMinor ||
    debit.accountCode !== from.code ||
    bill.category !== 'Outras despesas' ||
    bill.serviceFee ||
    original.payload.category !== bill.category ||
    original.payload.serviceFee ||
    (d.ledger.categoryMap[rule.category] && d.ledger.categoryMap[rule.category] !== rule.account) ||
    d.ledger.events.some((e) => e.payload.correctsEntryId === entry.id)
  )
    return 'ledger'
  const correction: FeeCorrection = {
    originalCategory: bill.category,
    originalEvent: original.id,
    originalJournal: entry.id,
    fromCode: from.code,
    toCode: to.code,
    serviceFee,
    reason,
    evidence,
    ...(directTax ? { directTax } : {}),
  }
  // Same account: audit the analytical decision, without a self-canceling journal.
  if (from.code === to.code) return { correction, data: d }
  const result = postEvent(
    d.ledger,
    {
      type: 'adjustment',
      source: { module: 'adjustment', recordId: r.id },
      orgId: d.ledger.orgId,
      environment: o.environment,
      occurredAt: ctx.now,
      accountingDate: day,
      currency: r.currency,
      amountMinor: r.amountMinor,
      confirmation: 'confirmed',
      idempotencyKey: 'work-cost:' + r.id + ':classify:' + entry.id,
      payload: {
        reason,
        reference: evidence,
        serviceFee,
        workOrderId: o.id,
        serviceCostId: r.id,
        correctsEntryId: entry.id,
        originalCategory: bill.category,
        category: rule.category,
        debit: to.subtype,
        credit: from.subtype,
        ...(directTax ? { directTax } : {}),
      },
    },
    ctx,
  )
  if (!result.ok || result.duplicate || !result.entryId || result.status !== 'posted') return 'ledger'
  return {
    correction: { ...correction, eventId: result.eventId, journalId: result.entryId },
    data: { ...d, ledger: result.ledger },
  }
}

export function validCorrection(d: AppData, o: WorkOrder, r: ServiceCost, c: FeeCorrection) {
  if (
    !legacyFee(r) ||
    !['posted', 'reversed'].includes(r.state) ||
    !validDecision(c) ||
    c.originalJournal !== r.journalId ||
    c.originalEvent !== r.eventId ||
    c.originalCategory !== 'Outras despesas' ||
    accountByCode(d.ledger, c.fromCode)?.subtype !== 'expense_operating' ||
    accountByCode(d.ledger, c.toCode)?.subtype !== serviceFees[c.serviceFee].account
  )
    return false
  const before = d.ledger.journal.find(
    (j) => j.id === r.journalId && j.eventId === r.eventId && j.orgId === d.ledger.orgId,
  )
  if (!before?.lines.some((l) => l.side === 'debit' && l.accountCode === c.fromCode && l.amountMinor === r.amountMinor))
    return false
  if (c.fromCode === c.toCode) return !c.eventId && !c.journalId
  const event = d.ledger.events.find((e) => e.id === c.eventId && e.type === 'adjustment' && e.orgId === d.ledger.orgId)
  if (
    !event ||
    event.amountMinor !== r.amountMinor ||
    event.currency !== r.currency ||
    event.environment !== o.environment ||
    event.payload.serviceCostId !== r.id ||
    event.payload.workOrderId !== o.id ||
    event.payload.correctsEntryId !== r.journalId ||
    event.payload.reference !== c.evidence ||
    event.payload.reason !== c.reason ||
    event.payload.serviceFee !== c.serviceFee ||
    event.payload.directTax !== c.directTax
  )
    return false
  const j = d.ledger.journal.find((v) => v.id === c.journalId && v.eventId === event.id && v.orgId === event.orgId)
  return (
    !!j &&
    j.lines.length === 2 &&
    j.lines.every((l) => l.amountMinor === r.amountMinor) &&
    j.lines.some((l) => l.side === 'credit' && l.accountCode === c.fromCode) &&
    j.lines.some((l) => l.side === 'debit' && l.accountCode === c.toCode) &&
    (r.state === 'posted' ? activeJournal(d.ledger, event) === j : d.ledger.journal.some((v) => v.reversalOf === j.id))
  )
}
