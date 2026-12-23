import { fromNumber, merchandiseBreakdown, parseMinor, toDisplayNumber } from './accounting/money'
import { activeJournal, journalNet } from './accounting/obligations'
import { purchaseMoneyLine } from './purchase-packaging'
import { isValidIso } from './dates'
import type { AppData, Account, CurrencyCode, Environment, PurchaseRefItem, Sale } from './types'
import { saleTotal } from './sale-pricing'
import { validFiles } from './work-orders'
import { CAT_LOGISTICS } from './types'

export interface FreightInput {
  id: string
  currency: CurrencyCode
  payer: 'merchant' | 'supplier' | 'customer' | 'third'
  provider: 'supplier' | 'carrier' | 'other' | 'own'
  carrierId?: string
  providerName?: string
  reference?: string
  notes?: string
  files?: import('./types').WorkAttachment[]
  amount: string
  included?: boolean
  treatment?: 'inventory' | 'expense' | 'pending'
  allocation?: 'value' | 'quantity' | 'weight' | 'manual'
  bases?: string[]
  payment?: 'paid' | 'partial' | 'later' | 'existing'
  existingId?: string
  paid?: string
  due?: string
  count?: number
  mode?: 'charge' | 'free' | 'included' | 'direct'
  charge?: string
  role?: 'principal' | 'pending' | 'agent'
  address?: string
  expected?: string
  method?: string
  unknown?: boolean
  deferred?: boolean
}

export interface FreightShare {
  productId: string
  qty: string
  goods: string
  freight: string
}
export interface TradeFreight {
  id: string
  org: string
  terms: FreightInput
  provider: string
  cost: string
  charge: string
  paid: string
  shares?: FreightShare[]
  billId?: string
  shipmentId?: string
  review?: { proposal: FreightInput; at: string; by: string }
}
export const amount = (s: string | undefined, c: CurrencyCode) => {
  if (typeof s !== 'string' || !s.trim()) return null
  const n = parseMinor(s.replace(',', '.'), c)
  return n === null || n < 0n || exact(n, c) === null ? null : n
}
export function exact(n: bigint, c: CurrencyCode) {
  if (n < 0n || n > BigInt(Number.MAX_SAFE_INTEGER)) return null
  const x = toDisplayNumber(n, c)
  return fromNumber(x, c) === n ? x : null
}
export const addExact = (base: number, n: bigint, c: CurrencyCode) => {
  const v = fromNumber(base, c)
  return v === null ? null : exact(v + n, c)
}
export const quantityUnits = (qty: number) => (Number.isFinite(qty) ? parseMinor(String(qty), 'USDC') : null)
// Largest remainders in document order. Weights are documented total line weights.
export function allocateFreight(
  lines: Pick<PurchaseRefItem, 'productId' | 'qty' | 'cost' | 'packaging'>[],
  x: FreightInput,
  freight: bigint,
): FreightShare[] | null {
  const prices = merchandiseBreakdown(lines.map(purchaseMoneyLine), x.currency)
  const method = x.allocation ?? 'value'
  if (!prices || !lines.length || freight < 0n || !['value', 'quantity', 'manual', 'weight'].includes(method))
    return null
  const qty = lines.map((i) => quantityUnits(i.qty) ?? 0n)
  if (qty.some((q) => q <= 0n)) return null
  let weights = prices.subtotals
  if (method === 'quantity') weights = qty
  if (method === 'manual' || method === 'weight') {
    if (x.bases?.length !== lines.length) return null
    weights = x.bases.map((s) => amount(s, method === 'manual' ? x.currency : 'USDC') ?? -1n)
  }
  const total = weights.reduce((a, b) => a + b, 0n)
  if (
    weights.some((w) => w < 0n || (method === 'weight' && !w)) ||
    (!total && freight > 0n) ||
    (method === 'manual' && total !== freight)
  )
    return null
  const split = weights.map((w) => (total ? (freight * w) / total : 0n))
  let left = freight - split.reduce((a, b) => a + b, 0n)
  if (left) {
    const priority = weights
      .map((w, i) => ({ i, r: (freight * w) % total }))
      .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))
    for (const { i } of priority) {
      if (!left) break
      split[i]++
      left--
    }
  }
  return lines.map((i, k) => ({
    productId: i.productId,
    qty: String(qty[k]),
    goods: String(prices.subtotals[k]),
    freight: String(split[k]),
  }))
}

