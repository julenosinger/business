import {freightBill} from './trade-freight'
import {
  validStockQuote,
  saleIssue,
  materialBill,
  soldInventory,
  stockDecision,
  type StockDecision,
} from './service-stock'
import {validBuilder,validRoles,pendingWarranty,progressOf} from './order-builder'
import { saleProof } from './sale-trace'
import { billing } from './service-billing'
import { classifyFee, validCorrection, validDecision } from './service-fee-correction'
import {
  correctionFor,
  documentedFee,
  networkAlreadyRecorded,
  serviceFees,
  validFeeFields,
  type ServiceFee,
  type FeeDecision,
  type FeeCorrection,
} from './service-fees'
import { expenseStatus, methods, payExpense, type CashLeg } from './service-payments'
import { assignEstimate, validAllocations } from './service-realization'
import { validQuoteHistory } from './quotation'
import { validFiles } from './work-orders'
import type { AdminMethod, WorkAttachment } from './types'
import { can } from './accounting/auth'
import { isDateClosed, postEvent, reverseCostEntry, withAudit, type Ctx } from './accounting/engine'
import { activeJournal, activeObligations, journalNet } from './accounting/obligations'
import { accountByCode } from './accounting/chart'
import {
  SUPPORTED_CURRENCIES, minorFromString,
  fromNumber,
  parseMinor,
  formatDecimal,
  merchandiseValue,
  toDisplayNumber,
} from './accounting/money'
import { isValidIso } from './dates'
import { businessDate } from './business-date'
import { costCurrency, addAcquisition } from './inventory-currency'
import { adjustWeightStock, weightInGrams } from './quantity'
import { tracePurchase } from './purchase-trace'
import { getNetwork } from './network'
import { canCancel } from './treasury-selectors'
import type { Account, AppData, CurrencyCode, ServiceDates, WorkOrder, StockMove } from './types'

export const categories = [
  'part',
  'material',
  'labor',
  'contractor',
  'transport',
  'travel',
  'rental',
  'fee',
  'other',
] as const
export type Category = (typeof categories)[number]
export type Source = 'stock' | 'labor' | 'expense' | 'bill'
export type CostDraft = {
  inventoryIntent?: 'pending' | 'external'
  warrantyLine?: string
  jobServiceId?: string
  id: string
  actual: boolean
  estimateId?: string
  allocation?: number
  category: Category
  serviceFee?: ServiceFee
  directTax?: true
  source: Source
  description: string
  reference: string
  date: string
  quantity: string // hours are captured as whole minutes, never a binary fraction of an hour
  unit: string // canonical decimal, per hour for labor
  productId?: string
  inboundId?: string
  employeeId?: string
  supplierId?: string
  accountId?: string
  due?: string
  currency?: CurrencyCode
  payment?: 'paid' | 'later' | 'partial'
  paidAmount?: string
  paidOn?: string
  method?: AdminMethod
  evidence?: 'internal' | 'declared' | 'generated'
  files?: WorkAttachment[]
}
type Stamp = { at: string; actor: string }
export type ServiceCost = CostDraft & {
  orderId: string
  currency: CurrencyCode
  amountMinor: string
  plannedQuantity?: string
  state: 'draft' | 'approved' | 'posted' | 'reversed' | 'discarded'
  purchaseId?: string
  receiptId?: string
  shipmentId?: string
  purchaseAccountId?: string
  itemRef?: string
  sourceName?: string
  moveId?: string
  eventId?: string
  journalId?: string
  reversalId?: string
  returnId?: string
}
export interface CostFile {
  version: 1
  orgId: string
  rows: ServiceCost[]
  approved?: { at: string; estimates: string[] }
  reviewed?: Stamp
  audit: (Stamp & {
    consumption?: Consumption
    stock?: StockDecision
    action: CostAction['kind']
    id?: string
    note?: string
    before?: ServiceCost
    correction?: FeeCorrection
  })[]
}
export type CostAction =
  | { kind:'referenceStock'; id:string; moveId:string; estimateId?:string }
  | { kind: 'reconcileStock'; id: string; moveId: string; choice: StockDecision['choice']; note: string }
  | ({ kind: 'classify'; id: string } & FeeDecision)
  | { kind: 'save'; draft: CostDraft; confirm?: boolean }
  | { kind: 'post'; id: string }
  | { kind: 'discard'; id: string }
  | { kind: 'reverse'; id: string; note: string }
  | { kind:'progress'; serviceId:string; completed:number }
  | { kind:'consume'; line:string; quantity:number; id:string }
  | { kind: 'review' }
  | { kind: 'plan'; plan: ServiceDates }
  | { kind: 'deliver' }
export interface CostRequest {
  orderId: string
  orgId: string
  currency: CurrencyCode
  revision: number
  action: CostAction
}
export type CostError =
  | 'origin'
  | 'classification'
  | 'allocation'
  | 'payment'
  | 'access'
  | 'stale'
  | 'state'
  | 'period'
  | 'stock'
  | 'sold'
  | 'basis'
  | 'purchase'
  | 'labor'
  | 'bill'
  | 'duplicate'
  | 'invalid'
  | 'evidence'
  | 'settled'
  | 'dates'
  | 'ledger'
  | 'pending'
export type Result = { ok: true; next: AppData } | { ok: false; error: CostError }
const fail = (error: CostError): Result => ({ ok: false, error })
const norm = (s: string) => s.trim().normalize('NFKC').replace(/\s+/g, ' ').toUpperCase()
const one = <T>(rows: T[]) => (rows.length === 1 ? rows[0] : undefined)
export const activeCosts = (o: WorkOrder) => o.costing?.rows.filter((r) => r.state === 'posted') ?? []
export const usedAccount = (d: AppData, id: string) =>
  freightBill(d,id)||d.workOrders.some((o) => activeCosts(o).some((r) => r.accountId === id))
export const linkedCost = (d: AppData, id: string) => d.workOrders.flatMap(activeCosts).find((r) => r.accountId === id)
const minorLimit = BigInt(Number.MAX_SAFE_INTEGER)

export function validDates(plan: ServiceDates) {
  if (
    !plan ||
    typeof plan !== 'object' ||
    Array.isArray(plan) ||
    (plan.trackDelivery !== undefined && typeof plan.trackDelivery !== 'boolean') ||
    [plan.start, plan.finish, plan.delivery].some((s) => s !== undefined && typeof s !== 'string')
  )
    return false
  const dates = [plan.start, plan.finish, plan.delivery].filter((s): s is string => !!s)
  return (
    (!plan.delivery || plan.trackDelivery === true) && dates.every((s, i) => isValidIso(s) && (!i || s >= dates[i - 1]))
  )
}
export function planPatch(order: WorkOrder | undefined, input: ServiceDates | undefined, ctx: Ctx) {
  if (!input) return {}
  const plan: ServiceDates = {
    start: input.start || undefined,
    finish: input.finish || undefined,
    delivery: input.delivery || undefined,
    trackDelivery: !!input.trackDelivery,
  }
  if (JSON.stringify(plan) === JSON.stringify(order?.plan)) return {}
  return {
    plan,
    scheduleHistory: [
      ...(order?.scheduleHistory ?? []),
      { previous: order?.plan, plan, actor: ctx.actor.id, at: ctx.now },
    ],
  }
}

