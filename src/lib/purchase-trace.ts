import type { AppData, Entry, PurchaseRef } from './types'

const one = <T>(rows: T[]) => (rows.length === 1 ? rows[0] : undefined)

export function entryPurchase(d: AppData, e: Pick<Entry, 'environment' | 'sourceKind' | 'sourceId'>) {
  if (!e.sourceId || !e.environment || e.environment === 'unassigned') return
  const id =
    e.sourceKind === 'purchase'
      ? e.sourceId
      : e.sourceKind === 'account'
        ? one(
            d.accounts.filter(
              (a) =>
                a.environment === e.environment &&
                a.id === e.sourceId &&
                a.kind === 'payable' &&
                a.source === 'purchase',
            ),
          )?.sourceId
        : null
  if (id) return one(d.purchases.filter((p) => p.environment === e.environment && p.id === id))
}

export function tracePurchase(d: AppData, p: PurchaseRef) {
  if (
    !p.environment ||
    !p.id ||
    !p.items?.length ||
    !one(d.purchases.filter((v) => v.id === p.id && v.environment === p.environment))
  )
    return
  const scope = { environment: p.environment, orgId: d.ledger.orgId }
  const account = one(
    d.accounts.filter(
      (a) => a.kind === 'payable' && a.environment === p.environment && a.source === 'purchase' && a.sourceId === p.id,
    ),
  )
  const shipments = d.shipments.filter(
    (s) =>
      s.environment === scope.environment &&
      s.orgId === scope.orgId &&
      s.orderRef?.kind === 'purchase' &&
      s.orderRef.id === p.id,
  )
  const receipts = d.receipts.filter(
    (r) =>
      r.environment === scope.environment &&
      r.orgId === scope.orgId &&
      r.purchaseId === p.id &&
      one(shipments.filter((s) => s.id === r.shipmentId)),
  )
  const moves = d.moves.filter((m) => {
    if (m.environment !== p.environment || m.kind !== 'in' || !p.items.some((i) => i.productId === m.productId))
      return false
    if (m.purchaseId)
      return (
        m.purchaseId === p.id &&
        (!m.receiptId || receipts.some((r) => r.id === m.receiptId && r.stockMode === 'posted'))
      )
    // Old receiver wrote both stable identifiers as the entire note. Never infer from a supplier, date or amount.
    return (
      !m.receiptId &&
      !!one(
        receipts.filter(
          (r) =>
            r.stockMode === 'posted' &&
            m.note === r.id + ' · ' + r.shipmentId &&
            one(r.lines.filter((l) => l.productId === m.productId && l.acceptedQty === m.qty)) &&
            one(
              d.moves.filter(
                (k) =>
                  k.environment === m.environment &&
                  k.kind === 'in' &&
                  k.productId === m.productId &&
                  k.note === m.note &&
                  k.qty === m.qty,
              ),
            ),
        ),
      )
    )
  })
  const events = d.ledger.events.filter(
    (e) =>
      e.environment === scope.environment &&
      e.orgId === scope.orgId &&
      (e.payload.purchaseId === p.id || (account && e.payload.accountId === account.id && !e.payload.purchaseId)),
  )
  return { account, shipments, receipts, moves, events }
}
