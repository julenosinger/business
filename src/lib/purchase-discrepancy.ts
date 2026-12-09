import { fromNumber, formatDecimal, isCurrency, parseMinor } from './accounting/money'
import { receiptClosingDifference } from './logistics'
import { inFlightIntentEnv } from './treasury-selectors'
import { supplierPaymentPending } from './supplier-payment'
import type { Account, AppData } from './types'
import type { NetworkId } from './network'

export type PurchaseDiscrepancyStatus = 'negotiating' | 'maintained' | 'discounted'
export interface PurchaseDiscrepancyDecision {
  status: PurchaseDiscrepancyStatus
  differenceMinor: string
  originalMinor: string
  discountMinor: string
  balanceMinor: string
  reference: string
  at: string
  actor: string
  receiptId: string
}

export function purchaseDiscrepancy(data: AppData, account: Account, environment: NetworkId) {
  if (account.kind !== 'payable' || account.source !== 'purchase' || account.environment !== environment ||
      !isCurrency(account.currency) || account.canceledAt) return null
  const currency = account.currency
  const purchase = data.purchases.find(p => p.id === account.sourceId && p.environment === environment && p.awaitsReceipt)
  if (!purchase) return null
  const shipments = data.shipments.filter(s => s.environment === environment && s.orderRef?.kind === 'purchase' && s.orderRef.id === purchase.id)
  if (shipments.length !== 1 || shipments[0].currency !== currency) return null
  if (data.accounts.filter(a => a.source === 'purchase' && a.kind === 'payable' &&
      a.sourceId === purchase.id && a.environment === environment).length !== 1) return null
  const closure = receiptClosingDifference(data, shipments[0])
  if (!closure) return null
  const original = fromNumber(purchase.total, currency)
  const receipts = data.receipts.filter(r => r.purchaseId === purchase.id && r.environment === environment && r.stockMode === 'posted')
  let received = 0n
  for (const receipt of receipts) {
    const value = fromNumber(receipt.acquisitionValue ?? NaN, currency)
    if (value === null || value < 0n || receipt.shipmentId !== closure.shipmentId) return null
    received += value
  }
  if (original === null || original <= received) return null
  const history = account.purchaseDiscrepancyHistory ?? []
  const latest = history[history.length - 1]
  const editable = (!latest || latest.status === 'negotiating') &&
    account.status === 'open' && !account.paidAt && !account.treasuryTx && !account.settlements?.length &&
    fromNumber(account.amount, currency) === original && !supplierPaymentPending(data, account) && inFlightIntentEnv(account.id, data.treasuryOps) === null &&
    !data.paymentReservations.some(r => r.accountId === account.id && (r.state === 'HELD' || r.state === 'REQUIRES_REVIEW'))
  return { currency, original, difference: original - received, history, latest, editable, receiptId: closure.id }
}

export function decidePurchaseDiscrepancy(data: AppData, id: string, input: {
  status: PurchaseDiscrepancyStatus
  reference: string
  discount?: string
}, environment: NetworkId, now: string): AppData {
  const account = data.accounts.find(a => a.id === id)
  const plan = account && purchaseDiscrepancy(data, account, environment)
  const reference = input.reference.trim()
  if (!account || !plan?.editable || reference.length < 3 || reference.length > 300 ||
      !['negotiating', 'maintained', 'discounted'].includes(input.status)) return data
  if (input.status === 'negotiating' && plan.latest?.status === 'negotiating' &&
      plan.latest?.reference === reference) return data
  const discount = input.status === 'discounted' ? parseMinor((input.discount ?? '').trim().replace(',', '.'), plan.currency) : 0n
  if (discount === null || (input.status === 'discounted' && discount <= 0n) ||
      discount > plan.difference || discount >= plan.original) return data
  const balance = plan.original - discount
  const amount = Number(formatDecimal(balance, plan.currency))
  if (fromNumber(amount, plan.currency) !== balance) return data
  const decision: PurchaseDiscrepancyDecision = {
    status: input.status, reference, at: now, actor: data.settings.owner.trim() || 'local-user', receiptId: plan.receiptId,
    differenceMinor: String(plan.difference), originalMinor: String(plan.original),
    discountMinor: String(discount), balanceMinor: String(balance),
  }
  return {
    ...data,
    accounts: data.accounts.map(a => a === account ? { ...a, amount, purchaseDiscrepancyHistory: [...plan.history, decision] } : a),
    ledger: discount === 0n || !data.ledger.purchaseOrders ? data.ledger : {
      ...data.ledger,
      purchaseOrders: data.ledger.purchaseOrders.map(order =>
        order.accountId === account.id && order.purchaseId === account.sourceId &&
        order.orgId === data.ledger.orgId && order.environment === environment && order.currency === plan.currency
          ? { ...order, amountMinor: String(balance) } : order),
    },
  }
}