const monetary = (x: CostDraft) => x.actual && (x.source === 'expense' || x.source === 'bill')
const documented = (x: CostDraft) => x.actual && x.source === 'expense'
const approvedCurrency = (x: ServiceCost, o: WorkOrder) =>
  SUPPORTED_CURRENCIES.includes(x.currency) && (x.currency === o.currency || monetary(x))
export const internalReference = (id: string) => 'OS-EXP-' + id
export function paymentMinor(row: ServiceCost): bigint {
  return row.payment === 'paid'
    ? BigInt(row.amountMinor)
    : row.payment === 'partial'
      ? (parseMinor(row.paidAmount ?? '', row.currency) ?? -1n)
      : 0n
}

function validTerms(row: ServiceCost) {
  if (row.files !== undefined && (!documented(row) || !Array.isArray(row.files) || !validFiles(row.files))) return false
  if (
    row.evidence !== undefined &&
    (!documented(row) ||
      !['internal', 'declared', 'generated'].includes(row.evidence) ||
      (row.evidence === 'generated' && row.reference !== internalReference(row.id)))
  )
    return false
  if (row.payment === undefined) return !(row.paidAmount || row.paidOn || row.method)
  if (row.payment === 'partial' && (typeof row.paidAmount !== 'string' || row.paidAmount.length > 25)) return false
  if (row.payment !== 'paid' && row.amountMinor !== '0' && (!row.due || !isValidIso(row.due) || row.due < row.date))
    return false
  if (!documented(row) || !['paid', 'later', 'partial'].includes(row.payment)) return false
  if (row.payment === 'later') return !(row.paidAmount || row.paidOn || row.method)
  const n = paymentMinor(row)
  return (
    !!row.method &&
    methods.includes(row.method) &&
    !!row.paidOn &&
    isValidIso(row.paidOn) &&
    row.paidOn >= row.date &&
    n > 0n &&
    (row.payment === 'paid' ? !row.paidAmount : n < BigInt(row.amountMinor)) &&
    fromNumber(toDisplayNumber(n, row.currency), row.currency) === n
  )
}

// Validate the optional extension before importing a backup. Existing v1 orders without it are untouched.
export function validServiceExtensions(d: AppData) {
  if (d.services?.some(s=>s?.materials!==undefined&&!validRoles(s.materials)))return false
  const typed = new Set(d.accounts.filter((a) => a.serviceFee !== undefined).map((a) => a.id))
  for (const event of d.ledger.events) {
    if (
      event.type === 'payable.created' &&
      event.payload.serviceFee !== undefined &&
      typeof event.payload.accountId === 'string'
    )
      typed.add(event.payload.accountId)
  }
  const ids = new Set<string>(),
    accounts = new Set<string>()
  for (const o of d.workOrders) {
    if (!o || typeof o !== 'object' || !validQuoteHistory(o) || !validStockQuote(d, o)||!validBuilder(d,o)) return false
    if (o.plan && !validDates(o.plan)) return false
    if (
      o.scheduleHistory &&
      (!Array.isArray(o.scheduleHistory) || o.scheduleHistory.some((s) => !s?.plan || !validDates(s.plan)))
    )
      return false
    if (
      o.delivered &&
      (!o.plan?.trackDelivery ||
        o.status !== 'completed' ||
        !isValidIso(o.delivered.date) ||
        !o.delivered.actor ||
        !o.delivered.at)
    )
      return false
    const f = o.costing
    if (f === undefined) continue
    if (!f || f.version !== 1 || f.orgId !== d.ledger.orgId || !Array.isArray(f.rows) || !Array.isArray(f.audit))
      return false
    if (f.audit.some((a) => !a?.actor || !a.at || !a.action)) return false
    const references = new Set<string>()
    for (const h of f.audit) {
      if (h.action === 'referenceStock' || h.consumption !== undefined) {
        const c = h.consumption
        if (
          h.action !== 'referenceStock' ||
          !c ||
          !h.id ||
          references.has(c.moveId) ||
          references.has(h.id) ||
          f.rows.some((r) => r?.id === h.id && r.state !== 'discarded') ||
          (c.estimateId !== undefined &&
            !f.rows.some((r) => r?.id === c.estimateId && !r.actual && r.state === 'approved')) ||
          !d.moves.some(
            (m) =>
              m.id === c.moveId &&
              m.kind === 'out' &&
              m.environment === o.environment &&
              m.productId === c.productId &&
              (c.saleId
                ? !c.serviceCostId && c.saleId === o.saleId && saleIssue(m, c.saleId)
                : !!c.serviceCostId && m.serviceCostId === c.serviceCostId && m.workOrderId === o.id),
          ) ||
          !d.ledger.journal.some(
            (j) =>
              j.orgId === f.orgId &&
              j.environment === o.environment &&
              j.currency === o.currency &&
              j.id === c.journalId &&
              j.eventId === c.eventId &&
              (c.saleId ? j.links.saleId === c.saleId : j.links.stockMoveId === c.moveId),
          )
        )
          return false
        references.add(c.moveId)
        references.add(h.id)
      }
      if (h.action !== 'reconcileStock' && !h.stock) continue
      if (
        h.action !== 'reconcileStock' ||
        !h.stock ||
        !h.stock.saleId ||
        h.stock.saleId !== o.saleId ||
        !h.stock.moveId ||
        !h.stock.journalId ||
        !d.moves.some(
          (m) =>
            m.id === h.stock!.moveId &&
            m.productId === h.stock!.productId &&
            m.environment === o.environment &&
            saleIssue(m, h.stock!.saleId),
        ) ||
        !d.ledger.journal.some(
          (j) =>
            j.id === h.stock!.journalId &&
            j.orgId === f.orgId &&
            j.environment === o.environment &&
            j.currency === o.currency,
        ) ||
        !o.items.some((i) => i.productId && i.productId === h.stock!.productId) ||
        !['included', 'separate'].includes(h.stock.choice) ||
        typeof h.note !== 'string' ||
        h.note.trim().length < 3 ||
        !f.rows.some((r) => r?.id === h.id && materialBill(r))
      )
        return false
    }
    const decisions = new Set<string>()
    for (const h of f.audit) {
      if (h.action !== 'classify' && h.correction === undefined) continue
      const row = f.rows.find((r) => r?.id === h.id)
      if (
        h.action !== 'classify' ||
        !row ||
        !h.correction ||
        decisions.has(row.id) ||
        !validCorrection(d, o, row, h.correction)
      )
        return false
      decisions.add(row.id)
    }
    for (const r of f.rows) {
      if (
        !r ||
        !r.id ||
        ids.has(r.id) ||
        r.orderId !== o.id ||
        !approvedCurrency(r, o) ||
        (r.inventoryIntent!==undefined && (!documented(r) || !['pending','external'].includes(r.inventoryIntent) ||
          (r.inventoryIntent==='pending' && r.state!=='draft' && r.state!=='discarded'))) ||
        typeof r.actual !== 'boolean' ||
        !categories.includes(r.category) ||
        !['stock', 'expense', 'labor', 'bill'].includes(r.source) ||
        !(r.actual ? ['draft', 'discarded', 'posted', 'reversed'] : ['draft', 'discarded', 'approved']).includes(
          r.state,
        ) ||
        typeof r.amountMinor !== 'string' ||
        !/^(0|[1-9]\d{0,15})$/.test(r.amountMinor) ||
        BigInt(r.amountMinor) > minorLimit ||
        !isValidIso(r.date) ||
        !validTerms(r) ||
        !validFeeFields(r) ||
        typeof r.reference !== 'string' ||
        typeof r.description !== 'string' ||
        typeof r.quantity !== 'string' ||
        typeof r.unit !== 'string' ||
        !f.audit.some((a) => a.action === 'save' && a.id === r.id)
      )
        return false
      ids.add(r.id)
      if (r.state === 'posted') {
        if (!r.reference.trim() || !f.audit.some((a) => a.id === r.id && a.action === 'post')) return false
        if (
          (r.serviceFee || decisions.has(r.id) || (r.accountId && typed.has(r.accountId))) &&
          r.amountMinor !== '0' &&
          !expenseStatus(d, o, r)
        )
          return false
        if (r.payment && r.amountMinor !== '0' && !r.accountId) return false
        if (r.accountId) {
          if (accounts.has(r.accountId)) return false
          accounts.add(r.accountId)
          if (r.payment === 'paid' || r.payment === 'partial') {
            const s = d.accounts.find(
              (a) => a.id === r.accountId && a.currency === r.currency && a.environment === o.environment,
            )?.settlements?.[0]
            if (
              !s ||
              s.operationId !== 'initial-' + r.id ||
              s.date !== r.paidOn ||
              s.administrative?.method !== r.method ||
              s.administrative?.amountMinor !== String(paymentMinor(r)) ||
              s.administrative?.reference !== r.reference ||
              !expenseStatus(d, o, r)
            )
              return false
          }
        }
      }
    }
    if (
      f.approved &&
      JSON.stringify(f.approved.estimates) !==
        JSON.stringify(f.rows.filter((r) => r.state === 'approved').map((r) => r.id))
    )
      return false
    if (!validAllocations(o)) return false
    if (
      f.reviewed &&
      (!f.reviewed.actor || !f.reviewed.at || !f.audit.some((a) => a.action === 'review' && a.at === f.reviewed!.at))
    )
      return false
  }
  return true
}

