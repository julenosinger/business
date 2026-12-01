import { chargeBreakdown } from '../payment-tag'
import type { AppData, CurrencyCode } from '../types'
import { businessDate } from '../business-date'
import { receiptCompletesShipment, transitionShipment } from '../logistics'
import { can } from './auth'
import { activeJournal, journalNet } from './obligations'
import { isDateClosed, postEvent, reverseEntry, withAudit, type Ctx } from './engine'
import { recoverOpening } from './opening-stock'
import { depositDifference, receiptJournalMatches } from './direct-receipt'
import { applyReconciliation, planReconciliation } from './reconcile-missing'
import { fromNumber } from './money'
import type { EventDraft } from './types'

export const differenceCategories = ['customer_refund', 'revenue_other', 'tax_payable', 'equity'] as const
export type RecoveryAction =
  | {kind:'tag_policy'; enable:boolean; document:string}
  | { kind: 'delivery'; id: string }
  | { kind: 'journal'; id: string }
  | { kind: 'opening'; id: string; cost: string; currency: CurrencyCode; document: string }
  | { kind: 'date'; id: string; document: string }
  | { kind: 'difference'; id: string; document: string; credit: typeof differenceCategories[number] }

export function receiptPeriodPlan(d: AppData, id: string) {
  const receipt = d.receipts.find(r => r.id === id && r.environment === 'mainnet' && r.orgId === d.ledger.orgId)
  if (!receipt || receipt.stockMode !== 'posted') return
  const moves = d.moves.filter(m => m.environment === receipt.environment && m.note === receipt.id + ' · ' + receipt.shipmentId)
  const dates = new Set(moves.map(m => m.date))
  const date = receipt.accountingDate ?? (dates.size === 1 ? moves[0].date : undefined)
  if (!date || dates.size > 1 || (moves.length && moves[0].date !== date)) return
  const events = d.ledger.events.filter(e => e.type === 'purchase.recorded' && e.source.recordId === receipt.purchaseId &&
    e.payload.receiptId === receipt.id && e.environment === receipt.environment && activeJournal(d.ledger, e))
  const event = events[0]
  if (events.length !== 1 || event.accountingDate === date || receipt.acquisitionValue === undefined) return
  const entry = activeJournal(d.ledger, event)!
  const amount = fromNumber(receipt.acquisitionValue, event.currency)
  if (!amount || amount <= 0n || amount.toString() !== event.amountMinor || journalNet(d.ledger, entry, 'inventory') !== amount) return
  return { receipt, date, event, entry, closed: [date, entry.accountingDate].some(day => isDateClosed(d.ledger, day, receipt.environment)) }
}

export function differencePlan(d: AppData, id: string) {
  const request = d.requests.find(r => r.id === id && r.status === 'paid' && r.paymentRail === 'gateway_direct')
  if (!request?.depositEvidence || !request.txHash || request.depositEvidence.txHash.toLowerCase() !== request.txHash.toLowerCase() ||
      !receiptJournalMatches(d, request)) return
  const delta = depositDifference(d, request)
  const event = d.ledger.events.find(e => e.idempotencyKey === 'request:' + id + ':unallocated' && e.environment === 'mainnet')
  const entry = event && activeJournal(d.ledger, event)
  if (!delta || delta <= 0n || !entry || entry.currency !== 'USDC' || entry.lines.length !== 2 ||
      event?.payload.txRef !== request.depositEvidence.txHash || journalNet(d.ledger, entry, 'unallocated_receipt') !== -delta ||
      journalNet(d.ledger, entry, 'usdc_gateway') !== delta) return
  const key = 'request:' + id + ':classify:' + entry.id
  const classified = d.ledger.events.find(e => e.idempotencyKey === key && e.environment === 'mainnet')
  const posted = classified && activeJournal(d.ledger, classified)
  const resolved = !!posted && posted.currency === 'USDC' && posted.lines.length === 2 && classified.payload.correctsEntryId === entry.id &&
    differenceCategories.some(c => journalNet(d.ledger, posted, c) === -delta) && journalNet(d.ledger, posted, 'unallocated_receipt') === delta
  return { request, entry, delta, key, resolved, classified }
}

export function deliveryReady(d: AppData, ship: AppData['shipments'][number]): boolean {
  if (ship.orgId !== d.ledger.orgId || ship.status !== 'ready' || ship.environment !== 'mainnet' ||
      !receiptCompletesShipment(d, ship)) return false
  const purchase = d.purchases.find(p => p.id === ship.orderRef?.id && p.environment === ship.environment)
  const receipts = d.receipts.filter(r => r.shipmentId === ship.id)
  if (!purchase?.stockPosted || !receipts.some(r => r.id === ship.receiptId) || new Set(receipts.map(r=>r.id)).size !== receipts.length) return false
  return receipts.every(r => {
    if (r.lines.some(l => !Number.isFinite(l.acceptedQty) || l.acceptedQty < 0 || l.receivedQty !== l.acceptedQty || l.damagedQty !== 0)) return false
    if (r.stockMode === 'already_counted') return true
    if (r.stockMode !== 'posted') return false
    const moves = d.moves.filter(m => m.environment === r.environment && m.note === r.id + ' · ' + ship.id)
    const products = new Set([...moves.map(m=>m.productId), ...r.lines.map(l=>l.productId)])
    return moves.every(m => m.kind === 'in' && m.qty > 0) && [...products].every(id => !!id &&
      Math.round(moves.filter(m=>m.productId===id).reduce((n,m)=>n+m.qty,0)*100) ===
      Math.round(r.lines.filter(l=>l.productId===id).reduce((n,l)=>n+l.acceptedQty,0)*100))
  })
}

