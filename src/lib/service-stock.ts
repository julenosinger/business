import {physicalLines,validPurposes,sameUse} from './order-builder'
import type { ServiceCost } from './service-costs'
import { validateEntry } from './accounting/engine'
import { activeJournal, journalNet } from './accounting/obligations'
import { fromNumber, isCurrency, merchandiseBreakdown, parseRate } from './accounting/money'
import type { FinancialEvent, JournalEntry } from './accounting/types'
import { businessDate } from './business-date'
import { costInCurrency } from './inventory-currency'
import type { AppData, CurrencyCode, Sale, StockMove, WorkOrder, WorkOrderLine } from './types'

const one = <T>(items: T[]) => (items.length === 1 ? items[0] : undefined)
const goods = (items: WorkOrderLine[]) => physicalLines(items)
type Valuation = { productId: string; qty: number; unit: number | null; from?: CurrencyCode; fxId?: string }
type Quote = Pick<WorkOrder, 'environment' | 'currency' | 'items'>
export interface StockQuote {
  orgId: string
  orderId: string
  at: string
  currency: CurrencyCode
  environment: WorkOrder['environment']
  lines: Valuation[]
}

// The only live catalog read. Persist units at approval so valuation can still round once per document.
function inventoryBasis(d: AppData, o: Quote, day: string): Valuation[] {
  return goods(o.items).map(({ productId, qty }) => {
    const p = one(d.products.filter((v) => v.id === productId && v.environment === o.environment))
    const cost = p && Number.isFinite(p.cost) && p.cost > 0 && costInCurrency(d, p, o.currency, day)
    return cost && cost.unit > 0 && isCurrency(cost.from)
      ? { productId, qty, unit: cost.unit, from: cost.from, ...(cost.fxId ? { fxId: cost.fxId } : {}) }
      : { productId, qty, unit: null }
  })
}

export function captureStockQuote(d: AppData, o: WorkOrder, at: string): StockQuote {
  return {
    orgId: d.ledger.orgId,
    orderId: o.id,
    environment: o.environment,
    currency: o.currency,
    at,
    lines: inventoryBasis(d, o, businessDate(at, d.settings.accountingTimeZone)),
  }
}

function validFx(d: AppData, id: string, c: CurrencyCode, date: string, from?: CurrencyCode) {
  const rate = one(d.ledger.fxRates.filter((v) => v.id === id))
  return !!(
    rate &&
    rate.to === c &&
    rate.from !== c &&
    (!from || rate.from === from) &&
    isCurrency(rate.from) &&
    typeof rate.source === 'string' &&
    rate.source.trim() &&
    typeof rate.rate === 'string' &&
    parseRate(rate.rate) &&
    Number.isFinite(Date.parse(rate.at)) &&
    businessDate(rate.at, d.settings.accountingTimeZone) <= date
  )
}

export function validStockQuote(d: AppData, o: WorkOrder) {
  const q = o.inventoryEstimate
  if (q === undefined) return true // No retrospective estimate for a legacy approval.
  if (
    !q ||
    !Array.isArray(o.items) ||
    o.items.some((i) => !i) ||
    !Array.isArray(o.history) ||
    !Array.isArray(q.lines) ||
    !q.lines.length ||
    q.orderId !== o.id ||
    q.orgId !== d.ledger.orgId ||
    q.environment !== o.environment ||
    q.currency !== o.currency ||
    o.status === 'draft' ||
    !Number.isFinite(Date.parse(q.at)) ||
    q.at !== (o.amendments?.[o.amendments.length-1]?.at ?? o.history?.find((h) => h?.status === 'approved')?.at)
  )
    return false
  const items = goods(o.items)
  return (
    items.length === q.lines.length &&
    new Set(items.map((v) => v.productId)).size === items.length &&
    q.lines.every(
      (l, k) =>
        l &&
        items[k].productId === l.productId &&
        Number.isSafeInteger(l.qty) &&
        l.qty > 0 &&
        items[k].qty === l.qty &&
        (l.unit === null
          ? !l.from && !l.fxId
          : Number.isFinite(l.unit) &&
            l.unit > 0 &&
            isCurrency(l.from) &&
            (l.from === q.currency ? !l.fxId : !!l.fxId)),
    )
  )
}

function breakdown(lines: Valuation[], currency: CurrencyCode) {
  // Known lines remain visible when another basis is unavailable. Never price a missing line at zero.
  const known = lines.flatMap((v) => (v.unit === null ? [] : [{ quantity: v.qty, unitValue: v.unit }]))
  const parts = merchandiseBreakdown(known, currency, true)
  let k = 0
  return {
    total: parts && known.length === lines.length ? fromNumber(parts.total, currency) : null,
    lines: lines.map((l) => ({ ...l, amount: l.unit === null ? null : (parts?.subtotals[k++] ?? null) })),
  }
}