export function eligibleBill(d: AppData, o: WorkOrder, a: Account) {
  if (
    a.source !== 'manual' ||
    a.kind !== 'payable' ||
    a.canceledAt ||
    !a.currency ||
    !SUPPORTED_CURRENCIES.includes(a.currency) ||
    a.environment !== o.environment ||
    a.sourceId ||
    a.employeeId ||
    usedAccount(d, a.id)
  )
    return
  const origin = one(activeObligations(d.ledger, a.id))
  if (
    !origin ||
    origin.event.type !== 'payable.created' ||
    origin.event.environment !== o.environment ||
    origin.event.orgId !== d.ledger.orgId ||
    origin.event.currency !== a.currency ||
    origin.amount !== fromNumber(a.amount, a.currency)
  )
    return
  const debit = one(origin.entry.lines.filter((l) => l.side === 'debit'))
  const expense = debit && accountByCode(d.ledger, debit.accountCode)
  if (
    expense?.class !== 'expense' ||
    expense.subtype === 'expense_payroll' ||
    !debit ||
    debit.amountMinor !== String(origin.amount)
  )
    return
  return origin
}

export function inputCost(d: AppData, o: WorkOrder, x: CostDraft, day: string): ServiceCost | CostError {
  if (!validFeeFields(x)) return 'classification'
  if (x.jobServiceId!==undefined && !o.items.some(i=>i.serviceId && i.serviceId===x.jobServiceId)) return 'invalid'
  const c = documented(x) ? (x.currency ?? o.currency) : o.currency
  if (!SUPPORTED_CURRENCIES.includes(c) || (!monetary(x) && x.currency !== undefined && x.currency !== o.currency))
    return 'access'
  if (!documented(x) && (x.payment || x.method || x.paidAmount || x.paidOn || x.evidence || x.files)) return 'invalid'
  if (
    !categories.includes(x.category) ||
    !['stock', 'labor', 'expense', 'bill'].includes(x.source) ||
    !/^[a-zA-Z0-9_-]{6,80}$/.test(x.id) ||
    typeof x.description !== 'string' ||
    typeof x.reference !== 'string' ||
    typeof x.unit !== 'string' ||
    typeof x.quantity !== 'string' ||
    !x.description.trim() ||
    x.description.length > 300 ||
    x.reference.length > 160 ||
    typeof x.actual !== 'boolean' ||
    !isValidIso(x.date) ||
    x.date > day ||
    (x.source !== 'bill' && x.date < o.date)
  )
    return 'invalid'
  const row: ServiceCost = {
    orderId: o.id,
    currency: c,
    id: x.id,
    ...(x.jobServiceId?{jobServiceId:x.jobServiceId}:{}),
    category: x.category,
    ...(x.serviceFee ? { serviceFee: x.serviceFee } : {}),
    ...(x.directTax ? { directTax: x.directTax } : {}),
    actual: x.actual,
    state: 'draft',
    source: x.source,
    date: x.date,
    description: x.description.trim(),
    reference: x.reference.trim(),
    unit: '',
    quantity: '',
    amountMinor: '',
  }
  if (documented(x) && x.inventoryIntent !== undefined) {
    if (!['pending','external'].includes(x.inventoryIntent)) return 'invalid'
    row.inventoryIntent = x.inventoryIntent
  }
  const qText = x.quantity.trim().replace(',', '.')
  const q = /^\d{1,12}(\.\d{1,6})?$/.test(qText) ? Number(qText) : 0
  let amount: bigint | null = null
  if (x.source === 'bill') {
    const a = one(d.accounts.filter((a) => a.id === x.accountId))
    const origin = a && eligibleBill(d, o, a)
    if (!x.actual || !a || !origin || origin.event.accountingDate > day || x.category === 'labor') return 'bill'
    amount = origin.amount
    Object.assign(row, {
      accountId: a.id,
      currency: a.currency,
      supplierId: a.contactId,
      sourceName: a.contactName,
      quantity: '1',
      unit: formatDecimal(amount, a.currency!),
      date: origin.event.accountingDate,
      reference: a.documentNumber || a.id,
      eventId: origin.event.id,
      journalId: origin.entry.id,
    })
  } else if (x.source === 'stock') {
    if (!['part', 'material'].includes(x.category)) return 'invalid'
    const p = one(d.products.filter((p) => p.id === x.productId && p.environment === o.environment))
    if (
      !p ||
      p.active === false ||
      !(q > 0) ||
      (p.saleByWeight && p.unit === 'kg' ? weightInGrams(q) === null : !Number.isSafeInteger(q))
    )
      return 'stock'
    if (x.warrantyLine){
      const item=o.items.find(i=>i.use?.id===x.warrantyLine&&i.productId===p.id)
      if(!o.noCharge||!item||!x.actual||o.saleId||o.status!=='in_progress'||q>pendingWarranty(o,item)||p.cost<=0)return 'sold'
      row.warrantyLine=x.warrantyLine
    }else if (o.items.some((i) => i.productId === p.id)) return 'sold'
    if (costCurrency(d, p) !== c || !Number.isFinite(p.cost) || p.cost < 0) return 'basis'
    if (x.actual && q > p.stock) return 'stock'
    const valuation = (quantity: number) => {
      const price = merchandiseValue([{ quantity, unitValue: p.cost }], c, true)
      return price === null ? null : fromNumber(price, c)
    }
    // Round the remaining inventory, not every consumed fragment in isolation.
    if (x.actual) {
      const before = valuation(p.stock)
      const after = valuation(p.saleByWeight ? adjustWeightStock(p.stock, -q) : p.stock - q)
      if (before === null || after === null) return 'basis'
      amount = before - after
    } else amount = valuation(q)
    if (!amount && p.cost > 0) return 'basis'
    Object.assign(row, { productId: p.id, sourceName: p.name, quantity: String(q), unit: String(p.cost) })
    if (x.inboundId) {
      const inbound = one(
        d.moves.filter(
          (m) => m.id === x.inboundId && m.kind === 'in' && m.productId === p.id && m.environment === o.environment,
        ),
      )
      const purchase =
        inbound && one(d.purchases.filter((a) => a.environment === o.environment && a.id === inbound.purchaseId))
      const trace = purchase && tracePurchase(d, purchase)
      const receipt = trace?.receipts.find((r) => r.id === inbound?.receiptId)
      if (
        !purchase ||
        !trace ||
        !inbound ||
        !trace.moves.includes(inbound) ||
        inbound.date > x.date ||
        purchase.currency !== c ||
        !trace.events.some(
          (e) =>
            e.type === 'purchase.recorded' &&
            e.currency === c &&
            e.payload.receiptId === inbound.receiptId &&
            activeJournal(d.ledger, e),
        )
      )
        return 'purchase'
      const consumed = d.workOrders
        .filter((w) => w.environment === o.environment)
        .flatMap(activeCosts)
        .filter((v) => v.inboundId === inbound.id)
      const units = (n: number) => parseMinor(String(n), 'USDC') ?? -1n
      if (consumed.reduce((sum, v) => sum + units(Number(v.quantity)), units(q)) > units(inbound.qty)) return 'purchase'
      Object.assign(row, {
        inboundId: inbound.id,
        purchaseId: purchase.id,
        supplierId: purchase.supplierId,
        purchaseAccountId: trace.account?.id,
        receiptId: receipt?.id,
        shipmentId: receipt?.shipmentId,
        itemRef: receipt?.lines.find((l) => l.productId === p.id)?.itemId ?? p.id,
      })
    }
  } else {
    const unit = x.unit.trim().replace(',', '.')
    const rate = unit.length <= 25 ? parseMinor(unit, c) : null
    if (rate === null || rate < 0n || rate > minorLimit || q <= 0) return 'invalid'
    row.quantity = String(q)
    row.unit = formatDecimal(rate, c)
    if (x.source === 'labor') {
      const e = one(d.employees.filter((e) => e.id === x.employeeId && e.environment === o.environment && e.active))
      if (
        !e ||
        x.category !== 'labor' ||
        !Number.isSafeInteger(q) ||
        q > 1440 ||
        (x.actual && e.admission && x.date < e.admission)
      )
        return 'labor'
      row.employeeId = e.id
      row.sourceName = e.name
      amount = (rate * BigInt(q) + 30n) / 60n
    } else {
      if (x.category === 'labor') return 'labor'
      if (x.supplierId) {
        const supplier = one(
          d.contacts.filter((s) => s.id === x.supplierId && s.kind === 'supplier' && s.environment === o.environment),
        )
        if (!supplier) return 'access'
        row.supplierId = supplier.id
        row.sourceName = supplier.name
      }
      const decimal = parseMinor(qText, 'USDC')
      if (!decimal) return 'invalid'
      amount = (rate * decimal + 500000n) / 1000000n
      if (x.actual) {
        if (x.files !== undefined) {
          if (!Array.isArray(x.files) || !validFiles(x.files)) return 'evidence'
          if (x.files.length) row.files = x.files.map(({ id, name, content, size }) => ({ id, name, content, size }))
        }
        if (!row.reference || row.reference === internalReference(row.id)) {
          row.reference = internalReference(row.id)
          row.evidence = 'generated'
        } else if (x.evidence) row.evidence = x.evidence
        if (x.payment !== undefined) {
          if (!['paid', 'partial', 'later'].includes(x.payment)) return 'payment'
          row.payment = x.payment
          if (x.payment !== 'later') {
            if (!x.paidOn || !isValidIso(x.paidOn) || x.paidOn < x.date || x.paidOn > day) return 'dates'
            row.paidOn = x.paidOn
            row.method = x.method
            if (x.payment === 'partial') {
              const value =
                typeof x.paidAmount === 'string' && x.paidAmount.length <= 25
                  ? parseMinor(x.paidAmount.replace(',', '.'), c)
                  : null
              if (!value || value < 0n || value >= amount) return 'payment'
              row.paidAmount = formatDecimal(value, c)
            } else if (x.paidAmount) return 'payment'
          } else if (x.paidOn || x.method || x.paidAmount) return 'payment'
        } else if (x.paidOn || x.method || x.paidAmount) return 'payment'
        if (amount > 0n && row.payment !== 'paid') {
          if (!x.due || !isValidIso(x.due) || x.due < x.date) return 'dates'
          row.due = x.due
        }
      }
    }
    if (rate > 0n && !amount) return 'invalid'
  }
  if (amount === null || amount < 0n || amount > minorLimit || fromNumber(toDisplayNumber(amount, c), c) !== amount)
    return 'invalid'
  if (!assignEstimate(o, x, row)) return 'allocation'
  row.amountMinor = String(amount)
  if (!validTerms(row)) return 'payment'
  return row
}

