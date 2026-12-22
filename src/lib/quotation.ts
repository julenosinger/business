import { allocationIdentity, validPurposes } from './order-builder'
import { isCurrency, minorFromString } from './accounting/money'
import { saleBreakdown } from './sale-pricing'
import type { CurrencyCode, WorkOrder, WorkOrderLine } from './types'

type Line = Pick<WorkOrderLine, 'qty' | 'price' | 'discount'>

// The line prices belong to this document. Never fetch today's catalog prices or
// reconstruct a historical gross price from an unrelated net amount.
export function quotation(items: readonly Line[], currency: CurrencyCode, recorded?: number) {
  if (
    !isCurrency(currency) ||
    !Array.isArray(items) ||
    !items.length ||
    items.some(
      (i: Line) =>
        !i ||
        !Number.isFinite(i.qty) ||
        i.qty <= 0 ||
        !Number.isFinite(i.price) ||
        i.price < 0 ||
        (i.discount !== undefined && (!Number.isFinite(i.discount) || i.discount < 0)),
    )
  )
    return null
  const net = saleBreakdown(items, currency)
  if (!net || (recorded !== undefined && net.total !== recorded)) return null
  const before = saleBreakdown(
    items.map(({ price, qty }: Line) => ({ price, qty })),
    currency,
  )
  if (!before) return null
  const gross = before.subtotals.reduce((sum, n) => sum + n, 0n)
  const total = net.subtotals.reduce((sum, n) => sum + n, 0n)
  return { gross, discount: gross - total, net: total, grossLines: before.subtotals, netLines: net.subtotals }
}

export interface QuoteSnapshot {
  noCharge?: string
  at?: string
  actor?: string
  customerId: string
  currency: CurrencyCode
  total: number
  items: WorkOrderLine[]
}

const terms = (q: QuoteSnapshot) =>
  JSON.stringify([
    q.customerId,
    q.currency,
    q.total,
    q.noCharge,
    q.items.map((i) => [i.serviceId, i.productId, i.name, i.description, i.qty, i.price, i.discount ?? 0, allocationIdentity(i.use),i.task]),
  ])

export const snapshot = ({ customerId, currency, items, total,noCharge }: QuoteSnapshot) => ({
  ...(noCharge ? {noCharge} : {}),
  customerId,
  currency,
  total,
  items: structuredClone(items),
})

// Snapshot only commercial edits. A legacy draft edited today may have an older
// net total without line evidence. Its prior items have no invented capture date.
export function quoteRevisions(previous: WorkOrder | undefined, next: WorkOrder, actor: string, at: string) {
  if (previous && terms(previous) === terms(next)) return previous.quoteRevisions
  const prior =
    previous?.quoteRevisions ??
    (previous && quotation(previous.items, previous.currency, previous.total) ? [snapshot(previous)] : [])
  return [...prior, { ...snapshot(next), at, actor }]
}

export function validQuoteHistory(o: WorkOrder) {
  if (o.quoteRevisions === undefined) return true
  const list = o.quoteRevisions
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every(
      (q, i) =>
        q &&
        q.currency === o.currency &&
        typeof q.customerId === 'string' &&
        !!q.customerId &&
        ((i === 0 && q.at === undefined && q.actor === undefined) ||
          (typeof q.at === 'string' &&
            Number.isFinite(Date.parse(q.at)) &&
            typeof q.actor === 'string' &&
            !!q.actor)) &&
        Number.isFinite(q.total) &&
        !!quotation(q.items, q.currency, q.total) && validPurposes(q.items,false) &&
        q.items.every(
          (item) =>
            typeof item.name === 'string' && Number.isSafeInteger(item.qty) && !!(item.productId || item.serviceId),
        ),
    ) &&
    !!quotation(o.items, o.currency, o.total) &&
    terms(list[list.length - 1]) === terms(o)
  )
}

export function originalNet(o: WorkOrder) {
  return typeof o.originalQuoteMinor === 'string' && /^\d{1,16}$/.test(o.originalQuoteMinor)
    ? minorFromString(o.originalQuoteMinor)
    : null
}