// Only the difference of two cumulative entitlements is released for a partial receipt.
// The input cursor is a disposable copy, never persisted on the purchase.
export function releaseShare(lines: FreightShare[], productId: string, prior: bigint, count: bigint) {
  let goods = 0n,
    freight = 0n
  if (prior < 0n || count <= 0n) return null
  for (const l of lines) {
    if (l.productId !== productId) continue
    const qty = BigInt(l.qty)
    if (qty <= 0n) return null
    if (prior >= qty) {
      prior -= qty
      continue
    }
    const take = count + prior > qty ? qty - prior : count
    const delta = (m: string) => (BigInt(m) * (prior + take)) / qty - (BigInt(m) * prior) / qty
    goods += delta(l.goods)
    freight += delta(l.freight)
    count -= take
    prior = 0n
    if (!count) break
  }
  return count ? null : { goods, freight }
}
export const isSupplierBill = (f: TradeFreight) =>
  f.terms.provider === 'supplier' && f.terms.payment !== 'existing'
export const invoiceFreight = (f?: TradeFreight) => (f && isSupplierBill(f) ? BigInt(f.cost) : 0n)
export const capital = (f?: TradeFreight) => (f?.terms.treatment === 'inventory' ? BigInt(f.cost) : 0n)
export const customerCharge = (s: Pick<Sale, 'delivery'>) => BigInt(s.delivery?.charge ?? '0')
export const merchandiseOnly = (s: Sale) =>
  s.delivery && s.currency ? addExact(s.total, -customerCharge(s), s.currency) : s.total
export const freightBill = (d: AppData, id: string) =>
  d.purchases.some((p) => p.inbound?.billId === id) || d.sales.some((s) => s.delivery?.billId === id)
export const provenBill = (d: AppData, a: Account, c: CurrencyCode, env: Environment) => {
  if (
    a.environment !== env ||
    a.kind !== 'payable' ||
    a.source !== 'manual' ||
    a.canceledAt ||
    a.currency !== c ||
    a.category !== CAT_LOGISTICS ||
    d.workOrders.some((o) => o.costing?.rows.some((r) => r.state === 'posted' && r.accountId === a.id))
  )
    return false
  const ev = d.ledger.events.filter(
    (e) =>
      e.orgId === d.ledger.orgId &&
      e.environment === env &&
      e.currency === c &&
      e.type === 'payable.created' &&
      e.payload.accountId === a.id &&
      activeJournal(d.ledger, e),
  )
  const j = ev.length === 1 && activeJournal(d.ledger, ev[0])
  return !!j && journalNet(d.ledger, j, 'expense_freight') === fromNumber(a.amount, c)
}
export function validBill(d: AppData, a: Account, c: CurrencyCode, env: Environment) {
  return (
    !freightBill(d, a.id) &&
    !a.freightSource &&
    provenBill(d, a, c, env) &&
    !d.shipments.some(
      (s) =>
        s.freight?.postedAccountId === a.id &&
        (s.orderRef?.id || s.status === 'cancelled' || s.environment !== env),
    )
  )
}
export function deliveryCost(d: AppData, s: Sale) {
  const f = s.delivery
  if (!f) return 0n
  if (f.terms.unknown || f.org !== d.ledger.orgId || f.terms.currency !== s.currency || !s.environment) return null
  if (f.cost === '0' && !f.billId) return 0n
  const a = d.accounts.find((b) => b.id === f.billId)
  return a &&
    s.currency &&
    provenBill(d, a, s.currency, s.environment) &&
    String(fromNumber(a.amount, s.currency)) === f.cost &&
    (f.terms.payment === 'existing' || a.freightSource === f.id)
    ? BigInt(f.cost)
    : null
}
export function saleDirect(d: AppData, s: Sale) {
  const cost = deliveryCost(d, s)
  if (!s.currency || s.cogsStatus || cost === null || s.canceledAt) return null
  const total = fromNumber(s.total, s.currency),
    cogs = fromNumber(s.cogs, s.currency)
  return total === null || cogs === null ? null : total - cogs - cost
}
export type FreightError =
  | 'amount'
  | 'currency'
  | 'evidence'
  | 'carrier'
  | 'duplicate'
  | 'payment'
  | 'allocation'
  | 'role'
  | 'reference'
  | 'dates'
  | 'treatment'
  | 'conflict'
  | 'account'