function expenseCategory(c: Category, fee?: ServiceFee) {
  if (fee) return serviceFees[fee].category
  return c === 'contractor'
    ? 'Serviços terceirizados'
    : c === 'transport'
      ? 'Fretes'
      : c === 'travel'
        ? 'Viagens e deslocamentos'
        : c === 'rental'
          ? 'Aluguel'
          : 'Outras despesas'
}

function stockChange(d: AppData, o: WorkOrder, r: ServiceCost, back: boolean, day: string): AppData | null {
  const p = one(d.products.filter((v) => v.environment === o.environment && v.id === r.productId))
  if (!p || costCurrency(d, p) !== o.currency) return null
  const qty = Number(r.quantity)
  const delta = back ? qty : -qty
  const stock = p.saleByWeight ? adjustWeightStock(p.stock, delta) : p.stock + delta
  if (
    stock < 0 ||
    !Number.isFinite(stock) ||
    (p.saleByWeight ? weightInGrams(stock) === null : !Number.isSafeInteger(stock))
  )
    return null
  const id = back ? 'return-' + r.id : 'consume-' + r.id
  if (d.moves.some((m) => m.id === id)) return null
  if (back) {
    const prior = one(
      d.moves.filter(
        (m) =>
          m.id === r.moveId &&
          m.environment === o.environment &&
          m.productId === p.id &&
          m.qty === qty &&
          m.kind === 'out' &&
          m.serviceCostId === r.id &&
          m.workOrderId === o.id,
      ),
    )
    if (!prior) return null
    r.returnId = id
  } else r.moveId = id
  const move: StockMove = {
    id,
    workOrderId: o.id,
    serviceCostId: r.id,
    productId: p.id,
    qty,
    kind: back ? 'in' : 'out',
    date: back ? day : r.date,
    environment: o.environment,
    note: 'OS-' + o.id + ' · ' + r.description + ' · ' + r.reference,
  }
  const value = (qty: number, unitValue: number) => {
    const cost = merchandiseValue([{ quantity: qty, unitValue }], o.currency, true)
    return cost === null ? null : fromNumber(cost, o.currency)
  }
  const priorValue = value(p.stock, p.cost)
  if (priorValue === null) return null
  const target = priorValue + (back ? 1n : -1n) * BigInt(r.amountMinor)
  const basis =
    back && (String(p.cost) !== r.unit || value(stock, p.cost) !== target)
      ? addAcquisition(d, p, qty, toDisplayNumber(BigInt(r.amountMinor), o.currency), o.currency, day)
      : { cost: p.cost, costCurrency: o.currency }
  if (basis.costCurrency !== o.currency || !Number.isFinite(basis.cost) || value(stock, basis.cost) !== target)
    return null
  return { ...d, products: d.products.map((v) => (v === p ? { ...p, stock, ...basis } : v)), moves: [move, ...d.moves] }
}

