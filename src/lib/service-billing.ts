import type {
  Account,
  AccountSettlement,
  AppData,
  CurrencyCode,
  Installment,
  OrderTerms,
  ReceiptInput,
  Sale,
  WorkOrder,
} from './types'
import {allocationIdentity} from './order-builder'
import { accountOutstandingMinor } from './account-balances'
import { isValidIso, addMonthsIso } from './dates'
import { fromNumber, toDisplayNumber } from './accounting/money'
import { activeJournal, journalNet } from './accounting/obligations'
import { defaultChart } from './accounting/chart'
import { postEvent, type Ctx } from './accounting/engine'
import { advanceOrder, orderItemKey } from './work-orders'
import { saleBreakdown } from './sale-pricing'

export interface ReceiptRequest {
  operationId?: string
  id: string
  expected: string
  receipt: ReceiptInput
  approve?: boolean
}
export interface ReviewRequest {
  orderId: string
  saleId: string
  decision: 'linked' | 'distinct'
  evidence: string
}
export function amountMinor(s: string | undefined) {
  return typeof s === 'string' && /^[1-9]\d{0,15}$/.test(s) && BigInt(s) <= BigInt(Number.MAX_SAFE_INTEGER)
    ? BigInt(s)
    : null
}
export const normalizeRef = (ref: string) => ref.trim().normalize('NFKC').replace(/\s+/g, ' ').toUpperCase()
export function validReceipt(r: ReceiptInput, c: CurrencyCode, from: string, today: string) {
  const value = amountMinor(r.amountMinor)
  return (
    !!value &&
    fromNumber(toDisplayNumber(value, c), c) === value &&
    ['dinheiro', 'pix', 'cartao', 'transfer'].includes(r.method) &&
    isValidIso(r.date) &&
    r.date >= from &&
    r.date <= today &&
    typeof r.reference === 'string' &&
    normalizeRef(r.reference).length > 0 &&
    r.reference.length <= 100 &&
    (r.notes === undefined || (typeof r.notes === 'string' && r.notes.length <= 400))
  )
}
export function advanceTotal(o: WorkOrder) {
  let sum = 0n
  const ids = new Set<string>()
  for (const r of o.advances ?? []) {
    const value = amountMinor(r.amountMinor)
    if (value === null || ids.has(r.id)) return null
    ids.add(r.id)
    sum += value
  }
  const total = fromNumber(o.total, o.currency)
  return total !== null && sum <= total ? sum : null
}

import {merchandiseOnly} from './trade-freight'
export function division(total: bigint, count: number, due: string): Installment[] {
  if (!Number.isInteger(count) || count < 1 || count > 120 || total < BigInt(count) || !isValidIso(due)) return []
  const unit = total / BigInt(count)
  return Array.from({ length: count }, (_, i) => ({
    amountMinor: String(unit + (BigInt(i) < total % BigInt(count) ? 1n : 0n)),
    dueDate: addMonthsIso(due, i),
  }))
}
export function validSchedule(rows: Installment[], total: bigint) {
  return (
    rows.length <= 120 &&
    rows.every(
      (x, i) => amountMinor(x.amountMinor) !== null && isValidIso(x.dueDate) && (!i || x.dueDate > rows[i - 1].dueDate),
    ) &&
    rows.reduce((s, x) => s + BigInt(x.amountMinor), 0n) === total
  )
}
// Installments allocate the same open balance, oldest due first. No extra account or settlement.
export function balances(a: Account) {
  const rows = a.installments
  const outstanding = accountOutstandingMinor(a)
  if (!rows?.length || outstanding === null || outstanding < 0n) return []
  let left = outstanding
  const result = []
  for (const row of rows.slice().reverse()) {
    const amount = amountMinor(row.amountMinor)
    if (amount === null) return []
    const balance = left > amount ? amount : left
    result.unshift({ ...row, balance })
    left -= balance
  }
  return left === 0n ? result : []
}
export function advanceValid(d: AppData, o: WorkOrder, r: NonNullable<WorkOrder['advances']>[number]) {
  const e = d.ledger.events.find(
    (x) =>
      x.id === r.eventId &&
      x.type === 'customer.advance' &&
      x.environment === o.environment &&
      x.currency === o.currency &&
      x.payload.customerId === o.customerId &&
      x.payload.workOrderId === o.id &&
      x.accountingDate === r.date &&
      x.payload.advanceId === r.id &&
      x.amountMinor === r.amountMinor,
  )
  const j = e && activeJournal(d.ledger, e)
  const amount = amountMinor(r.amountMinor)
  return !!(
    j &&
    amount &&
    journalNet(d.ledger, j, 'customer_advance') === -amount &&
    journalNet(d.ledger, j, 'cash') === amount &&
    d.entries.some(
      (x) =>
        x.id === j.links.cashEntryId &&
        x.environment === o.environment &&
        x.sourceKind === 'work-order' &&
        x.sourceId === o.id &&
        x.settlementId === r.id &&
        x.currency === o.currency &&
        x.date === r.date &&
        x.type === 'in' &&
        fromNumber(x.amount, o.currency) === amount,
    )
  )
}