export function prepareFreight(
  d: AppData,
  x: FreightInput,
  env: Environment,
  day: string,
  purchase?: { lines: Parameters<typeof allocateFreight>[0]; supplier: string },
): TradeFreight | FreightError {
  if (x.files && (!Array.isArray(x.files) || !validFiles(x.files))) return 'evidence'
  if (!isValidIso(day)) return 'dates'
  const c = d.settings.currency
  if (x.currency !== c) return 'currency'
  const raw = amount(x.amount, c)
  const charge = amount(x.charge ?? '0', c)
  if (raw === null || charge === null) return 'amount'
  if (
    !x.id ||
    typeof x.id !== 'string' ||
    x.id.length > 100 ||
    !x.id.trim() ||
    !['merchant', 'customer', 'supplier', 'third'].includes(x.payer) ||
    !['own', 'supplier', 'carrier', 'other'].includes(x.provider)
  )
    return 'reference'
  for (const s of [x.notes, x.providerName, x.reference, x.method, x.address])
    if (s !== undefined && (typeof s !== 'string' || s.length > 400)) return 'reference'
  if (x.expected && !isValidIso(x.expected)) return 'dates'
  const carrier =
    x.provider === 'carrier'
      ? d.carriers.find((r) => r.id === x.carrierId && r.environment === env && r.active)
      : undefined
  if (x.provider === 'carrier' ? !carrier : !!x.carrierId) return 'carrier'
  const provider = carrier?.name ?? (x.provider === 'supplier' ? purchase?.supplier : x.providerName?.trim()) ?? ''
  if (x.provider === 'other' && !provider) return 'carrier'
  if (x.provider === 'own' && x.payer === 'merchant' && raw && !x.reference?.trim()) return 'reference'
  if (
    x.deferred &&
    (!purchase || x.provider === 'supplier' || x.payer !== 'merchant' || x.included || x.payment || x.existingId)
  )
    return 'conflict'
  const cost = x.payer === 'merchant' && !x.included && !x.deferred ? raw : 0n
  if (purchase) {
    if (x.provider === 'supplier' && cost && !provider) return 'carrier'
    if (charge || x.unknown || x.mode) return 'conflict'
    if (cost && !['expense', 'inventory'].includes(x.treatment ?? '')) return 'treatment'
  } else {
    if (
      x.provider === 'supplier' ||
      x.included ||
      !['free', 'direct', 'charge', 'included'].includes(x.mode ?? '')
    )
      return 'conflict'
    if (x.mode === 'charge' ? !charge : !!charge) return 'amount'
    if (charge && x.role !== 'principal') return 'role'
    if (
      (x.mode === 'direct') !== (x.payer !== 'merchant') ||
      (x.unknown && !(!raw && x.payer === 'merchant')) ||
      x.treatment === 'inventory'
    )
      return 'conflict'
  }
  const ref = x.reference?.trim()
  if (
    ref &&
    d.workOrders.some(
      (o) =>
        o.environment === env &&
        o.costing?.rows.some((r) => r.state === 'posted' && (r.id === ref || r.accountId === ref)),
    )
  )
    return 'duplicate'
  const all = [
    ...d.purchases.filter((p) => p.environment === env).map((p) => p.inbound),
    ...d.sales.filter((s) => s.environment === env).map((s) => s.delivery),
  ]
  if (
    all.some(
      (f) =>
        f &&
        (f.id === x.id ||
          f.id === ref ||
          (!!cost &&
            !!ref &&
            f.cost !== '0' &&
            !!provider &&
            f.provider === provider &&
            f.terms.reference?.trim() === ref)),
    )
  )
    return 'duplicate'
  if (x.existingId && x.payment !== 'existing') return 'conflict'
  if (
    ref &&
    [...d.moves, ...d.accounts, ...d.shipments, ...d.purchases, ...d.sales, ...d.ledger.journal].some(
      (r) => r.id === ref,
    ) &&
    ref !== x.existingId
  )
    return 'duplicate'
  const f: TradeFreight = {
    id: x.id,
    org: d.ledger.orgId,
    terms: {
      ...x,
      ...(x.files ? { files: x.files.map((a) => ({ ...a })) } : {}),
      ...(x.bases ? { bases: x.bases.slice() } : {}),
    },
    provider,
    cost: String(cost),
    charge: String(charge),
    paid: '0',
  }
  if (cost) {
    if (!x.payment || !['paid', 'partial', 'later', 'existing'].includes(x.payment)) return 'payment'
    if (x.payment === 'existing') {
      const a = d.accounts.find((a) => a.id === x.existingId)
      const existing = d.shipments.filter((s) => s.freight?.postedAccountId && s.freight.postedAccountId === a?.id)
      if (
        existing.length > 1 ||
        existing.some(
          (s) =>
            s.direction !== (purchase ? 'inbound' : 'outbound') ||
            s.currency !== c ||
            s.carrierId !== x.carrierId ||
            s.items.length,
        )
      )
        return 'account'
      if (
        !a ||
        !validBill(d, a, c, env) ||
        fromNumber(a.amount, c) !== cost ||
        x.treatment === 'inventory' ||
        (provider && a.contactName && a.contactName !== provider)
      )
        return 'account'
      f.billId = a.id
    } else {
      const paid = x.payment === 'paid' ? cost : x.payment === 'partial' ? amount(x.paid, c) : 0n
      if (paid === null || paid > cost || (x.payment === 'partial' && (!paid || paid === cost))) return 'payment'
      if (paid < cost && (!x.due || !isValidIso(x.due))) return 'dates'
      if (
        x.count !== undefined &&
        (!Number.isSafeInteger(x.count) ||
          x.count < 1 ||
          x.count > 120 ||
          BigInt(x.count) > cost - paid ||
          x.provider === 'supplier')
      )
        return 'payment'
      if (
        x.existingId ||
        d.accounts.some(
          (a) =>
            a.id === 'freight-' + x.id ||
            (a.environment === env &&
              !!ref &&
              a.documentNumber === ref &&
              !!provider &&
              provider === a.contactName),
        )
      )
        return 'duplicate'
      f.paid = String(paid)
    }
  } else if (x.existingId || x.payment === 'paid' || x.payment === 'partial' || x.payment === 'existing')
    return 'conflict'
  if (purchase) {
    const shares = allocateFreight(purchase.lines, cost ? x : { ...x, allocation: 'value' }, cost)
    if (!shares) return 'allocation'
    f.shares = shares
  }
  return f
}