// Ignore property ordering across JSON backup/reload. A different receipt, attachment or price is a different intent.
function sameCost(a: ServiceCost, b: ServiceCost) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof ServiceCost)[])
  for (const k of keys) {
    if (k === 'files') {
      if (
        a.files?.length !== b.files?.length ||
        a.files?.some((f, i) => {
          const v = b.files?.[i]
          return !v || v.id !== f.id || v.name !== f.name || v.content !== f.content || v.size !== f.size
        })
      )
        return false
    } else if (a[k] !== b[k]) return false
  }
  return true
}

type Posting = { data: AppData; record: ServiceCost }
function post(d: AppData, o: WorkOrder, old: ServiceCost, ctx: Ctx, day: string, leg?: CashLeg): Posting | CostError {
  const row = inputCost(d, o, old, day)
  if (typeof row === 'string') return row
  // Legacy unposted drafts may predate automatic references.
  const reviewed =
    old.state === 'draft' && documented(old) && !old.reference && !old.evidence
      ? { ...old, reference: internalReference(old.id), evidence: 'generated' as const }
      : old
  if (!sameCost(reviewed, row)) return 'stale'
  if (!row.reference) return 'evidence'
  if (documented(row) && row.amountMinor !== '0') {
    if (
      row.inventoryIntent === 'pending' ||
      (o.items.some((i) => i.use) && clarifyMaterial(o, row) && row.inventoryIntent !== 'external')
    )
      return 'origin'
    // A source key is not a supplier receipt. A SKU, a similar description or an
    // equal amount alone never identifies an expense.
    if (usedSource(d, o, row.reference)) return 'duplicate'
  }
  if (documented(row) && row.category === 'fee' && row.amountMinor !== '0') {
    if (!documentedFee(row.serviceFee, row.reference, row.directTax)) return 'classification'
    if (row.serviceFee === 'network' && networkAlreadyRecorded(d, o, row.reference)) return 'duplicate'
  }
  if(documented(row)&&row.reference&&(
    d.shipments.some(s=>s.environment===o.environment&&s.tradeFreightId&&[s.id,s.tradeFreightId,s.freight?.postedAccountId].includes(row.reference))||
    d.ledger.events.some(e=>e.environment===o.environment&&e.payload.freightSource&&(e.id===row.reference||e.journalEntryId===row.reference))
  ))return 'duplicate'
  const same = d.workOrders.filter((w) => w.environment === o.environment).flatMap(activeCosts)
  if (
    same.some(
      (v) =>
        v.source === row.source &&
        row.source !== 'bill' &&
        (row.source !== 'expense' ||
          (v.currency === row.currency && v.date === row.date && v.amountMinor === row.amountMinor)) &&
        v.supplierId === row.supplierId &&
        v.employeeId === row.employeeId &&
        norm(v.reference) === norm(row.reference),
    )
  )
    return 'duplicate'
  if (
    row.source === 'labor' &&
    same
      .filter((v) => v.employeeId === row.employeeId && v.date === row.date)
      .reduce((n, v) => n + Number(v.quantity), Number(row.quantity)) > 1440
  )
    return 'labor'
  row.state = 'posted'
  // Existing expenses and hours are analytical. No second financial entry or salary is generated.
  if (row.source === 'bill' && !expenseStatus(d, o, row)) return 'ledger'
  if (row.source === 'bill' || row.source === 'labor') return { data: d, record: row }
  if (isDateClosed(d.ledger, row.date, o.environment)) return 'period'
  const stock = row.source === 'stock'
  if (stock) {
    const changed = stockChange(d, o, row, false, day)
    if (!changed) return 'stock'
    d = changed
  }
  if (!BigInt(row.amountMinor)) return { data: d, record: row }
  if (!stock) {
    if (!d.ledger.flags.adapters.payables) return 'ledger'
    if (
      d.accounts.some(
        (a) =>
          a.environment === o.environment &&
          a.kind === 'payable' &&
          !a.canceledAt &&
          (a.id === 'cost-' + row.id ||
            [a.id, a.documentNumber, a.externalRef, a.sourceId].some(
              (s) =>
                s &&
                norm(s) === norm(row.reference) &&
                a.currency === row.currency &&
                (a.issuedAt === undefined || a.issuedAt === row.date) &&
                fromNumber(a.amount, row.currency) === BigInt(row.amountMinor) &&
                a.contactId === row.supplierId,
            )),
      )
    )
      return 'duplicate'
    const bill: Account = {
      id: 'cost-' + row.id,
      source: 'manual',
      kind: 'payable',
      contactId: row.supplierId,
      contactName: row.sourceName ?? row.description,
      description: 'OS-' + o.id + ' · ' + row.description,
      category: expenseCategory(row.category, row.serviceFee),
      ...(row.serviceFee ? { serviceFee: row.serviceFee } : {}),
      documentNumber: row.reference,
      issuedAt: row.date,
      amount: toDisplayNumber(BigInt(row.amountMinor), row.currency),
      dueDate: row.due ?? row.paidOn!,
      status: 'open',
      currency: row.currency,
      environment: o.environment,
    }
    row.accountId = bill.id
    d = { ...d, accounts: [bill, ...d.accounts] }
  }
  const created = postEvent(
    d.ledger,
    {
      orgId: d.ledger.orgId,
      environment: o.environment,
      occurredAt: ctx.now,
      accountingDate: row.date,
      confirmation: 'confirmed',
      amountMinor: row.amountMinor,
      currency: row.currency,
      type: stock ? 'adjustment' : 'payable.created',
      source: stock ? { module: 'adjustment', recordId: row.id } : { module: 'payables', recordId: row.accountId! },
      idempotencyKey: stock ? 'work-cost:' + row.id + ':consumed' : 'account:' + row.accountId + ':created:r0',
      payload: {
        workOrderId: o.id,
        serviceCostId: row.id,
        reference: row.reference,
        ...(row.serviceFee ? { costCategory: row.category, serviceFee: row.serviceFee } : {}),
        ...(row.directTax ? { directTax: row.directTax } : {}),
        ...(stock
          ? {
              debit: 'cogs',
              credit: 'inventory',
              reason: 'OS-' + o.id + ' · ' + row.description,
              stockMoveId: row.moveId!,
              productId: row.productId!,
            }
          : {
              accountId: row.accountId!,
              category: expenseCategory(row.category, row.serviceFee),
              description: row.description,
              revision: 0,
            }),
      },
    },
    ctx,
  )
  if (!created.ok || created.duplicate || !created.entryId || created.status !== 'posted') return 'ledger'
  const journal = created.ledger.journal.find((j) => j.id === created.entryId)
  if (
    !journal ||
    journalNet(created.ledger, journal, stock ? 'inventory' : 'payable') !== -BigInt(row.amountMinor) ||
    !journal.lines.some((l) => l.side === 'debit' && accountByCode(created.ledger, l.accountCode)?.class === 'expense')
  )
    return 'ledger'
  row.eventId = created.eventId
  row.journalId = created.entryId
  let data = { ...d, ledger: created.ledger }
  if (row.payment === 'paid' || row.payment === 'partial') {
    if (!leg) return 'ledger'
    const paid = payExpense(data, row, ctx, toDisplayNumber(paymentMinor(row), row.currency), leg, {
      operationId: 'initial-' + row.id,
      expectedOpen: row.amountMinor,
      method: row.method,
      date: row.paidOn!,
      reference: row.reference,
    })
    if (typeof paid === 'string') return paid
    data = paid
  }
  return { data, record: row }
}