function sameLines(o: WorkOrder, s: Sale) {
  if (merchandiseOnly(s) !== o.total || s.items.length !== o.items.length) return false
  const prices = (items: Sale['items'] | WorkOrder['items']) =>
    items.map((i) => JSON.stringify([orderItemKey(i), i.qty, i.price, i.discount ?? 0, ...(s.workOrderId ? [allocationIdentity(i.use)] : [])])).sort()
  return JSON.stringify(prices(o.items)) === JSON.stringify(prices(s.items))
}
export function potentialSales(d: AppData, o: WorkOrder) {
  if (o.saleId || o.status === 'canceled') return []
  return d.sales.filter(
    (s) =>
      s.environment === o.environment &&
      s.currency === o.currency &&
      !s.canceledAt &&
      !s.workOrderId &&
      !s.appointmentId &&
      (!s.customerId || s.customerId === o.customerId) &&
      !d.workOrders.some((other) => other.saleId === s.id && other.environment === o.environment) &&
      !o.reviews?.some((r) => r.saleId === s.id) &&
      sameLines(o, s),
  )
}
export function billing(d: AppData, o: WorkOrder) {
  const related = d.sales.filter(
    (s) => s.environment === o.environment && (s.workOrderId === o.id || (!!o.saleId && s.id === o.saleId)),
  )
  const sale = related.length === 1 ? related[0] : undefined
  const linked =
    sale &&
    (sale.workOrderId === o.id ||
      (!sale.workOrderId && o.reviews?.some((r) => r.saleId === sale.id && r.decision === 'linked')))
  const accounts = sale?.accountId
    ? d.accounts.filter(
        (a) =>
          a.id === sale.accountId &&
          a.environment === o.environment &&
          a.source === 'sale' &&
          a.kind === 'receivable' &&
          (!a.sourceId || a.sourceId === sale.id) &&
          (!a.contactId || a.contactId === o.customerId) &&
          a.currency === o.currency &&
          a.amount === sale.total,
      )
    : []
  const account = accounts.length === 1 ? accounts[0] : undefined
  const total = fromNumber(sale?.total??o.total, o.currency)
  const advanced = advanceTotal(o)
  const mismatch =
    (!!o.saleId || related.length > 0) &&
    (!sale ||
      !linked ||
      sale.id !== o.saleId ||
      sale.currency !== o.currency ||
      (sale.customerId && sale.customerId !== o.customerId) ||
      !sameLines(o, sale) ||
      (!!sale.accountId && !account))
  const immediate =
    sale &&
    !sale.accountId &&
    d.entries.some(
      (e) =>
        e.environment === o.environment &&
        e.sourceKind === 'sale' &&
        e.sourceId === sale.id &&
        e.type === 'in' &&
        e.amount === sale.total &&
        e.currency === o.currency,
    )
  const due = account
    ? accountOutstandingMinor(account)
    : sale
      ? immediate
        ? 0n
        : null
      : total !== null && advanced !== null
        ? total - advanced
        : null
  const applied = account?.settlements?.filter((s) => s.advanceId) ?? []
  const detached =
    sale &&
    (applied.length !== (o.advances ?? []).length ||
      o.advances?.some(
        (r) =>
          !applied.some(
            (s) => s.id === r.id && s.advanceId === r.id && String(fromNumber(s.amount, o.currency)) === r.amountMinor,
          ),
      ))
  const inconsistent =
    detached ||
    mismatch ||
    total === null ||
    advanced === null ||
    due === null ||
    due < 0n ||
    due > total ||
    (account && (account.status === 'paid') !== (due === 0n)) ||
    o.advances?.some((r) => !advanceValid(d, o, r))
  const state =
    sale?.canceledAt || account?.canceledAt
      ? 'reversed'
      : inconsistent
        ? 'review'
        : !sale
          ? 'unbilled'
          : due === 0n
            ? 'paid'
            : due < total
              ? 'partial'
              : 'invoiced'
  return {
    sale: mismatch ? undefined : sale,
    account: mismatch ? undefined : account,
    total,
    advanced,
    due: inconsistent || state === 'reversed' ? null : due,
    state,
  }
}

