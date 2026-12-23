import type { Account, AccountSettlement, AppData, CurrencyCode, ReceiptInput, WorkOrder } from './types'
import { accountOutstandingMinor } from './account-balances'
import { isDateClosed, validateEntry, type Ctx } from './accounting/engine'
import { activeJournal, journalNet, settlementCapacity } from './accounting/obligations'
import { fromNumber, isCurrency, toDisplayNumber } from './accounting/money'
import { autoPost } from './accounting/autopost'
import { isValidIso } from './dates'
import { getNetwork } from './network'
import {
  advanceValid,
  amountMinor,
  balances,
  billing,
  currentReference,
  normalizeRef,
  potentialSales,
  recordAdvance,
  validReceipt,
  validSchedule,
  type ReceiptRequest,
} from './service-billing'

export type ReceiptError =
  | 'access'
  | 'precision'
  | 'amount'
  | 'excess'
  | 'date'
  | 'closed'
  | 'reference'
  | 'duplicate'
  | 'conflict'
  | 'paid'
  | 'canceled'
  | 'stale'
  | 'integrity'
  | 'source'
  | 'pending'
  | 'adapter'
  | 'storage'
  | 'review'
  | 'currency'
  | 'invalid'

export type ReceiptIntent = ReceiptRequest & { kind: 'advance' | 'receivable'; operationId: string }
export type ReceiptResult =
  | { ok: false; code: ReceiptError }
  | { ok: true; receiptId: string; eventId: string; journalId: string; replayed: boolean }
type Outcome = { result: ReceiptResult; next?: AppData }
type Settle = (d: AppData, id: string, amount: number, date: string) => AppData
type Input = ReceiptRequest & { kind: 'advance' | 'receivable' }
const fail = (code: ReceiptError): Outcome => ({ result: { ok: false, code } })

export function receiptIssue(
  r: ReceiptInput,
  currency: CurrencyCode,
  from: string,
  today: string,
  due: bigint,
): ReceiptError | undefined {
  if (!isCurrency(currency)) return 'currency'
  if (r.amountMinor === '0' || r.amountMinor?.startsWith('-')) return 'amount'
  const value = amountMinor(r.amountMinor)
  if (!value || fromNumber(toDisplayNumber(value, currency), currency) !== value) return 'precision'
  if (value > due) return 'excess'
  if (!isValidIso(r.date) || r.date < from || r.date > today) return 'date'
  if (typeof r.reference !== 'string' || !normalizeRef(r.reference) || r.reference.length > 100) return 'reference'
  if (!validReceipt(r, currency, from, today)) return 'invalid'
}
function sameReceipt(a: ReceiptInput, b: ReceiptInput) {
  return (
    a.amountMinor === b.amountMinor &&
    a.method === b.method &&
    a.date === b.date &&
    normalizeRef(a.reference) === normalizeRef(b.reference) &&
    (a.notes ?? '').trim() === (b.notes ?? '').trim()
  )
}

// A success receipt always points to an existing active posting and its one cash movement.
// The same check runs for a new commit and for a lost-ack retry.
function proof(d: AppData, input: Input, id: string, replayed: boolean): Outcome {
  const r = input.receipt,
    advance = input.kind === 'advance',
    network = getNetwork()
  const events = d.ledger.events.filter(
    (e) =>
      e.environment === network &&
      e.orgId === d.ledger.orgId &&
      (advance
        ? e.type === 'customer.advance' && e.payload.workOrderId === input.id && e.payload.advanceId === id
        : e.type === 'receivable.settled' &&
          e.payload.accountId === input.id &&
          e.payload.settlementId === id &&
          e.payload.settleIn === 'cash'),
  )
  const event = events[0],
    journal = event && activeJournal(d.ledger, event)
  const cash = d.entries.filter(
    (e) =>
      e.sourceKind === (advance ? 'work-order' : 'account') &&
      e.sourceId === input.id &&
      e.environment === network &&
      e.settlementId === id,
  )
  const amount = amountMinor(r.amountMinor)
  const sequence = advance
    ? (d.workOrders
        .find((o) => o.id === input.id && o.environment === network)
        ?.advances?.findIndex((x) => x.id === id) ?? -1) + 1
    : d.accounts.find((a) => a.id === input.id)?.settlements?.find((s) => s.id === id)?.sequence
  const key = advance ? 'order:' + input.id + ':advance:' + sequence : 'account:' + input.id + ':settle:' + sequence
  if (
    !amount ||
    !sequence ||
    events.length !== 1 ||
    !journal ||
    journal.idempotencyKey !== key ||
    event.idempotencyKey !== key ||
    event.source.recordId !== input.id ||
    event.payload.cashEntryId !== journal.links.cashEntryId ||
    (!advance && journal.links.accountId !== input.id) ||
    event.amountMinor !== r.amountMinor ||
    event.accountingDate !== r.date ||
    journal.accountingDate !== r.date ||
    cash.length !== 1 ||
    cash[0].id !== journal.links.cashEntryId ||
    cash[0].date !== r.date ||
    cash[0].type !== 'in' ||
    cash[0].currency !== event.currency ||
    fromNumber(cash[0].amount, event.currency) !== amount ||
    journalNet(d.ledger, journal, 'cash') !== amount ||
    journalNet(d.ledger, journal, advance ? 'customer_advance' : 'receivable') !== -amount ||
    validateEntry(d.ledger, journal).length
  )
    return fail('integrity')
  return {
    result: { ok: true, receiptId: id, eventId: event.id, journalId: journal.id, replayed },
    ...(!replayed ? { next: d } : {}),
  }
}

