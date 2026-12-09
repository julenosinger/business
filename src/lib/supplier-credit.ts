import { businessDate } from './business-date'
import { postEvent, type Ctx } from './accounting/engine'
import { fromNumber, formatDecimal, minorFromString, parseMinor } from './accounting/money'
import { activeJournal, purchasePosition, settlementCapacity } from './accounting/obligations'
import type { EventDraft } from './accounting/types'
import type { NetworkId } from './network'
import { purchaseDiscrepancy } from './purchase-discrepancy'
import { supplierPaymentPending } from './supplier-payment'
import { inFlightIntentEnv } from './treasury-selectors'
import type { Account, AppData, CurrencyCode } from './types'

export interface SupplierCredit {
  amountMinor: string
  reference: string
  receiptId: string
  currency: CurrencyCode
  supplierId: string
  at: string
  actor: string
}

export function accountHasSupplierCredit(data: AppData, account: Account): boolean {
  return !!account.supplierCredit || data.ledger.events.some(event =>
    event.type === 'adjustment' && typeof event.payload.supplierCreditSource === 'string' &&
    event.payload.accountId === account.id && event.environment === account.environment &&
    !!activeJournal(data.ledger, event))
}

function payableContext(data: AppData, account: Account, currency: CurrencyCode): EventDraft {
  return {
    orgId: data.ledger.orgId, type: 'payable.settled', source: { module: 'payables', recordId: account.id },
    environment: account.environment, currency, payload: { accountId: account.id, purchaseId: account.sourceId ?? '' },
    confirmation: 'confirmed', occurredAt: '', accountingDate: '', idempotencyKey: '', amountMinor: '',
  }
}

export function supplierCreditPlan(data: AppData, source: Account, env: NetworkId) {
  const plan = purchaseDiscrepancy(data, source, env)
  const supplier = data.contacts.find(c => c.id === source.contactId && c.kind === 'supplier' && c.environment === env)
  if (!plan || !supplier || source.status !== 'paid' || !data.purchases.some(p => p.id === source.sourceId &&
      p.environment === env && p.supplierId === supplier.id)) return null
  const context = payableContext(data, source, plan.currency)
  const position = purchasePosition(data.ledger, context)
  const paid = fromNumber(source.amount, plan.currency)
  if (!position || paid === null || position.payments !== paid) return null

  const applications = data.ledger.events.filter(e => e.type === 'adjustment' &&
    e.payload.supplierCreditSource === source.id && e.environment === env && e.currency === plan.currency && activeJournal(data.ledger, e))
  const used = applications.reduce((sum, event) => sum + (minorFromString(event.amountMinor) ?? 0n), 0n)
  const credit = source.supplierCredit
  const issued = credit ? minorFromString(credit.amountMinor) : null
  if (credit && (issued === null || credit.currency !== plan.currency || credit.receiptId !== plan.receiptId || credit.supplierId !== supplier.id)) return null
  const available = issued === null ? 0n : issued - used
  const max = position.advances < plan.difference ? position.advances : plan.difference
  if (!credit && max <= 0n) return null
  return { ...plan, supplier, max, credit, available: available > 0n ? available : 0n, applications }
}

export function creditTargetBalance(data: AppData, source: Account, target: Account): bigint | null {
  if (!source.currency || !source.contactId || target.id === source.id || target.source !== 'purchase' ||
      target.kind !== 'payable' || target.contactId !== source.contactId || target.currency !== source.currency ||
      target.environment !== source.environment || target.status !== 'open' || target.canceledAt ||
      target.paidAt || target.treasuryTx || target.settlements?.length || target.purchaseDiscrepancyHistory?.length ||
      supplierPaymentPending(data, target) || inFlightIntentEnv(target.id, data.treasuryOps) !== null ||
      data.paymentReservations.some(r => r.accountId === target.id && (r.state === 'HELD' || r.state === 'REQUIRES_REVIEW'))) return null
  const purchase = data.purchases.find(p => p.id === target.sourceId && p.environment === target.environment &&
    p.supplierId === source.contactId && p.stockPosted)
  if (!purchase || (purchase.awaitsReceipt && data.shipments.some(shipment => shipment.environment === target.environment &&
    shipment.orderRef?.kind === 'purchase' && shipment.orderRef.id === purchase.id && shipment.status !== 'delivered'))) return null
  const amount = fromNumber(target.amount, source.currency)
  const capacity = settlementCapacity(data.ledger, payableContext(data, target, source.currency))
  return amount !== null && amount > 0n && amount === capacity ? amount : null
}

export function registerSupplierCredit(data: AppData, id: string, raw: string, reference: string, env: NetworkId, ctx: Ctx): AppData {
  const source = data.accounts.find(a => a.id === id)
  const plan = source && supplierCreditPlan(data, source, env)
  if (!source || !plan || plan.credit || reference.trim().length < 3 || reference.trim().length > 300) return data
  const amount = parseMinor(raw.trim().replace(',', '.'), plan.currency)
  if (amount === null || amount <= 0n || amount > plan.max) return data
  const supplierCredit: SupplierCredit = {
    amountMinor: String(amount), reference: reference.trim(), receiptId: plan.receiptId,
    currency: plan.currency, supplierId: plan.supplier.id, at: ctx.now, actor: ctx.actor.id,
  }
  return { ...data, accounts: data.accounts.map(a => a === source ? { ...a, supplierCredit } : a) }
}

export function applySupplierCredit(data: AppData, id: string, targetId: string, raw: string, operation: string, env: NetworkId, ctx: Ctx): AppData {
  const source = data.accounts.find(a => a.id === id)
  const target = data.accounts.find(a => a.id === targetId)
  const plan = source && supplierCreditPlan(data, source, env)
  if (!source || !target || !plan?.credit || !operation) return data
  const balance = creditTargetBalance(data, source, target)
  const amount = parseMinor(raw.trim().replace(',', '.'), plan.currency)
  if (balance === null || amount === null || amount <= 0n || amount >= balance ||
      amount > plan.available || amount > plan.max) return data
  const reduced = balance - amount
  const payable = Number(formatDecimal(reduced, plan.currency))
  if (fromNumber(payable, plan.currency) !== reduced) return data

  const result = postEvent(data.ledger, {
    orgId: data.ledger.orgId, type: 'adjustment', idempotencyKey: `supplier-credit:${source.id}:${operation}`,
    source: { module: 'adjustment', recordId: source.id }, environment: env, currency: plan.currency,
    occurredAt: ctx.now, accountingDate: businessDate(ctx.now, data.settings.accountingTimeZone), confirmation: 'confirmed',
    amountMinor: String(amount), payload: {
      accountId: target.id, purchaseId: target.sourceId ?? '', supplierCreditSource: source.id,
      supplierCreditPurchase: source.sourceId ?? '', reason: plan.credit.reference, debit: 'payable', credit: 'supplier_advance',
    },
  }, ctx)
  if (!result.ok || result.duplicate || result.status !== 'posted') return data
  return {
    ...data,
    accounts: data.accounts.map(a => a === target ? { ...a, amount: payable } : a),
    ledger: {
      ...result.ledger,
      purchaseOrders: result.ledger.purchaseOrders?.map(order => order.accountId === target.id &&
        order.purchaseId === target.sourceId && order.orgId === data.ledger.orgId &&
        order.environment === env && order.currency === plan.currency ? { ...order, amountMinor: String(reduced) } : order),
    },
  }
}
