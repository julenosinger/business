import {customerCharge,merchandiseOnly} from './trade-freight'
import { activeJournal, journalNet } from './accounting/obligations'
import { fromNumber } from './accounting/money'
import { serviceRevenueMinor, saleBreakdown } from './sale-pricing'
import type { AppData, Entry, Sale } from './types'

function unique<T>(matches: T[]) {
  return matches.length === 1 ? matches[0] : undefined
}

// Never reconstruct a sale from an amount, similar name, free text or time.
export function entrySale(d: AppData, e: Pick<Entry, 'sourceId' | 'sourceKind' | 'environment'>) {
  if (!e.sourceId || !e.environment || e.environment === 'unassigned') return
  const sales = d.sales.filter((s) => s.environment === e.environment)
  if (e.sourceKind === 'sale') return unique(sales.filter((s) => s.id === e.sourceId))
  if (e.sourceKind !== 'account') return
  const a = unique(d.accounts.filter((a) => a.environment === e.environment && a.id === e.sourceId))
  if (a?.source !== 'sale' || a.kind !== 'receivable') return
  return unique(sales.filter((s) => s.accountId === a.id && (!a.sourceId || s.id === a.sourceId)))
}

export function traceSale(d: AppData, s: Sale) {
  const currency = s.currency
  if (!currency || !s.items?.length || s.items.some((i) => !i.name || Boolean(i.productId) === Boolean(i.serviceId)))
    return
  const net = saleBreakdown(s.items, currency)
  const gross = saleBreakdown(
    s.items.map(({ qty, price }) => ({ qty, price })),
    currency,
  )
  if (!gross || !net || net.total !== merchandiseOnly(s)) return
  const services = s.items.filter((i) => i.serviceId).length
  const kind = !services ? 'product' : services === s.items.length ? 'service' : 'mixed'
  const account =
    s.accountId &&
    unique(
      d.accounts.filter(
        (a) =>
          a.id === s.accountId &&
          a.environment === s.environment &&
          a.source === 'sale' &&
          a.kind === 'receivable' &&
          (!a.sourceId || a.sourceId === s.id),
      ),
    )
  const event = unique(
    d.ledger.events.filter(
      (e) =>
        e.orgId === d.ledger.orgId &&
        e.environment === s.environment &&
        e.type === 'sale.recorded' &&
        e.source.recordId === s.id &&
        e.currency === currency,
    ),
  )
  return { kind, currency, gross, net, account: account || undefined, event }
}

export function saleProof(d: AppData, s: Sale) {
  if (s.canceledAt || !s.currency) return
  const event = unique(
    d.ledger.events.filter(
      (e) =>
        e.type === 'sale.recorded' &&
        e.environment === s.environment &&
        e.source.recordId === s.id &&
        e.currency === s.currency &&
        e.orgId === d.ledger.orgId &&
        activeJournal(d.ledger, e),
    ),
  )
  const journal = event && activeJournal(d.ledger, event)
  const shipping=customerCharge(s)
  const services = serviceRevenueMinor(s.items, merchandiseOnly(s)??-1, s.currency)
  const total = fromNumber(s.total, s.currency)
  if (
    !event ||
    !journal ||
    services === null ||
    total === null ||
    String(total) !== event.amountMinor ||
    journalNet(d.ledger, journal, 'revenue_services') !== -services ||
    journalNet(d.ledger, journal, 'revenue_sales') !== services + shipping - total ||
    journalNet(d.ledger,journal,'revenue_other')!==-shipping ||
    (s.delivery && (event.payload.freightSource!==s.delivery.id || event.payload.shippingMinor!==s.delivery.charge || s.delivery.org!==d.ledger.orgId))
  )
    return
  return { services, total, journal, event }
}