export function draftStock(d: AppData, o: Quote, day: string) {
  return breakdown(inventoryBasis(d, o, day), o.currency)
}

export function estimatedStock(d: AppData, o: WorkOrder) {
  if (o.status === 'draft') return draftStock(d, o, businessDate(new Date(), d.settings.accountingTimeZone))
  const q = o.inventoryEstimate
  if (!q || !validStockQuote(d, o))
    return breakdown(
      goods(o.items).map(({ productId, qty }) => ({ productId, qty, unit: null })),
      o.currency,
    )
  const date = businessDate(q.at, d.settings.accountingTimeZone)
  return breakdown(
    q.lines.map((l) => (l.fxId && !validFx(d, l.fxId, q.currency, date, l.from) ? { ...l, unit: null } : l)),
    o.currency,
  )
}

export interface SoldPart {
  productId: string
  name: string
  qty: number
  unit: number
  amount: bigint
  saleId: string
  moveId: string
  date: string
  eventId: string
  journalId: string
  fxId?: string
}

type SaleProof = { journal: JournalEntry; event: FinancialEvent }

// A separately documented recovery belongs to the existing engine. Never replay the sale.
export function costEntry(d: AppData, sale: Sale, proof: SaleProof, total: bigint) {
  const { event, journal } = proof
  if (!event.payload.cogsPending) {
    if (!sale.cogsRecoveryId && !sale.cogsZeroReview && event.payload.cogsMinor === String(total)) return journal
    return
  }
  if (journalNet(d.ledger, journal, 'cogs') !== 0n || journalNet(d.ledger, journal, 'inventory') !== 0n) return
  const key = 'sale:' + sale.id + ':documented-cogs'
  if (total === 0n) {
    const zero = sale.cogsZeroReview
    if (
      !sale.cogsRecoveryId &&
      zero?.originalEntry === journal.id &&
      zero.key === key &&
      zero.evidence &&
      zero.reviewer
    )
      return journal
    return
  }
  const adjusted = one(
    d.ledger.events.filter(
      (e) =>
        e.orgId === d.ledger.orgId &&
        e.environment === sale.environment &&
        e.idempotencyKey === key &&
        e.type === 'adjustment' &&
        e.source.recordId === sale.id &&
        e.currency === sale.currency &&
        e.payload.saleId === sale.id &&
        e.payload.originalEntry === journal.id &&
        e.amountMinor === String(total) &&
        e.payload.evidence &&
        e.journalEntryId === sale.cogsRecoveryId,
    ),
  )
  if (adjusted && !sale.cogsZeroReview) return activeJournal(d.ledger, adjusted)
}

function legacySaleNote(move: StockMove, id: string) {
  return move.note === 'Sale ' + id || move.note === 'Venda ' + id
}
export function saleIssue(move: StockMove, id: string) {
  return move.kind === 'out' && (move.saleId === id || (move.saleId === undefined && legacySaleNote(move, id)))
}