// Release the difference of rounded inventory balances for fractional landed
// costs. The last unit then clears the residual. Never rewrite the stored average.
export function issueLanded(d: AppData, items: import('./types').SaleItem[], c: CurrencyCode) {
  const products = new Set(
    d.moves.filter((m) => m.costAddedMinor && m.costAddedMinor !== '0').map((m) => m.productId),
  )
  if (!products.size) return true
  const cursors = new Map<string, number>()
  const value = (quantity: number, unitValue: number) =>
    merchandiseBreakdown([{ quantity, unitValue }], c, true)?.subtotals[0]
  for (const i of items) {
    if (!i.productId || !products.has(i.productId) || i.costPending || i.costFxId) continue
    const p = d.products.find((p) => p.id === i.productId)
    if (!p) return false
    const before = cursors.get(p.id) ?? p.stock
    const after = i.quantityUnit === 'kg' ? Math.round((before - i.qty) * 1000) / 1000 : before - i.qty
    const a = value(before, p.cost),
      b = value(after, p.cost)
    if (a === undefined || b === undefined || a < b) return false
    const issued = exact(a - b, c)
    if (issued === null) return false
    i.landedBasis = { unit: p.cost, prior: String(a), remaining: String(b) }
    i.cost = issued / i.qty
    if (value(i.qty, i.cost) !== a - b) return false
    cursors.set(p.id, after)
  }
  return true
}

