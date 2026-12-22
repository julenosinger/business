import {pendingWarranty,commercialTotals} from './order-builder'
import { effectiveFee, type ServiceFee } from './service-fees'
import { activeJournal, journalNet } from './accounting/obligations'
import { fromNumber, minorFromString, parseMinor } from './accounting/money'
import { businessDate } from './business-date'
import { tracePurchase } from './purchase-trace'
import { quotation, originalNet } from './quotation'
import { validAllocations } from './service-realization'
import { billing } from './service-billing'
import { activeCosts, type ServiceCost } from './service-costs'
import { saleBreakdown } from './sale-pricing'
import { saleProof } from './sale-trace'
import { estimatedStock, soldInventory, inventoryOverlap } from './service-stock'
import { expenseStatus, payments } from './service-payments'
export { expenseStatus, payments } from './service-payments'
import type { AppData, CurrencyCode, WorkOrder } from './types'
import type { NetworkId } from './network'
import type { Period } from './selectors'

export function marginBps(profit: bigint | null, revenue: bigint | null) {
  if (profit === null || revenue === null || revenue <= 0n) return null
  const abs = profit < 0n ? -profit : profit
  return ((abs * 10000n + revenue / 2n) / revenue) * (profit < 0n ? -1n : 1n)
}
const one = <T>(rows: T[]) => (rows.length === 1 ? rows[0] : undefined)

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
  const scoped =
    (!o.costing || o.costing.orgId === d.ledger.orgId) &&
    (!o.inventoryEstimate || o.inventoryEstimate.orgId === d.ledger.orgId)
  const valid = scoped && o.status !== 'canceled' && !['review', 'reversed'].includes(b.state)
  const warranty = !!o.noCharge && valid && !sale && o.total===0
  const recognized = valid && proof ? proof.services : warranty && o.status==='completed'?0n:null
  const quoteValues = quotation(o.items, o.currency, o.total)
  const lines = quoteValues && saleBreakdown(o.items, o.currency)
  const approved = lines ? o.items.reduce((n, i, k) => n + (i.serviceId ? lines.subtotals[k] : 0n), 0n) : null
  const product = proof && valid ? proof.total - proof.services : null
  const hasProducts = o.items.some((i) => i.productId)
  const hasServices = o.items.some((i) => i.serviceId)
  const stockEstimate = scoped && hasProducts ? estimatedStock(d, o) : undefined
  const sold = hasProducts && valid && sale && proof ? soldInventory(d, o, sale, proof) : undefined
  const productCost = warranty?0n:hasProducts ? (sold?.total ?? null) : proof && valid ? 0n : null
  const costs = scoped ? activeCosts(o) : []
  const overlap = inventoryOverlap(d, o, costs, sold?.lines ?? [])
  const allocated = costs.filter((r) => !overlap.excluded.has(r.id))
  const estimates = scoped
    ? (o.costing?.rows.filter((r) => !r.actual && (r.state === 'approved' || r.state === 'draft')) ?? [])
    : []
  const sum = (rows: ServiceCost[]) =>
    rows.length &&
    rows.every((r) => r.currency === o.currency && r.orderId === o.id && minorFromString(r.amountMinor) !== null)
      ? rows.reduce((n, r) => n + BigInt(r.amountMinor), 0n)
      : null
  const estimated = sum(estimates)
  // The price of a package does not document a separate labor margin.
  const bundled = o.items.some(i=>i.use?.mode==='included'||i.use?.mode==='free')
  const planned = estimated !== null && approved !== null && !bundled ? approved - estimated : null
  const actual = overlap.pending.size ? null : sum(allocated)
  const intact =
    scoped &&
    validAllocations(o) &&
    new Set(costs.map((v) => v.id)).size === costs.length &&
    costs.every((r) => proven(d, o, r))
  const reviewed =
    !!o.costing?.reviewed &&
    intact &&
    !o.costing.rows.some((r) => r.actual && r.state === 'draft') &&
    o.status === 'completed'
  const profit = reviewed && !bundled && recognized !== null && actual !== null ? recognized - actual : null
  const margin = marginBps(profit, recognized)
  const projected = marginBps(planned, approved)
  const purchases = dedicatedPurchases(d, o, costs)
  const mixed = costs.some((r) => r.currency !== o.currency)
  // No exchange assumption. The order's sales and dedicated inventory purchases stay in their own unit.
  const groups = Array.from(new Set([o.currency, ...costs.map((r) => r.currency)])).map((currency) => {
    const rows = costs.filter((r) => r.currency === currency)
    const bills = rows.filter((r) => r.accountId).map((r) => expenseStatus(d, o, r))
    if (currency === o.currency) bills.push(...purchases.bills)
    const total = (key: 'admin' | 'open' | 'external') =>
      intact && bills.every((p) => p !== null) ? bills.reduce((sum, p) => sum + p[key], 0n) : null
    return {
      currency,
      actual:
        !intact || overlap.pending.size || (currency === o.currency && hasProducts && productCost === null)
          ? null
          : rows.reduce(
              (sum, r) => (overlap.excluded.has(r.id) ? sum : sum + BigInt(r.amountMinor)),
              currency === o.currency ? (productCost ?? 0n) : 0n,
            ),
      paid: total('admin'),
      pending: total('open'),
      external: total('external'),
    }
  })
  // The service-only measures stay available. Combine the sale's proven inventory
  // leg with independent allocations once, never including a planned amount in posted costs.
  const revenue = proof && valid ? proof.total : warranty&&o.status==='completed'?0n:null
  const net = quoteValues?.net ?? null
  const stockPlan = stockEstimate?.total ?? null
  const estimate = !hasProducts
    ? estimated
    : !valid || stockPlan === null || (estimates.length && estimated === null)
      ? null
      : stockPlan + (estimated ?? 0n)
  const expected = estimate !== null && net !== null ? net - estimate : null
  const totalCost = !hasProducts || warranty
    ? (warranty&&(!valid||!intact||mixed)?null:actual)
    : !intact ||
        !valid ||
        mixed ||
        overlap.pending.size ||
        productCost === null ||
        (allocated.length && actual === null)
      ? null
      : productCost + (actual ?? 0n)
  const pendingDraft = o.costing?.rows.some((r) => r.actual && r.state === 'draft')
  const complete = hasProducts
    ? totalCost !== null &&
      o.status === 'completed' &&
      !pendingDraft && (!warranty||!o.items.some(i=>i.productId&&pendingWarranty(o,i)!==0)) &&
      (reviewed || (!hasServices && !costs.length && !estimates.length))
    : profit !== null
  const result = revenue !== null && totalCost !== null ? revenue - totalCost : null
  const orderProfit = complete ? result : null
  const consolidated = {
    revenue,
    estimate,
    expected,
    expectedMargin: marginBps(expected, net),
    actual: totalCost,
    result,
    profit: orderProfit,
    margin: marginBps(orderProfit, revenue),
    variance: estimate !== null && totalCost !== null ? totalCost - estimate : null,
    complete,
    preliminary: hasProducts && hasServices && !estimates.length,
  }
  const paid = mixed ? null : groups[0].paid
  const pending = mixed ? null : groups[0].pending
  const externalCosts = mixed ? null : groups[0].external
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
  const currencies = groups.map((v) => {
    const received = v.currency === o.currency ? cashIn : 0n
    return { ...v, received, flow: v.paid === null || received === null ? null : received - v.paid }
  })
  return {
    currencies, warranty, bundled,
    purposes: quoteValues&&o.items.some(i=>i.use)&&!o.items.some(i=>i.productId&&!i.use)?commercialTotals(o.items,o.currency):null,
    fees: intact
      ? costs
          .filter((r) => r.category === 'fee')
          .map((r) => ({ kind: effectiveFee(o, r), currency: r.currency, amount: BigInt(r.amountMinor) }))
      : null,
    mixed,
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
    orderProfit,
    consolidated,
    stockEstimate,
    sold,
    hasProducts,
    hasServices,
    overlap,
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
    quote: originalNet(o),
    quoteValues,
    draft: o.status === 'draft',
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
    if (
      o.environment !== env ||
      (o.costing && o.costing.orgId !== d.ledger.orgId) ||
      (o.inventoryEstimate && o.inventoryEstimate.orgId !== d.ledger.orgId)
    )
      continue
    if (o.saleId) linked.add(o.saleId)
    const items = o.items.filter((i) => i.serviceId !== undefined)
    if (o.status === 'canceled' || !o.items.length) continue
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
      category: !items.length ? '__products' : categories.size > 1 ? '__mixed' : (items[0].serviceCategory ?? ''),
      invoiced: !!o.saleId,
      revenue: p.consolidated.revenue,
      actual: p.consolidated.actual,
      estimate: p.consolidated.estimate,
      profit: p.consolidated.profit,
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
// Group the same posted rows as the profitability calculation, never settlement legs.
export function feeBreakdown(rows: ServiceRow[]) {
  const sums = new Map<string, { kind?: ServiceFee; currency: CurrencyCode; amount: bigint }>()
  for (const row of rows) {
    if (row.details?.fees === null) return null
    for (const fee of row.details?.fees ?? []) {
      const key = fee.currency + '-' + (fee.kind ?? 'pending')
      sums.set(key, { ...fee, amount: (sums.get(key)?.amount ?? 0n) + fee.amount })
    }
  }
  return [...sums.values()]
}

export function summarize(rows: ServiceRow[]) {
  const invoices = rows.filter((r) => r.invoiced)
  const complete = !!invoices.length && invoices.every((r) => r.profit !== null)
  const sum = (items: ServiceRow[], key: 'revenue' | 'actual' | 'estimate' | 'profit' | 'due') =>
    items.reduce((n, r) => n + (r[key] ?? 0n), 0n)
  const revenue = invoices.some((r) => r.revenue === null) ? null : sum(invoices, 'revenue')
  const profit = complete ? sum(invoices, 'profit') : null
  const missingStock = invoices.some((r) => r.details?.hasProducts && r.actual === null)
  const actual =
    !missingStock && !rows.some((r) => r.details?.mixed) && rows.some((r) => r.actual !== null)
      ? sum(rows, 'actual')
      : null
  const estimate =
    !rows.some((r) => r.details?.hasProducts && r.estimate === null) && rows.some((r) => r.estimate !== null)
      ? sum(rows, 'estimate')
      : null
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