// Called only with a uniquely billed sale and a proven revenue journal, in the same environment.
export function soldInventory(d: AppData, o: WorkOrder, s: Sale, proof: SaleProof) {
  const { event, journal } = proof
  if (
    s.canceledAt ||
    s.cogsStatus ||
    s.currency !== o.currency ||
    s.environment !== o.environment ||
    s.id !== o.saleId ||
    event.payload.saleId !== s.id ||
    journal.links.saleId !== s.id ||
    event.source.module !== 'sales' ||
    event.source.recordId !== s.id ||
    event.idempotencyKey !== journal.idempotencyKey ||
    (s.workOrderId
      ? s.workOrderId !== o.id || event.payload.workOrderId !== o.id || journal.links.workOrderId !== o.id
      : event.payload.workOrderId ||
        journal.links.workOrderId ||
        !o.reviews?.some((r) => r.saleId === s.id && r.decision === 'linked')) ||
    d.workOrders.filter((w) => w.environment === o.environment && w.saleId === s.id).length !== 1 ||
    d.sales.filter((v) => v.environment === o.environment && v.id === s.id).length !== 1
  )
    return
  if (!validPurposes(o.items,true)) return
  const raw = s.items.filter(i=>i.productId!==undefined)
  const items = physicalLines(raw)
  if(raw.length!==items.length && (!s.workOrderId || !raw.every(i=>i.use && o.items.some(x=>sameUse(x,i)&&x.productId===i.productId&&x.qty===i.qty))))return
  if(raw.some(i=>!items.some(v=>v.productId===i.productId && v.cost===i.cost && v.costFxId===i.costFxId)))return
  if (
    !items.length ||
    o.status !== 'completed' ||
    new Set(items.map((v) => v.productId)).size !== items.length ||
    s.items.some((i) => i.costPending || !Number.isFinite(i.cost) || i.cost < 0 || (i.serviceId && i.cost !== 0)) ||
    items.some(
      (i) =>
        !i.productId ||
        !Number.isSafeInteger(i.qty) ||
        i.qty <= 0 ||
        (!i.cost && !s.cogsZeroReview && !s.cogsRecoveryId) ||
        (i.costFxId && !validFx(d, i.costFxId, o.currency, s.date)),
    )
  )
    return
  const valued = merchandiseBreakdown(
    items.map((i) => ({ quantity: i.qty, unitValue: i.cost })),
    o.currency,
    true,
  )
  if (!valued || valued.total !== s.cogs) return
  const total = fromNumber(valued.total, o.currency)
  const entry = total !== null && costEntry(d, s, proof, total)
  if (
    total === null ||
    !entry ||
    validateEntry(d.ledger, journal).length > 0 ||
    (entry !== journal && validateEntry(d.ledger, entry).length > 0) ||
    [entry, journal].some(
      (j) =>
        d.ledger.journal.filter((v) => v.id === j.id).length !== 1 ||
        d.ledger.events.filter((v) => v.id === j.eventId).length !== 1,
    ) ||
    journalNet(d.ledger, entry, 'cogs') !== total ||
    journalNet(d.ledger, entry, 'inventory') !== -total
  )
    return

  // Older versions wrote only this exact, machine-generated PT/EN sale reference.
  // Reject any ambiguity, even for a plausible quantity, product or date.
  const moves = d.moves.filter(
    (m) => m.environment === o.environment && m.kind === 'out' && (m.saleId === s.id || legacySaleNote(m, s.id)),
  )
  if (moves.length !== items.length) return
  const lines: SoldPart[] = []
  for (const [k, item] of items.entries()) {
    const move = one(moves.filter((m) => m.productId === item.productId))
    if (
      !move?.id ||
      !saleIssue(move, s.id) ||
      !item.productId ||
      move.qty !== item.qty ||
      move.date !== s.date ||
      move.serviceCostId ||
      (move.workOrderId && move.workOrderId !== o.id) ||
      d.moves.filter((m) => m.id === move.id).length !== 1
    )
      return
    lines.push({
      productId: item.productId,
      name: item.name,
      qty: item.qty,
      unit: item.cost,
      amount: valued.subtotals[k],
      date: move.date,
      moveId: move.id,
      saleId: s.id,
      eventId: entry.eventId,
      journalId: entry.id,
      fxId: item.costFxId,
    })
  }
  return { lines, total }
}

export interface StockDecision {
  moveId: string
  saleId: string
  productId: string
  journalId: string
  choice: 'included' | 'separate'
}

export function stockDecision(o: WorkOrder, id: string) {
  return o.costing?.audit
    .slice()
    .reverse()
    .find((h) => h.action === 'reconcileStock' && h.id === id)?.stock
}

export function materialBill(r: ServiceCost) {
  return (
    (r.source === 'expense' || r.source === 'bill') &&
    !!r.accountId &&
    r.amountMinor !== '0' &&
    (r.category === 'part' || r.category === 'material' || r.category === 'other')
  )
}

// An exact identifier warrants review, not automatic equivalence. Amount and description
// are never matching criteria. Keep the payable/cash evidence even when analytically shared.
export function inventoryOverlap(d: AppData, o: WorkOrder, costs: ServiceCost[], lines: SoldPart[]) {
  const excluded = new Set<string>(),
    pending = new Set<string>(),
    used = new Set<string>()
  for (const r of costs) {
    const choice = stockDecision(o, r.id)
    if (!choice && !materialBill(r)) continue
    const bill = r.accountId && d.accounts.find((a) => a.id === r.accountId && a.environment === o.environment)
    const estimate = r.estimateId ? o.costing?.rows.find((v) => !v.actual && v.id === r.estimateId) : undefined
    const references = [
      r.reference,
      estimate?.reference,
      r.moveId,
      r.eventId,
      r.journalId,
      bill && bill.sourceId,
      bill && bill.documentNumber,
    ]
    const link = lines.some(
      (l) =>
        references.some((ref) => ref && [l.moveId, l.journalId, l.eventId, l.saleId, l.productId].includes(ref)) ||
        (r.productId && r.productId === l.productId),
    )
    if (!choice) {
      if (link) pending.add(r.id)
      continue
    }
    const l = lines.find(
      (v) =>
        v.moveId === choice.moveId &&
        v.saleId === choice.saleId &&
        v.productId === choice.productId &&
        v.journalId === choice.journalId,
    )
    if (!l || !materialBill(r) || (choice.choice !== 'separate' && choice.choice !== 'included')) pending.add(r.id)
    else if (choice.choice === 'included') {
      if (used.has(l.moveId) || r.currency !== o.currency || r.amountMinor !== String(l.amount)) pending.add(r.id)
      else {
        excluded.add(r.id)
        used.add(l.moveId)
      }
    }
  }
  return { excluded, pending }
}