function advance(d: AppData, w: WorkOrder, input: Input, ctx: Ctx, day: string): Outcome {
  if (w.status === 'canceled') return fail('canceled')
  const existing = input.operationId && w.advances?.find((x) => x.operationId === input.operationId)
  if (existing)
    return sameReceipt(existing, input.receipt) && advanceValid(d, w, existing)
      ? proof(d, input, existing.id, true)
      : fail('conflict')
  const { due, state } = billing(d, w)
  if (state === 'review' || due === null) return fail('integrity')
  if (state !== 'unbilled' || String(due) !== input.expected) return fail('stale')
  if (potentialSales(d, w).length) return fail('review')
  const r = input.receipt
  const issue = receiptIssue(r, w.currency, w.advances?.slice(-1)[0]?.date ?? w.date, day, due)
  if (issue) return fail(issue)
  if (w.advances?.some((a) => normalizeRef(a.reference) === normalizeRef(r.reference))) return fail('duplicate')
  if (isDateClosed(d.ledger, r.date, w.environment)) return fail('closed')
  if (!d.ledger.flags.adapters.sales || !d.ledger.flags.adapters.payables) return fail('adapter')
  const next = recordAdvance(d, w, input, ctx, day)
  const added = next?.workOrders.find((o) => o.id === w.id && o.environment === w.environment)?.advances?.slice(-1)[0]
  return next && added ? proof(next, input, added.id, false) : fail('integrity')
}

function collect(
  d: AppData,
  a: Account,
  input: Input,
  ctx: Ctx,
  day: string,
  settle: Settle,
  checkout: boolean,
): Outcome {
  const currency = a.currency,
    r = input.receipt
  if (a.kind !== 'receivable' || !['sale', 'manual'].includes(a.source)) return fail('access')
  if (a.canceledAt) return fail('canceled')
  if (!isCurrency(currency)) return fail('currency')
  const sales =
    a.source === 'sale'
      ? d.sales.filter((s) => s.id === a.sourceId && s.accountId === a.id && s.environment === a.environment)
      : []
  const sale = sales[0]
  if (sale?.canceledAt) return fail('canceled')
  if (
    a.source === 'sale' &&
    (sales.length !== 1 || sale.customerId !== a.contactId || sale.total !== a.amount || sale.currency !== currency)
  )
    return fail('source')
  const history = a.settlements ?? []
  const existing = input.operationId && history.find((x) => x.operationId === input.operationId)
  if (existing)
    return existing.administrative &&
      !existing.verified &&
      !existing.rail &&
      !existing.treasuryTx &&
      sameReceipt(existing.administrative, r) &&
      existing.date === r.date &&
      String(fromNumber(existing.amount, currency)) === r.amountMinor
      ? proof(d, input, existing.id, true)
      : fail('conflict')
  const due = accountOutstandingMinor(a)
  if (due === null || due < 0n || (a.status === 'paid') !== (due === 0n)) return fail('integrity')
  if (a.status === 'paid') return fail('paid')
  if (a.status !== 'open' || String(due) !== input.expected) return fail('stale')
  const from = history.reduce(
    (latest, s) => (s.date > latest ? s.date : latest),
    sale?.date ?? a.issuedAt ?? (history.length ? '0001-01-01' : day),
  )
  const issue = receiptIssue(r, currency, from, day, due)
  if (issue) return fail(issue)
  if (!currentReference(d, a, r)) return fail('duplicate')
  if (!d.ledger.flags.adapters.payables) return fail('adapter')
  if (isDateClosed(d.ledger, r.date, a.environment)) return fail('closed')
  if (d.requests.some((q) => q.accountId === a.id && q.status === 'open' && q.paymentRail === 'gateway_direct'))
    return fail('pending')
  if (
    history.some((s) => !s.id || !isValidIso(s.date) || s.amount <= 0 || !Number.isFinite(s.amount)) ||
    new Set(history.map((s) => s.id)).size !== history.length ||
    new Set(history.map((s) => s.sequence)).size !== history.length ||
    history.some((s) => !Number.isSafeInteger(s.sequence) || s.sequence < 1)
  )
    return fail('integrity')
  // An advance has already reduced the title once. The schedule allocates that net amount.
  if (sale?.workOrderId) {
    const orders = d.workOrders.filter((o) => o.id === sale.workOrderId && o.environment === a.environment)
    const info = orders.length === 1 && billing(d, orders[0])
    if (!info || info.state === 'review' || info.account?.id !== a.id || info.due !== due) return fail('integrity')
  }
  // Only the in-invoice receipt, if present, can reduce the original installment
  // schedule beyond applied advances. The rest of the history consumes that schedule.
  if (a.installments?.length) {
    const base = history.filter((s) => !s.advanceId).reduce((sum, s) => sum + fromNumber(s.amount, currency)!, due)
    const first = history.find((s) => !s.advanceId)
    const atCheckout =
      first?.administrative && first.date === sale?.date
        ? fromNumber(first.amount, currency)
        : !first && checkout && sale?.date === r.date
          ? BigInt(r.amountMinor)
          : null
    if (!validSchedule(a.installments, base) && (!atCheckout || !validSchedule(a.installments, base - atCheckout)))
      return fail('integrity')
  }
  const value = BigInt(r.amountMinor)
  const next = settle(d, a.id, toDisplayNumber(value, currency), r.date)
  if (next === d) return fail('integrity')
  const updated = next.accounts.find((x) => x.id === a.id)!
  const receipt = updated.settlements?.slice(-1)[0]
  if (!receipt || accountOutstandingMinor(updated) !== due - value || (updated.status === 'paid') !== (due === value))
    return fail('integrity')
  // At checkout the schedule already excludes today's receipt. Check the remaining
  // allocation after the tentative payment, before publishing either change.
  const allocated = balances(updated)
  if (
    updated.installments?.length &&
    (!allocated.length ||
      allocated.some((x, i) => !isValidIso(x.dueDate) || (i > 0 && allocated[i - 1].dueDate >= x.dueDate)) ||
      allocated.reduce((v, x) => v + x.balance, 0n) !== due - value)
  )
    return fail('integrity')
  const dueDate = allocated.find((row) => row.balance > 0n)?.dueDate ?? updated.dueDate
  const marked: AccountSettlement = {
    ...receipt,
    administrative: r,
    recordedAt: ctx.now,
    ...(input.operationId ? { operationId: input.operationId } : {}),
  }
  const posted = autoPost(
    d,
    {
      ...next,
      entries: next.entries.map((e) =>
        e.settlementId === receipt.id && e.sourceId === a.id
          ? { ...e, description: e.description + ' · ' + r.reference }
          : e,
      ),
      accounts: next.accounts.map((x) => (x !== updated ? x : { ...x, dueDate, settlements: [...history, marked] })),
    },
    { today: day, actorId: ctx.actor.id, now: ctx.now },
  )
  const result = proof(posted, input, receipt.id, false)
  if (!result.result.ok) return result
  const event = posted.ledger.events.find(
    (e) => e.payload.settlementId === receipt.id && e.type === 'receivable.settled',
  )!
  if (settlementCapacity(posted.ledger, event) !== due - value) return fail('integrity')
  return result
}