export function reviewStandalone(d: AppData, o: WorkOrder, input: ReviewRequest, ctx: Ctx): AppData | null {
  const sale = potentialSales(d, o).find((s) => s.id === input.saleId)
  if (
    !sale ||
    o.status !== 'completed' ||
    o.id !== input.orderId ||
    !['linked', 'distinct'].includes(input.decision) ||
    input.evidence.trim().length < 6 ||
    input.evidence.length > 400 ||
    billing(d, o).state !== 'unbilled'
  )
    return null
  const link = input.decision === 'linked'
  if (link) {
    const ev = d.ledger.events.filter(
      (e) =>
        e.type === 'sale.recorded' &&
        e.source.recordId === sale.id &&
        e.environment === o.environment &&
        e.currency === o.currency &&
        e.amountMinor === String(fromNumber(sale.total, o.currency)) &&
        activeJournal(d.ledger, e),
    )
    if (
      o.advances?.length ||
      ev.length !== 1 ||
      !saleBreakdown(sale.items, o.currency) ||
      saleBreakdown(sale.items, o.currency)?.total !== sale.total
    )
      return null
  }
  const updated: WorkOrder = {
    ...o,
    ...(link ? { saleId: sale.id } : {}),
    reviews: [
      ...(o.reviews ?? []),
      { saleId: sale.id, decision: input.decision, evidence: input.evidence.trim(), at: ctx.now, actor: ctx.actor.id },
    ],
  }
  if (link && billing(d, updated).state === 'review') return null
  return { ...d, workOrders: d.workOrders.map((w) => (w === o ? updated : w)) }
}

export function recordAdvance(
  d: AppData,
  o: WorkOrder,
  request: ReceiptRequest,
  ctx: Ctx,
  today: string,
): AppData | null {
  const { receipt: r, expected } = request
  const { state, due } = billing(d, o)
  if (
    request.id !== o.id ||
    !d.ledger.flags.adapters.sales ||
    !d.ledger.flags.adapters.payables ||
    state !== 'unbilled' ||
    due === null ||
    String(due) !== expected ||
    !validReceipt(r, o.currency, o.advances?.[o.advances.length - 1]?.date ?? o.date, today) ||
    BigInt(r.amountMinor) > due ||
    !d.contacts.some((c) => c.kind === 'customer' && c.id === o.customerId && c.environment === o.environment) ||
    o.advances?.some((a) => normalizeRef(a.reference) === normalizeRef(r.reference))
  )
    return null
  const order =
    request.approve && o.status === 'draft' ? advanceOrder(o, 'approved', ctx.now, undefined, d.settings.accountingTimeZone, d) : request.approve ? null : o
  if (!order || !['approved', 'in_progress', 'completed'].includes(order.status) || potentialSales(d, order).length)
    return null
  const id = crypto.randomUUID(),
    cashEntryId = crypto.randomUUID()
  let ledger = d.ledger
  // Add the liability only upon a reviewed advance. Never reclassify an existing chart code.
  if (!ledger.chart.some((a) => a.subtype === 'customer_advance')) {
    const account = defaultChart().find((a) => a.subtype === 'customer_advance')
    if (!account || ledger.chart.some((a) => a.code === account.code)) return null
    const parent = ledger.chart.some((a) => a.code === account.parent && a.class === 'liability')
      ? account.parent
      : undefined
    ledger = { ...ledger, chart: [...ledger.chart, { ...account, parent }] }
  }
  const post = postEvent(
    ledger,
    {
      type: 'customer.advance',
      source: { module: 'receivables', recordId: o.id },
      orgId: ledger.orgId,
      environment: o.environment,
      occurredAt: ctx.now,
      accountingDate: r.date,
      currency: o.currency,
      amountMinor: r.amountMinor,
      confirmation: 'confirmed',
      idempotencyKey: 'order:' + o.id + ':advance:' + ((o.advances?.length ?? 0) + 1),
      payload: { advanceId: id, cashEntryId, workOrderId: o.id, customerId: o.customerId, method: r.method },
    },
    ctx,
  )
  if (!post.ok || post.duplicate || post.status !== 'posted') return null
  const advance = {
    ...r,
    id,
    eventId: post.eventId,
    recordedAt: ctx.now,
    ...(request.operationId ? { operationId: request.operationId } : {}),
  }
  const next: AppData = {
    ...d,
    ledger: post.ledger,
    workOrders: d.workOrders.map((w) => (w === o ? { ...order, advances: [...(o.advances ?? []), advance] } : w)),
    entries: [
      {
        id: cashEntryId,
        type: 'in',
        category: 'customer_advance',
        description: 'OS ' + o.id + ' · ' + o.customerName + ' · ' + r.reference,
        amount: toDisplayNumber(BigInt(r.amountMinor), o.currency),
        date: r.date,
        currency: o.currency,
        sourceKind: 'work-order',
        sourceId: o.id,
        settlementId: id,
        environment: o.environment,
      },
      ...d.entries,
    ],
  }
  return advanceValid(next, o, advance) ? next : null
}