function reverse(d: AppData, o: WorkOrder, old: ServiceCost, note: string, ctx: Ctx, day: string): Posting | CostError {
  const row = { ...old, state: 'reversed' as const }
  if (note.trim().length < 3 || note.length > 300) return 'evidence'
  if (row.source === 'labor' || row.source === 'bill') return { data: d, record: row }
  if (isDateClosed(d.ledger, day, o.environment) || isDateClosed(d.ledger, row.date, o.environment)) return 'period'
  if (row.accountId) {
    const account = one(d.accounts.filter((a) => a.id === row.accountId && a.environment === o.environment))
    if (
      !account ||
      !canCancel(account, d.treasuryOps).ok ||
      account.treasuryTx ||
      account.supplierCredit ||
      account.id !== 'cost-' + row.id ||
      d.ledger.events.some(
        (e) => e.payload.accountId === account.id && e.type === 'payable.settled' && e.status !== 'failed',
      )
    )
      return 'settled'
    d = { ...d, accounts: d.accounts.map((a) => (a === account ? { ...a, canceledAt: day } : a)) }
  }
  if (row.source === 'stock') {
    const changed = stockChange(d, o, row, true, day)
    if (!changed) return 'stock'
    d = changed
  }
  if (BigInt(row.amountMinor) > 0n) {
    const e = d.ledger.events.find(
      (e) =>
        e.id === row.eventId &&
        e.environment === o.environment &&
        e.currency === row.currency &&
        e.payload.workOrderId === o.id &&
        e.amountMinor === row.amountMinor,
    )
    if (!row.journalId || !e || activeJournal(d.ledger, e)?.id !== row.journalId) return 'ledger'
    const correction = correctionFor(o, row.id)
    if (correction) {
      if (!validCorrection(d, o, old, correction)) return 'ledger'
      if (correction.journalId) {
        const adjustment = reverseCostEntry(d.ledger, correction.journalId, row.id, note, ctx)
        if (!adjustment.ok) return 'ledger'
        d = { ...d, ledger: adjustment.ledger }
      }
    }
    const reversed = reverseCostEntry(d.ledger, row.journalId, row.id, note, ctx)
    if (!reversed.ok) return 'ledger'
    d = { ...d, ledger: reversed.ledger }
    row.reversalId = reversed.value.entryId
  }
  return { data: d, record: row }
}

function soldInventoryForReview(d:AppData,o:WorkOrder) {
  const b=billing(d,o)
  const proof=b.sale && saleProof(d,b.sale)
  return b.sale&&proof&&b.state!=='review'&&b.state!=='reversed'&&soldInventory(d,o,b.sale,proof)
}
export function proven(d: AppData, o: WorkOrder, r: ServiceCost) {
  if (
    (r.currency !== o.currency && !['expense', 'bill'].includes(r.source)) ||
    r.orderId !== o.id ||
    !r.actual ||
    minorFromString(r.amountMinor) === null ||
    !r.reference
  )
    return false
  if (r.source === 'labor') return !!r.employeeId && !r.accountId
  if (
    r.source === 'stock' &&
    !one(
      d.moves.filter(
        (m) =>
          m.id === r.moveId &&
          m.serviceCostId === r.id &&
          m.workOrderId === o.id &&
          m.environment === o.environment &&
          m.kind === 'out' &&
          m.productId === r.productId &&
          m.qty === Number(r.quantity),
      ),
    )
  )
    return false
  if (r.amountMinor === '0') return !r.accountId
  const e = one(
    d.ledger.events.filter(
      (e) =>
        e.id === r.eventId &&
        e.orgId === d.ledger.orgId &&
        e.amountMinor === r.amountMinor &&
        e.currency === r.currency &&
        e.environment === o.environment,
    ),
  )
  const j = e && activeJournal(d.ledger, e)
  if (!e || !j || j.id !== r.journalId) return false
  if (r.source === 'stock')
    return (
      j.links.stockMoveId === r.moveId &&
      j.links.serviceCostId === r.id &&
      journalNet(d.ledger, j, 'inventory') === -BigInt(r.amountMinor)
    )
  return (
    e.type === 'payable.created' &&
    e.payload.accountId === r.accountId &&
    journalNet(d.ledger, j, 'payable') === -BigInt(r.amountMinor) &&
    !!expenseStatus(d, o, r)
  )
}

type Consumption = {
  moveId: string
  productId: string
  journalId: string
  eventId: string
  saleId?: string
  serviceCostId?: string
  estimateId?: string
}

export function clarifyMaterial(o: WorkOrder, x: CostDraft) {
  return (
    documented(x) &&
    (x.category === 'part' || x.category === 'material') &&
    (o.items.some((i) => i.productId) || activeCosts(o).some((r) => r.source === 'stock'))
  )
}

export function consumptionOptions(d: AppData, o: WorkOrder) {
  const sold = soldInventoryForReview(d, o)
  const options: { source: Consumption; name: string; amount: bigint }[] = sold
    ? sold.lines.map((l) => ({
        name: l.name,
        amount: l.amount,
        source: {
          moveId: l.moveId,
          productId: l.productId,
          journalId: l.journalId,
          eventId: l.eventId,
          saleId: l.saleId,
        },
      }))
    : []
  for (const r of activeCosts(o)) {
    if (r.source === 'stock' && r.moveId && r.productId && r.journalId && r.eventId && proven(d, o, r))
      options.push({
        name: r.sourceName || r.description,
        amount: BigInt(r.amountMinor),
        source: {
          moveId: r.moveId,
          productId: r.productId,
          journalId: r.journalId,
          eventId: r.eventId,
          serviceCostId: r.id,
        },
      })
  }
  return options
}