// Restore is read-only. Recalculate from frozen purchase lines, never from
// current product costs. Reject broken allocation, tenant and obligation links.
export function validFreightSnapshot(d: AppData) {
  try {
    const ids = new Set<string>(),
      bills = new Set<string>()
    const docs = [
      ...d.purchases.map((p) => ({ doc: p, f: p.inbound })),
      ...d.sales.map((s) => ({ doc: s, f: s.delivery })),
    ]
    for (const { doc, f } of docs) {
      if (f === undefined) continue
      const x = f.terms,
        c = x.currency
      if (
        !x.id ||
        x.id !== f.id ||
        ids.has(f.id) ||
        !doc.environment ||
        c !== doc.currency ||
        f.org !== d.ledger.orgId ||
        (x.files && !validFiles(x.files)) ||
        (f.review?.proposal.files && !validFiles(f.review.proposal.files))
      )
        return false
      ids.add(f.id)
      const n = amount(x.amount, c)
      const cost = x.payer === 'merchant' && !x.included && !x.deferred ? n : 0n
      const charge = amount(x.charge ?? '0', c)
      if (
        n === null ||
        charge === null ||
        String(charge) !== f.charge ||
        cost === null ||
        String(cost) !== f.cost ||
        !/^\d+$/.test(f.paid) ||
        BigInt(f.paid) > cost ||
        !!cost !== !!f.billId ||
        !d.shipments.some(
          (s) =>
            s.tradeFreightId === f.id &&
            s.id === f.shipmentId &&
            s.environment === doc.environment &&
            s.orderRef?.id === doc.id,
        )
      )
        return false
      if (f.billId) {
        if (
          bills.has(f.billId) ||
          !d.accounts.some(
            (a) =>
              a.id === f.billId &&
              a.kind === 'payable' &&
              a.currency === c &&
              a.environment === doc.environment &&
              (invoiceFreight(f)
                ? a.source === 'purchase' && a.sourceId === doc.id
                : fromNumber(a.amount, c) === cost &&
                  (x.payment === 'existing' ? a.id === x.existingId : a.freightSource === f.id)),
          )
        )
          return false
        bills.add(f.billId)
      }
      if ('supplierName' in doc) {
        const shares = allocateFreight(doc.items, cost ? x : { ...x, allocation: 'value' }, cost)
        if (
          !shares ||
          charge ||
          !f.shares ||
          shares.length !== f.shares.length ||
          shares.some((s, k) => {
            const a = f.shares![k]
            return s.qty !== a.qty || s.productId !== a.productId || s.goods !== a.goods || s.freight !== a.freight
          }) ||
          shares.reduce((sum, r) => sum + BigInt(r.goods), invoiceFreight(f)) !== fromNumber(doc.total, c) ||
          (x.deferred && (!doc.awaitsReceipt || doc.stockPosted)) ||
          (cost && x.treatment !== 'inventory' && x.treatment !== 'expense')
        )
          return false
        const moves = d.moves.filter(
          (m) => m.purchaseId === doc.id && m.environment === doc.environment && m.kind === 'in',
        )
        if (
          moves.some(
            (m) => !/^\d+$/.test(m.freightMinor ?? '') || m.costAddedMinor !== (capital(f) ? m.freightMinor : '0'),
          )
        )
          return false
        const allocated = moves.reduce((sum, m) => sum + BigInt(m.freightMinor!), 0n)
        if (allocated > cost || (!doc.awaitsReceipt && allocated !== cost) || (!doc.stockPosted && allocated))
          return false
      } else if (
        f.shares ||
        x.deferred ||
        (charge && (x.role !== 'principal' || x.mode !== 'charge')) ||
        (x.mode === 'charge' && !charge) ||
        saleTotal(doc.items, c) !== merchandiseOnly(doc)
      )
        return false
    }
    return d.accounts.every((a) => !a.freightSource || (ids.has(a.freightSource) && bills.has(a.id)))
  } catch {
    return false
  }
}