/** Executed on the latest head inside the existing transaction/lock, never on a cached UI account. */
export function applyReceipt(
  d: AppData,
  input: Input,
  ctx: Ctx,
  day: string,
  settle: Settle,
  checkout = false,
): Outcome {
  if (ctx.actor.kind === 'agent' || !d.ledger.orgId || !input.id) return fail('access')
  if (
    input.operationId !== undefined &&
    (typeof input.operationId !== 'string' || !input.operationId.trim() || input.operationId.length > 128)
  )
    return fail('invalid')
  if (input.operationId) {
    const seen =
      d.accounts.some(
        (a) =>
          a.environment === getNetwork() &&
          (input.kind !== 'receivable' || a.id !== input.id) &&
          a.settlements?.some((s) => s.operationId === input.operationId),
      ) ||
      d.workOrders.some(
        (w) =>
          w.environment === getNetwork() &&
          (input.kind !== 'advance' || w.id !== input.id) &&
          w.advances?.some((s) => s.operationId === input.operationId),
      )
    if (seen) return fail('conflict')
  }
  const r = input.receipt
  if (
    !r ||
    typeof r.reference !== 'string' ||
    typeof r.amountMinor !== 'string' ||
    typeof r.date !== 'string' ||
    (r.notes !== undefined && typeof r.notes !== 'string')
  )
    return fail('invalid')
  // Copy only the administrative fields. No caller-supplied Treasury or verification metadata.
  input = {
    ...input,
    receipt: {
      date: r.date,
      method: r.method,
      amountMinor: r.amountMinor,
      reference: r.reference.trim(),
      ...(r.notes?.trim() ? { notes: r.notes.trim() } : {}),
    },
  }
  if (input.kind === 'advance') {
    const rows = d.workOrders.filter((w) => w.id === input.id && w.environment === getNetwork())
    return rows.length === 1 ? advance(d, rows[0], input, ctx, day) : fail('access')
  }
  const rows = d.accounts.filter((a) => a.id === input.id)
  if (input.kind !== 'receivable' || rows.length !== 1 || rows[0].environment !== getNetwork()) return fail('access')
  return collect(d, rows[0], input, ctx, day, settle, checkout)
}