export function usedSource(d: AppData, o: WorkOrder, ref: string) {
  const key = ref.trim()
  if (!key) return false
  return (
    d.moves.some((m) => m.environment === o.environment && m.kind === 'out' && m.id === key) ||
    d.accounts.some((a) => a.environment === o.environment && a.kind === 'payable' && a.id === key) ||
    activeCosts(o).some((r) => [r.id, r.journalId, r.eventId].includes(key)) ||
    consumptionOptions(d, o).some(({ source: s }) => [s.saleId, s.journalId, s.eventId].includes(key))
  )
}

export function applyCost(d: AppData, req: CostRequest, ctx: Ctx, leg?: CashLeg): Result {
  const { action: a, orgId } = req
  const o = one(d.workOrders.filter((w) => w.id === req.orderId && w.environment === getNetwork()))
  if (
    !o ||
    ctx.actor.kind !== 'user' ||
    !ctx.actor.id.trim() ||
    !can(ctx.actor.role, a.kind === 'reverse' ? 'entry.reverse' : 'entry.post') ||
    ((a.kind === 'referenceStock' || a.kind === 'reconcileStock') && !can(ctx.actor.role, 'reconciliation.review')) ||
    (a.kind === 'classify' && !can(ctx.actor.role, 'fee.record')) ||
    orgId !== d.ledger.orgId ||
    req.currency !== o.currency ||
    (o.inventoryEstimate && o.inventoryEstimate.orgId !== orgId) ||
    (o.costing && (o.costing.orgId !== orgId || o.costing.version !== 1))
  )
    return fail('access')
  const day = businessDate(ctx.now, d.settings.accountingTimeZone)
  const stamp = { at: ctx.now, actor: ctx.actor.id }
  const file: CostFile = o.costing ?? { version: 1, orgId, rows: [], audit: [] }
  const id = a.kind === 'save' ? a.draft.id : 'id' in a ? a.id : undefined
  const old = file.rows.find((r) => r.id === id)
  if (old && (old.orderId !== o.id || !approvedCurrency(old, o))) return fail('access')
  const priorLink = id && file.audit.find(h=>h.action==='referenceStock' && h.id===id)
  if (priorLink) return a.kind==='referenceStock' && priorLink.consumption?.moveId===a.moveId &&
    priorLink.consumption.estimateId===a.estimateId ? {ok:true,next:d} : fail('duplicate')
  if(a.kind==='consume'){
    const item=o.items.find(i=>i.use?.id===a.line && i.productId)
    if(!item ||!o.noCharge||!Number.isSafeInteger(a.quantity)||a.quantity<1)return fail('invalid')
    if(old)return old.state==='posted'&&old.warrantyLine===a.line&&Number(old.quantity)===a.quantity?{ok:true,next:d}:fail('duplicate')
    const draft:CostDraft={id:a.id,source:'stock',actual:true,warrantyLine:a.line,productId:item.productId,quantity:String(a.quantity),
      category:'material',description:item.name,unit:'',reference:'OS-'+o.id+'-'+a.id,date:day}
    const saved=applyCost(d,{...req,action:{kind:'save',draft}},ctx,leg)
    if(!saved.ok)return saved
    return applyCost(saved.next,{...req,revision:req.revision+1,action:{kind:'post',id:a.id}},ctx,leg)
  }
  if (a.kind === 'classify' && old) {
    const previous = correctionFor(o, old.id)
    if (previous)
      return old.state === 'posted' &&
        validDecision(a) &&
        previous.serviceFee === a.serviceFee &&
        previous.directTax === a.directTax &&
        previous.reason === a.reason.trim() &&
        previous.evidence === a.evidence.trim() &&
        validCorrection(d, o, old, previous)
        ? { ok: true, next: d }
        : fail('duplicate')
  }
  if (a.kind === 'save' && a.confirm) {
    if (!monetary(a.draft)) return fail('state')
    // One committed-store transaction. A retry of the same intent cannot save a second draft.
    if (old?.state === 'posted') {
      if (!a.draft.actual || old.estimateId !== a.draft.estimateId || old.allocation !== a.draft.allocation)
        return fail('duplicate')
      if (old.source === 'bill')
        return a.draft.source === 'bill' &&
          old.accountId === a.draft.accountId &&
          !!expenseStatus(d, o, old) &&
          old.description === a.draft.description.trim() &&
          old.category === a.draft.category
          ? { ok: true, next: d }
          : fail('duplicate')
      const retry = inputCost(d, o, a.draft, day)
      if (typeof retry === 'string') return fail(retry)
      const { accountId, eventId, journalId } = old
      if (
        (BigInt(old.amountMinor) > 0n && !expenseStatus(d, o, old)) ||
        !sameCost(old, { ...retry, state: 'posted', accountId, eventId, journalId })
      )
        return fail('duplicate')
      return { ok: true, next: d }
    }
    const saved = applyCost(d, { ...req, action: { kind: 'save', draft: a.draft } }, ctx, leg)
    if (!saved.ok) return saved
    return applyCost(
      saved.next,
      { ...req, revision: req.revision + 1, action: { kind: 'post', id: a.draft.id } },
      ctx,
      leg,
    )
  }
  if (
    (old?.state === 'posted' && a.kind === 'post') ||
    (old?.state === 'reversed' && a.kind === 'reverse' && file.audit.some((h) => h.id === id && h.note === a.note))
  )
    return { ok: true, next: d }
  if (a.kind === 'save' && old?.state === 'draft' && old.estimateId) {
    const retry = inputCost(d, o, a.draft, day)
    if (typeof retry !== 'string' && sameCost(old, retry)) return { ok: true, next: d }
  }
  let match: import('./service-stock').SoldPart | undefined
  if (a.kind === 'reconcileStock') {
    if (
      !old ||
      old.state !== 'posted' ||
      !materialBill(old) ||
      !expenseStatus(d, o, old) ||
      (a.choice !== 'included' && a.choice !== 'separate') ||
      typeof a.note !== 'string' ||
      a.note.trim().length < 3 ||
      a.note.length > 400
    )
      return fail('evidence')
    const b = billing(d, o)
    const proof = b.sale && saleProof(d, b.sale)
    const parts = b.sale && proof && soldInventory(d, o, b.sale, proof)
    const part = parts?.lines.find((l) => l.moveId === a.moveId)
    match = part
    if (!part || b.state === 'review' || b.state === 'reversed') return fail('ledger')
    const previous = file.audit
      .slice()
      .reverse()
      .find((h) => h.action === 'reconcileStock' && h.id === old.id)
    if (
      previous?.stock?.moveId === part.moveId &&
      previous.stock.choice === a.choice &&
      previous.note === a.note.trim()
    )
      return { ok: true, next: d }
  }
  if (req.revision !== file.audit.length) return fail('stale')
  if (o.status === 'canceled') return fail('state')
  const change = (order: WorkOrder, data = d): Result => ({
    ok: true,
    next: { ...data, workOrders: data.workOrders.map((v) => (v === o ? order : v)) },
  })
  if (a.kind === 'referenceStock') {
    if (
      typeof a.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{6,80}$/.test(a.id) ||
      (old && (old.state !== 'draft' || !documented(old) || old.estimateId !== a.estimateId)) ||
      (a.estimateId !== undefined &&
        !file.rows.some((r) => r.id === a.estimateId && !r.actual && r.state === 'approved'))
    )
      return fail('state')
    const choice = one(consumptionOptions(d, o).filter((l) => l.source.moveId === a.moveId))
    if (!choice) return fail('ledger')
    if (
      file.audit.some((h) => h.consumption?.moveId === a.moveId) ||
      d.workOrders.some(
        (w) =>
          w !== o &&
          (w.costing?.rows.some((r) => r.id === a.id) ||
            w.costing?.audit.some((h) => h.consumption && h.id === a.id)),
      )
    )
      return fail('duplicate')
    const consumption = { ...choice.source, ...(a.estimateId ? { estimateId: a.estimateId } : {}) }
    // A reference only. Keep any former draft and its attachments in the audit.
    const costing: CostFile = {
      ...file,
      rows: file.rows.map((r) => (r === old ? { ...r, state: 'discarded' } : r)),
      audit: [
        ...file.audit,
        { ...stamp, action: a.kind, id: a.id, consumption, ...(old ? { before: old } : {}) },
      ],
    }
    const ledger = withAudit(
      d.ledger,
      ctx,
      'record.classified',
      'OS ' + o.id + ' · ' + a.kind + ' ' + a.moveId,
      { eventId: consumption.eventId, entryId: consumption.journalId },
    )
    return change({ ...o, costing }, { ...d, ledger })
  }
  if(a.kind==='progress'){
    const task=o.items.find(i=>i.serviceId && i.serviceId===a.serviceId)
    if(!task||o.status!=='in_progress'||o.saleId||!Number.isSafeInteger(a.completed)||a.completed<=progressOf(o,a.serviceId)||a.completed>task.qty)return fail('state')
    const progressLog=[...(o.progressLog??[]),{...stamp,serviceId:a.serviceId,completed:a.completed}]
    return change({...o,progressLog},{...d,ledger:withAudit(d.ledger,ctx,'record.classified','OS '+o.id+' · '+a.serviceId+' · '+a.completed)})
  }
  if (a.kind === 'reconcileStock') {
    const part = match
    if (!part || !old) return fail('ledger')
    if (a.choice === 'included') {
      if (old.amountMinor !== String(part.amount) || old.currency !== o.currency) return fail('allocation')
      if (
        activeCosts(o).some((r) => {
          const link = stockDecision(o, r.id)
          return r.id !== old.id && link?.choice === 'included' && link.moveId === part.moveId
        })
      )
        return fail('duplicate')
    }
    const stock: StockDecision = {
      choice: a.choice,
      moveId: part.moveId,
      productId: part.productId,
      saleId: part.saleId,
      journalId: part.journalId,
    }
    const costing: CostFile = {
      ...file,
      reviewed: undefined,
      audit: [...file.audit, { ...stamp, action: 'reconcileStock', id: old.id, note: a.note.trim(), stock }],
    }
    const ledger = withAudit(
      d.ledger,
      ctx,
      'record.classified',
      [o.id, old.id, part.saleId, part.moveId, a.choice, a.note.trim()].join(' · '),
      { entryId: part.journalId, eventId: part.eventId },
    )
    return change({ ...o, costing }, { ...d, ledger })
  }
  if (a.kind === 'classify') {
    if (!old) return fail('state')
    const result = classifyFee(d, o, old, a, day, ctx)
    if (typeof result === 'string') return fail(result)
    const { correction: c, data } = result
    const ledger = withAudit(
      data.ledger,
      ctx,
      'record.classified',
      [o.id, old.id, c.originalJournal, c.fromCode + ' → ' + c.toCode, c.serviceFee, c.reason, c.evidence].join(' · '),
      { entryId: c.journalId ?? c.originalJournal, eventId: c.eventId ?? c.originalEvent },
    )
    const costing: CostFile = {
      ...file,
      audit: [...file.audit, { ...stamp, action: 'classify', id: old.id, correction: c }],
    }
    return change({ ...o, costing }, { ...data, ledger })
  }
  if (a.kind === 'plan') {
    if (o.delivered || !validDates(a.plan)) return fail('dates')
    return change({ ...o, ...planPatch(o, a.plan, ctx) })
  }
  if (a.kind === 'deliver') {
    if (o.delivered) return { ok: true, next: d }
    if (o.status !== 'completed' || !o.plan?.trackDelivery) return fail('state')
    return change({ ...o, delivered: { ...stamp, date: day } })
  }
  let record: ServiceCost | undefined
  let data = d
  if (a.kind === 'save') {
    if (old && (old.state !== 'draft' || old.actual !== a.draft.actual)) return fail('state')
    if (!old && d.workOrders.some((w) => w.costing?.rows.some((r) => r.id === id) ||
        w.costing?.audit.some(h => h.consumption && h.id === id))) return fail('duplicate')
    if (a.draft.actual ? o.status === 'draft' : o.status !== 'draft' || !!file.approved) return fail('state')
    const draft = inputCost(d, o, a.draft, day)
    if (typeof draft === 'string') return fail(draft)
    record = draft
  } else if (a.kind === 'review') {
    if(o.noCharge&&o.items.some(i=>i.productId&&pendingWarranty(o,i)!==0))return fail('pending')
    if ((!activeCosts(o).length && !(o.items.some(i=>i.use)&&!o.noCharge&&o.saleId&&
        soldInventoryForReview(d,o))) || file.rows.some((r) => r.actual && r.state === 'draft') || o.status !== 'completed')
      return fail('pending')
    if (file.reviewed) return { ok: true, next: d }
  } else {
    if (!old) return fail('state')
    if (a.kind === 'discard') {
      if (old.state !== 'draft') return fail('state')
      record = { ...old, state: 'discarded' }
    } else {
      if (!old.actual || o.status === 'draft' || (a.kind === 'post' ? old.state !== 'draft' : old.state !== 'posted'))
        return fail('state')
      const res = a.kind === 'post' ? post(d, o, old, ctx, day, leg) : reverse(d, o, old, a.note.trim(), ctx, day)
      if (typeof res === 'string') return fail(res)
      data = res.data
      record = res.record
    }
  }
  const audit = {
    ...stamp,
    action: a.kind,
    id,
    ...(a.kind === 'reverse' ? { note: a.note.trim() } : {}),
    ...(old && a.kind === 'save' ? { before: old } : {}),
  }
  const rows = record ? (old ? file.rows.map((v) => (v === old ? record : v)) : [...file.rows, record]) : file.rows
  const costing: CostFile = {
    ...file,
    rows,
    reviewed: a.kind === 'review' ? stamp : undefined,
    audit: [...file.audit, audit],
  }
  if (!validAllocations({ ...o, costing })) return fail('allocation')
  const ledger = withAudit(data.ledger, ctx, 'record.classified', 'OS ' + o.id + ' · ' + a.kind + ' ' + (id ?? ''), {
    eventId: record?.eventId,
    entryId: record?.reversalId ?? record?.journalId,
  })
  return change({ ...o, costing }, { ...data, ledger })
}