export function recoverOperation(d: AppData, action: RecoveryAction, ctx: Ctx): AppData {
  if (ctx.actor.kind !== 'user') return d
  if (action.kind === 'tag_policy') {
    const document = action.document.trim()
    if (!can(ctx.actor.role,'rules.manage') || document.length < 3) return d
    const current = d.ledger.paymentTagPolicy
    if (!action.enable && !current || action.enable && current?.document === document) return d
    const paymentTagPolicy = action.enable ? {orgId:d.ledger.orgId,credit:'customer_refund' as const,authorizedBy:ctx.actor.id,effectiveAt:ctx.now,document} : undefined
    return {...d,ledger:withAudit({...d.ledger,paymentTagPolicy},ctx,'flag.changed','payment_tag_refund=' + action.enable + ' · ' + document)}
  }
  if (action.kind === 'journal') {
    if (!can(ctx.actor.role,'entry.post')) return d
    const plan = planReconciliation(d).find(i => i.key === action.id && i.status === 'ready')
    if (!plan || !plan.drafts.length || plan.drafts.some(e => e.confirmation !== 'confirmed' || e.environment !== 'mainnet')) return d
    const result = applyReconciliation(d.ledger,[plan],ctx)
    return result.posted === plan.drafts.length && !result.rejected ? {...d,ledger:result.ledger} : d
  }
  if (action.kind === 'opening') return recoverOpening(d, action.id, action.cost, action.currency, action.document, ctx)
  if (action.kind === 'delivery') {
    const ship = d.shipments.find(s => s.id === action.id && s.orgId === d.ledger.orgId && s.environment === 'mainnet' && s.status === 'ready')
    if (!ship || !deliveryReady(d, ship)) return d
    const receipts = d.receipts.filter(r => r.shipmentId === ship.id).sort((a,b) => b.receivedAt.localeCompare(a.receivedAt))
    const last = receipts[0]
    const dates = new Set(d.moves.filter(m => m.environment === ship.environment && m.note === last.id + ' · ' + ship.id).map(m => m.date))
    const deliveredAt = last.accountingDate ?? (dates.size === 1 ? [...dates][0] : businessDate(last.receivedAt, d.settings.accountingTimeZone))
    const result = transitionShipment(d, ship.id, 'delivered', { deliveredAt, note: receipts.map(r => r.id).join(', ') },
      ctx.now, businessDate(ctx.now, d.settings.accountingTimeZone), ctx.actor.id)
    return result.ok ? result.data : d
  }
  if (!can(ctx.actor.role, 'entry.post') || action.document.trim().length < 3) return d
  if (action.kind === 'date') {
    const plan = receiptPeriodPlan(d, action.id)
    if (!plan || plan.closed || !can(ctx.actor.role, 'entry.reverse')) return d
    const { event, entry } = plan
    const reversed = reverseEntry(d.ledger, entry.id, action.document, ctx)
    if (!reversed.ok) return d
    const draft: EventDraft = { orgId: event.orgId, source: event.source, environment: event.environment, type: event.type, currency: event.currency,
      amountMinor: event.amountMinor, confirmation: 'confirmed', occurredAt: event.occurredAt, accountingDate: plan.date,
      idempotencyKey: event.idempotencyKey + ':date:' + entry.id, payload: { ...event.payload, correctsEntryId: entry.id, reason: action.document } }
    const result = postEvent(reversed.ledger, draft, ctx)
    if (!result.ok || result.duplicate) return d
    const replacement = result.ledger.journal.find(j => j.id === result.entryId)
    if (!replacement || JSON.stringify(replacement.lines) !== JSON.stringify(entry.lines)) return d
    return { ...d, ledger: result.ledger }
  }
  const plan = differencePlan(d, action.id)
  if (!plan || plan.classified || !differenceCategories.includes(action.credit)) return d
  const split = chargeBreakdown(plan.request)
  if ((split.tag || split.historicalCandidate) && action.credit !== 'customer_refund' && action.credit !== 'revenue_other') return d
  return postDifference(d,plan,action.credit,action.document,ctx)
}

function postDifference(d: AppData, plan: NonNullable<ReturnType<typeof differencePlan>>,
  credit: typeof differenceCategories[number], document: string, ctx: Ctx, policyAt?: string) {
  const date = businessDate(ctx.now, d.settings.accountingTimeZone)
  const result = postEvent(d.ledger, { orgId: d.ledger.orgId, environment: 'mainnet', currency: 'USDC', type: 'adjustment',
    accountingDate: date, occurredAt: ctx.now, idempotencyKey: plan.key, amountMinor: plan.delta.toString(), confirmation: 'confirmed',
    source: { module: 'adjustment', recordId: plan.request.id }, payload: { debit: 'unallocated_receipt', credit, reason: document, ...(policyAt ? {policyAt} : {}),
      correctsEntryId: plan.entry.id, requestId: plan.request.id, txRef: plan.request.txHash! } }, ctx)
  return result.ok && !result.duplicate ? { ...d, ledger: result.ledger } : d
}


export function applyTagPolicy(d: AppData, r: AppData['requests'][number], ctx: Ctx): AppData {
  const policy = d.ledger.paymentTagPolicy
  if (!policy || policy.orgId !== d.ledger.orgId || policy.credit !== 'customer_refund' || !policy.authorizedBy || !policy.document?.trim() ||
      !(Date.parse(r.createdAt) >= Date.parse(policy.effectiveAt))) return d
  const split = chargeBreakdown(r)
  if (!split.tag || split.unidentified !== 0n || split.requested !== split.received) return d
  const plan = differencePlan(d,r.id)
  if (!plan || plan.classified || plan.delta !== split.tag) return d
  return postDifference(d,plan,policy.credit,policy.document,ctx,policy.effectiveAt)
}