export function postApplications(d: AppData, o: WorkOrder, account: Account, ctx: Ctx, date: string) {
  let ledger = d.ledger
  const settlements: AccountSettlement[] = []
  for (const r of o.advances ?? []) {
    if (!advanceValid(d, o, r)) return null
    const sequence = settlements.length + 1
    const post = postEvent(
      ledger,
      {
        orgId: ledger.orgId,
        environment: o.environment,
        source: { module: 'receivables', recordId: account.id },
        occurredAt: ctx.now,
        type: 'receivable.settled',
        accountingDate: date,
        currency: o.currency,
        amountMinor: r.amountMinor,
        confirmation: 'confirmed',
        idempotencyKey: 'account:' + account.id + ':settle:' + sequence,
        payload: {
          accountId: account.id,
          workOrderId: o.id,
          customerId: o.customerId,
          advanceId: r.id,
          settlementId: r.id,
          settleIn: 'customer_advance',
        },
      },
      ctx,
    )
    if (!post.ok || post.duplicate || post.status !== 'posted') return null
    ledger = post.ledger
    settlements.push({
      id: r.id,
      advanceId: r.id,
      amount: toDisplayNumber(BigInt(r.amountMinor), o.currency),
      date,
      sequence,
      recordedAt: ctx.now,
    })
  }
  if (!settlements.length) return d
  const paid = advanceTotal(o) === fromNumber(account.amount, o.currency)
  return {
    ...d,
    ledger,
    accounts: d.accounts.map((a) =>
      a === account ? { ...a, settlements, ...(paid ? { status: 'paid' as const, paidAt: date } : {}) } : a,
    ),
  }
}

export function currentReference(d: AppData, a: Account, r: ReceiptInput) {
  const ref = normalizeRef(r.reference)
  return (
    !a.settlements?.some((s) => s.administrative && normalizeRef(s.administrative.reference) === ref) &&
    !(
      a.source === 'sale' &&
      d.workOrders.some(
        (o) =>
          o.environment === a.environment &&
          o.saleId &&
          o.saleId === a.sourceId &&
          o.advances?.some((s) => normalizeRef(s.reference) === ref),
      )
    )
  )
}

export function checkoutTerms(d: AppData, o: WorkOrder, terms: OrderTerms | undefined, date: string, shipping = 0n) {
  const { due:base, advanced, state } = billing(d, o)
  const due=base===null||shipping<0n?null:base+shipping
  if (
    state !== 'unbilled' ||
    due === null ||
    advanced === null ||
    potentialSales(d, o).length ||
    (advanced > 0n && !terms) ||
    (terms && terms.expectedAdvance !== String(advanced))
  )
    return null
  const r = terms?.receipt
  if (
    r &&
    (!validReceipt(r, o.currency, date, date) ||
      BigInt(r.amountMinor) > due ||
      o.advances?.some((a) => normalizeRef(a.reference) === normalizeRef(r.reference)))
  )
    return null
  const balance = due - BigInt(r?.amountMinor ?? '0')
  if (
    terms?.installments &&
    ((terms.installments.length > 0 && terms.installments[0].dueDate < date) ||
      !validSchedule(terms.installments, balance))
  )
    return null
  return { balance, advanced, receipt: r }
}
