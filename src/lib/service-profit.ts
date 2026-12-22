import { activeJournal, journalNet } from './accounting/obligations'
import { fromNumber, minorFromString, parseMinor } from './accounting/money'
import { businessDate } from './business-date'
import { tracePurchase } from './purchase-trace'
import { billing } from './service-billing'
import { activeCosts, type ServiceCost } from './service-costs'
import { saleBreakdown, serviceRevenueMinor } from './sale-pricing'
import { accountOutstandingMinor } from './account-balances'
import type { Account, AppData, CurrencyCode, WorkOrder, Sale } from './types'
import type { NetworkId } from './network'
import type { Period } from './selectors'

export function marginBps(profit: bigint | null, revenue: bigint | null) {
  if (profit === null || revenue === null || revenue <= 0n) return null
  const abs = profit < 0n ? -profit : profit
  return ((abs * 10000n + revenue / 2n) / revenue) * (profit < 0n ? -1n : 1n)
}
const one = <T>(rows: T[]) => (rows.length === 1 ? rows[0] : undefined)
function saleProof(d: AppData, s: Sale) {
  if (s.canceledAt || !s.currency) return
  const event = one(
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
  const services = serviceRevenueMinor(s.items, s.total, s.currency)
  const total = fromNumber(s.total, s.currency)
  if (
    !event ||
    !journal ||
    services === null ||
    total === null ||
    String(total) !== event.amountMinor ||
    journalNet(d.ledger, journal, 'revenue_services') !== -services ||
    journalNet(d.ledger, journal, 'revenue_sales') !== services - total
  )
    return
  return { services, total, journal, event }
}

// Only posted cash legs count as administrative cash. An applied advance has its own earlier cash leg.
export function payments(d: AppData, a: Account) {
  if (!a.currency || a.canceledAt) return null
  const open = accountOutstandingMinor(a)
  if (open === null || open < 0n || (open === 0n) !== (a.status === 'paid')) return null
  let admin = 0n,
    external = 0n
  const ids = new Set<string>()
  for (const s of a.settlements ?? []) {
    if (ids.has(s.id)) return null
    ids.add(s.id)
    if (s.advanceId) {
      if (a.kind !== 'receivable') return null
      continue
    }
    const event = one(
      d.ledger.events.filter(
        (e) =>
          e.payload.accountId === a.id &&
          e.payload.settlementId === s.id &&
          e.environment === a.environment &&
          e.currency === a.currency &&
          e.type === (a.kind === 'payable' ? 'payable.settled' : 'receivable.settled') &&
          activeJournal(d.ledger, e),
      ),
    )
    const j = event && activeJournal(d.ledger, event)
    const v = fromNumber(s.amount, a.currency)
    if (!j || !event || v === null || v <= 0n || event.amountMinor !== String(v) || event.accountingDate !== s.date)
      return null
    if (s.treasuryTx || s.rail || s.verified) {
      if (!s.treasuryTx || !s.verified || event.payload.txRef !== s.treasuryTx || event.payload.settleIn === 'cash')
        return null
      external += v
    } else {
      const cash = one(
        d.entries.filter(
          (x) =>
            x.id === j.links.cashEntryId &&
            x.sourceId === a.id &&
            x.settlementId === s.id &&
            x.environment === a.environment &&
            x.currency === a.currency,
        ),
      )
      if (
        !cash ||
        cash.type !== (a.kind === 'payable' ? 'out' : 'in') ||
        fromNumber(cash.amount, a.currency) !== v ||
        journalNet(d.ledger, j, 'cash') !== (a.kind === 'payable' ? -v : v)
      )
        return null
      admin += v
    }
  }
  return { admin, external, open }
}
export function expenseStatus(d: AppData, o: WorkOrder, r: ServiceCost) {
  if (!r.accountId) return null
  const bill = one(
    d.accounts.filter(
      (a) =>
        a.id === r.accountId &&
        a.kind === 'payable' &&
        a.source === 'manual' &&
        a.environment === o.environment &&
        a.currency === o.currency &&
        String(fromNumber(a.amount, o.currency)) === r.amountMinor,
    ),
  )
  return bill ? payments(d, bill) : null
}
// Attribute supplier cash once, only when the whole documented purchase was
// consumed by this order. Never prorate a shared order, payroll or general stock.
function dedicatedPurchases(d: AppData, o: WorkOrder, rows: ServiceCost[]) {
  const bills: ReturnType<typeof payments>[] = []
  let shared = 0
  for (const id of new Set(rows.flatMap((r) => (r.source === 'stock' && r.purchaseId ? [r.purchaseId] : [])))) {
    const p = one(
      d.purchases.filter((p) => p.id === id && p.environment === o.environment && p.currency === o.currency),
    )
    const trace = p && tracePurchase(d, p)
    const account = trace?.account
    const allocations = rows.filter((r) => r.purchaseId === id)
    const units = (n: number | string) => parseMinor(String(n), 'USDC') ?? -1n
    if (
      !p ||
      !trace ||
      !account ||
      !p.stockPosted ||
      account.canceledAt ||
      account.supplierCredit ||
      account.currency !== o.currency ||
      fromNumber(account.amount, o.currency) !== fromNumber(p.total, o.currency) ||
      allocations.some(
        (r) =>
          r.purchaseAccountId !== account.id ||
          !trace.moves.some((m) => m.id === r.inboundId && m.productId === r.productId),
      ) ||
      p.items.some((item) => {
        const requested = p.items.filter((i) => i.productId === item.productId).reduce((n, i) => n + units(i.qty), 0n)
        const consumed = allocations
          .filter((r) => r.productId === item.productId)
          .reduce((n, r) => n + units(r.quantity), 0n)
        return requested <= 0n || requested !== consumed
      }) ||
      trace.moves.some(
        (m) =>
          allocations.filter((r) => r.inboundId === m.id).reduce((n, r) => n + units(r.quantity), 0n) !== units(m.qty),
      )
    ) {
      shared++
      continue
    }
    bills.push(payments(d, account))
  }
  return { bills, shared }
}

function proven(d: AppData, o: WorkOrder, r: ServiceCost) {
  if (
    r.currency !== o.currency ||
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
        e.amountMinor === r.amountMinor &&
        e.currency === o.currency &&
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

export function progress(o: WorkOrder, today: string, zone?: string) {
  const finished = o.status === 'completed'
  const completed = finished
    ? o.history
        ?.slice()
        .reverse()
        .find((s) => s.status === 'completed')
    : undefined
  const delivered = o.delivered
  const awaiting = finished && !!o.plan?.trackDelivery && !delivered
  const live = o.status !== 'canceled'
  return {
    finished,
    completed: completed?.completedOn ?? (completed?.at ? businessDate(completed.at, zone) : undefined),
    delivered: delivered?.date,
    awaiting,
    lateFinish: !!(live && !finished && o.plan?.finish && o.plan.finish < today),
    lateDelivery: !!(live && !delivered && o.plan?.trackDelivery && o.plan.delivery && o.plan.delivery < today),
  }
}

export function servicePerformance(d: AppData, o: WorkOrder) {
  const b = billing(d, o),
    sale = b.sale
  const proof = sale && saleProof(d, sale)
  const scoped = !o.costing || o.costing.orgId === d.ledger.orgId
  const valid = scoped && o.status !== 'canceled' && !['review', 'reversed'].includes(b.state)
  const recognized = valid && proof ? proof.services : null
  const lines = saleBreakdown(o.items, o.currency)
  const approved = lines ? o.items.reduce((n, i, k) => n + (i.serviceId ? lines.subtotals[k] : 0n), 0n) : null
  const product = proof && valid ? proof.total - proof.services : null
  const productCost = proof && valid && !sale?.cogsStatus ? journalNet(d.ledger, proof.journal, 'cogs') : null
  const costs = scoped ? activeCosts(o) : []
  const estimates = scoped
    ? (o.costing?.rows.filter((r) => !r.actual && (r.state === 'approved' || r.state === 'draft')) ?? [])
    : []
  const sum = (rows: ServiceCost[]) =>
    rows.length &&
    rows.every((r) => r.currency === o.currency && r.orderId === o.id && minorFromString(r.amountMinor) !== null)
      ? rows.reduce((n, r) => n + BigInt(r.amountMinor), 0n)
      : null
  const estimated = sum(estimates)
  const planned = estimated !== null && approved !== null ? approved - estimated : null
  const actual = sum(costs)
  const intact = scoped && new Set(costs.map((v) => v.id)).size === costs.length && costs.every((r) => proven(d, o, r))
  const reviewed =
    !!o.costing?.reviewed &&
    intact &&
    !o.costing.rows.some((r) => r.actual && r.state === 'draft') &&
    o.status === 'completed'
  const profit = reviewed && recognized !== null && actual !== null ? recognized - actual : null
  const margin = marginBps(profit, recognized)
  const projected = marginBps(planned, approved)
  const purchases = dedicatedPurchases(d, o, costs)
  const bills = [...costs.filter((r) => r.accountId).map((r) => expenseStatus(d, o, r)), ...purchases.bills]
  const totalPayments = (key: 'admin' | 'open' | 'external') =>
    intact && bills.every((p) => p !== null) ? bills.reduce((n, p) => n + p[key], 0n) : null
  const paid = totalPayments('admin')
  const pending = totalPayments('open')
  const externalCosts = totalPayments('external')
  const received = b.account ? payments(d, b.account) : null
  const cashIn =
    !valid || b.advanced === null
      ? null
      : !sale
        ? b.advanced
        : !proof
          ? null
          : b.account
            ? received
              ? b.advanced + received.admin
              : null
            : journalNet(d.ledger, proof.journal, 'cash') === b.total
              ? b.total
              : null
  const due = sale && proof && valid && cashIn !== null ? b.due : null
  const flow = cashIn !== null && paid !== null ? cashIn - paid : null
  return {
    recognized,
    approved,
    product,
    productCost,
    estimated,
    actual,
    reviewed,
    intact,
    profit,
    margin,
    projected,
    planned,
    orderProfit: profit !== null && product !== null && productCost !== null ? profit + product - productCost : null,
    variance: estimated !== null && actual !== null ? actual - estimated : null,
    delta: margin !== null && projected !== null ? margin - projected : null,
    exclusivePurchases: purchases.bills.length,
    sharedPurchases: purchases.shared,
    paid,
    pending,
    externalCosts,
    cashIn,
    externalIn: received?.external ?? 0n,
    flow,
    due,
    revenueDate: proof?.event.accountingDate,
    quote: o.originalQuoteMinor ? minorFromString(o.originalQuoteMinor) : null,
  }
}

type JobReturn = ReturnType<typeof servicePerformance>
export interface ServiceRow {
  name: string
  client: string
  category: string
  id: string
  currency: CurrencyCode
  serviceIds: string[]
  invoiced: boolean
  revenue: bigint | null
  actual: bigint | null
  estimate: bigint | null
  profit: bigint | null
  due: bigint | null
  status?: ReturnType<typeof progress>
  details?: JobReturn
}
export function serviceRows(d: AppData, env: NetworkId, period: Period, day: string) {
  const results: ServiceRow[] = []
  const inside = (date: string) => date >= period.from && date <= period.to
  const linked = new Set<string>()
  for (const o of d.workOrders) {
    if (o.environment !== env || (o.costing && o.costing.orgId !== d.ledger.orgId)) continue
    if (o.saleId) linked.add(o.saleId)
    const items = o.items.filter((i) => i.serviceId !== undefined)
    if (o.status === 'canceled' || !items.length) continue
    const p = servicePerformance(d, o)
    const sale = d.sales.find((s) => s.id === o.saleId && s.environment === env)
    if (!inside(p.revenueDate ?? sale?.date ?? o.date) || sale?.canceledAt) continue
    const categories = new Set(items.map((i) => i.serviceCategory ?? ''))
    results.push({
      id: o.id,
      name: o.customerName,
      client: o.customerId,
      currency: o.currency,
      serviceIds: items.map((i) => i.serviceId),
      category: categories.size > 1 ? '__mixed' : (items[0].serviceCategory ?? ''),
      invoiced: !!o.saleId,
      revenue: p.recognized,
      actual: p.actual,
      estimate: p.estimated,
      profit: p.profit,
      due: p.due,
      status: progress(o, day, d.settings.accountingTimeZone),
      details: p,
    })
  }
  // Standalone sales have no order cost allocation. Include their posted revenue once but do not invent a margin.
  for (const s of d.sales) {
    if (
      s.environment !== env ||
      s.canceledAt ||
      s.workOrderId ||
      linked.has(s.id) ||
      !s.currency ||
      !inside(s.date) ||
      !s.items.some((i) => i.serviceId)
    )
      continue
    const proof = saleProof(d, s)
    const a =
      s.accountId &&
      one(
        d.accounts.filter(
          (a) =>
            a.id === s.accountId &&
            a.environment === env &&
            a.currency === s.currency &&
            a.sourceId === s.id &&
            a.kind === 'receivable',
        ),
      )
    results.push({
      id: s.id,
      name: s.customerName,
      client: s.customerId || s.id,
      currency: s.currency,
      category: '',
      serviceIds: s.items.flatMap((i) => (i.serviceId ? [i.serviceId] : [])),
      invoiced: true,
      revenue: proof?.services ?? null,
      actual: null,
      estimate: null,
      profit: null,
      due: !proof ? null : a ? (payments(d, a)?.open ?? null) : s.accountId ? null : 0n,
    })
  }
  return results
}
export function summarize(rows: ServiceRow[]) {
  const invoices = rows.filter((r) => r.invoiced)
  const complete = !!invoices.length && invoices.every((r) => r.profit !== null)
  const sum = (items: ServiceRow[], key: 'revenue' | 'actual' | 'estimate' | 'profit' | 'due') =>
    items.reduce((n, r) => n + (r[key] ?? 0n), 0n)
  const revenue = invoices.some((r) => r.revenue === null) ? null : sum(invoices, 'revenue')
  const profit = complete ? sum(invoices, 'profit') : null
  const actual = rows.some((r) => r.actual !== null) ? sum(rows, 'actual') : null
  const estimate = rows.some((r) => r.estimate !== null) ? sum(rows, 'estimate') : null
  return {
    revenue,
    profit,
    actual,
    estimate,
    margin: marginBps(profit, revenue),
    due: invoices.some((r) => r.due === null) ? null : sum(invoices, 'due'),
    missing: invoices.filter((r) => r.profit === null).length,
  }
}
