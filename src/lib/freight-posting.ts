import { CAT_LOGISTICS, type Account, type AppData, type PurchaseRef, type Sale, type Shipment } from './types'
import { activeJournal } from './accounting/obligations'
import { autoPost } from './accounting/autopost'
import { toDisplayNumber } from './accounting/money'
import { createAccount } from './accounting/chart-ops'
import type { Ctx } from './accounting/engine'
import { division } from './service-billing'
import type { CashLeg } from './service-payments'
import { capital, invoiceFreight, type TradeFreight } from './trade-freight'
import { DEFAULT_ORG, event, nextShipmentId, uid } from './logistics'
import { awaitingReceiptShipment } from './receiving'

export function payFreight(d: AppData, id: string, value: number, day: string, ctx: Ctx, settle: CashLeg) {
  const changed = settle(d, id, value, day)
  if (changed === d) return null
  const posted = autoPost(d, changed, { today: day, actorId: ctx.actor.id, now: ctx.now })
  const leg = posted.accounts.find((a) => a.id === id)?.settlements?.slice(-1)[0]
  return leg &&
    posted.ledger.events.some(
      (e) =>
        e.type === 'payable.settled' &&
        e.payload.accountId === id &&
        e.payload.settlementId === leg.id &&
        activeJournal(posted.ledger, e),
    )
    ? posted
    : null
}

// Called on a new, unpublished purchase/sale inside the existing serialized store transaction.
// A missing journal rejects the entire operation, including inventory and any initial settlement.
export function postTrade(
  prev: AppData,
  next: AppData,
  parent: PurchaseRef | Sale,
  f: TradeFreight,
  ctx: Ctx,
  settle: CashLeg,
) {
  const env = parent.environment,
    day = f.review?.at ?? parent.date,
    x = f.terms,
    c = x.currency,
    cost = BigInt(f.cost),
    paid = BigInt(f.paid)
  if (!env || env === 'unassigned' || f.org !== prev.ledger.orgId) return null
  const inbound = 'supplierName' in parent
  let d = next
  if (invoiceFreight(f)) {
    const supplier = next.accounts.find((a) => a.source === 'purchase' && a.sourceId === parent.id)
    if (!supplier) return null
    f.billId = supplier.id
  } else if (cost && !f.billId) {
    const transit = inbound && !!capital(f)
    if (transit && !d.ledger.chart.some((a) => a.active && a.subtype === 'freight_transit')) {
      const account = createAccount(
        d.ledger,
        {
          code: '1210',
          class: 'asset',
          subtype: 'freight_transit',
          parent: '1',
          name: { pt: 'Frete de aquisição em trânsito', en: 'Inbound freight in transit' },
        },
        ctx,
      )
      if (!account.ok) return null
      d = { ...d, ledger: account.ledger }
    }
    f.billId = 'freight-' + f.id
    const due = x.due || day
    const bill: Account = {
      id: f.billId,
      environment: env,
      currency: c,
      amount: toDisplayNumber(cost, c),
      contactName: f.provider || d.settings.company,
      category: CAT_LOGISTICS,
      kind: 'payable',
      status: 'open',
      source: 'manual',
      description: (inbound ? 'Frete de aquisição · ' : 'Entrega · ') + parent.id,
      documentNumber: x.reference,
      issuedAt: day,
      dueDate: due,
      freightSource: f.id,
      freightTransit: transit,
      ...(x.count ? { installments: division(cost - paid, x.count, due) } : {}),
    }
    d = { ...d, accounts: [...d.accounts, bill] }
  }
  const existing = inbound
    ? d.shipments.find((s) => s.orderRef?.kind === 'purchase' && s.orderRef.id === parent.id)
    : undefined
  const company = d.settings.company
  const shipment: Shipment = inbound
    ? (existing ?? awaitingReceiptShipment(d, parent, ctx.now, env))
    : {
        id: nextShipmentId(d.shipments),
        orgId: DEFAULT_ORG,
        direction: 'outbound',
        status: 'ready',
        environment: env,
        orderRef: { kind: 'sale', id: parent.id, label: parent.customerName },
        origin: { name: company, city: '', country: '' },
        destination: { name: parent.customerName, city: '', country: '', address: x.address },
        senderName: company,
        recipientName: parent.customerName,
        carrier: '',
        trackingNumber: '',
        method: '',
        packages: [],
        items: parent.items
          .filter((i) => i.productId)
          .map((i) => ({
            id: uid(),
            name: i.name,
            sku: d.products.find((p) => p.id === i.productId)?.sku ?? '',
            productId: i.productId,
            qty: i.qty,
            quantityUnit: i.quantityUnit,
          })),
        declaredValue: parent.total,
        currency: c,
        freightCost: 0,
        documents: [],
        createdAt: ctx.now,
        updatedAt: ctx.now,
        events: [event({ kind: 'created', at: ctx.now, toStatus: 'ready', description: '', actor: ctx.actor.id })],
      }
  const prior = x.payment === 'existing' && d.shipments.find((s) => s.freight?.postedAccountId === f.billId)
  if (prior && (existing || prior.status !== 'ready')) return null
  f.shipmentId = prior ? prior.id : shipment.id
  const linked: Shipment = {
    ...shipment,
    ...(prior
      ? {
          ...prior,
          items: shipment.items,
          orderRef: shipment.orderRef,
          updatedAt: ctx.now,
          events: [
            ...prior.events,
            event({ kind: 'edit', at: ctx.now, description: parent.id, actor: ctx.actor.id }),
          ],
        }
      : {}),
    tradeFreightId: f.id,
    declaredValue: parent.total,
    carrier: f.provider,
    carrierId: x.carrierId,
    method: x.method ?? '',
    estimatedDelivery: x.expected,
    freightCost: toDisplayNumber(cost, c),
    ...(x.reference
      ? {
          documents: [
            ...(prior ? prior.documents : shipment.documents),
            { id: uid(), type: 'other', reference: x.reference, addedAt: ctx.now, addedBy: ctx.actor.id },
          ],
        }
      : {}),
    ...(f.billId && !prior
      ? { freight: { insurance: 0, fees: [], postedAccountId: f.billId, postedAt: ctx.now } }
      : {}),
  }
  d = { ...d, shipments: [linked, ...d.shipments.filter((s) => s !== existing && s !== prior)] }
  const result = autoPost(prev, d, { today: day, actorId: ctx.actor.id, now: ctx.now })
  const { ledger } = result
  if (inbound && !parent.stockPosted) {
    if (!ledger.purchaseOrders?.some((p) => p.purchaseId === parent.id && p.environment === env)) return null
  } else if (
    !ledger.events.some(
      (e) =>
        e.type === (inbound ? 'purchase.recorded' : 'sale.recorded') &&
        e.environment === env &&
        e.payload.freightSource === f.id &&
        e.source.recordId === parent.id &&
        activeJournal(ledger, e),
    )
  )
    return null
  if (
    cost &&
    !invoiceFreight(f) &&
    x.payment !== 'existing' &&
    !ledger.events.some(
      (e) =>
        e.type === 'payable.created' &&
        e.payload.freightSource === f.id &&
        e.payload.accountId === f.billId &&
        activeJournal(ledger, e),
    )
  )
    return null
  return paid && f.billId ? payFreight(result, f.billId, toDisplayNumber(paid, c), day, ctx, settle) : result
}
