import { fromNumber, isCurrency, merchandiseBreakdown, toDisplayNumber } from './accounting/money'
import { journalNet } from './accounting/obligations'
import { validateEntry } from './accounting/engine'
import { weightedAverageFromValue } from './costing'
import { costCurrency } from './inventory-currency'
import { purchaseMoneyLine } from './purchase-packaging'
import { tracePurchase } from './purchase-trace'
import { saleBreakdown, saleCostBreakdown } from './sale-pricing'
import { saleProof } from './sale-trace'
import { costEntry, saleIssue } from './service-stock'
import { allocateFreight, exact, invoiceFreight, merchandiseOnly, quantityUnits, releaseShare } from './trade-freight'
import type { AppData, CurrencyCode, Product, PurchaseRef, Sale, StockMove } from './types'

const only = <T>(items: T[]) => items.length === 1 ? items[0] : undefined
const natural = (n?: string) => typeof n === 'string' && /^\d+$/.test(n) ? BigInt(n) : null
const units = (n: bigint) => toDisplayNumber(n, 'USDC') // Same six-place scale as quantityUnits.
const validQty = (n: number) => Number.isFinite(n) && n >= 0
const sameScope = (p: Product, doc: { environment?: Product['environment'] }) =>
  !!p.environment && p.environment !== 'unassigned' && doc.environment === p.environment

export function listMargin(d: AppData, p: Product) {
  if (costCurrency(d, p) !== d.settings.currency || !validQty(p.cost) || !validQty(p.price) || p.price === 0) return null
  const margin = 100 * (p.price - p.cost) / p.price
  return Number.isFinite(margin) ? margin : null
}

// Apply adjustments as absolute counts, in the store's posting order. A filter must
// never create its own opening balance. Never manufacture a missing opening movement.
export function reconcileMoves(moves: StockMove[], stock: number) {
  let incoming = 0n, outgoing = 0n, balance = 0n, adjustments = 0
  let valid = !!moves.length, known = false
  const ids = new Set<string>()
  const timeline = moves.slice().reverse().map(move => {
    const q = quantityUnits(move.qty)
    if (!move.id || ids.has(move.id) || q === null || q < 0n) valid = false
    ids.add(move.id)
    if (q !== null && q >= 0n) {
      if (move.kind === 'adjust') {
        balance = q
        known = true
        adjustments++
      } else if (move.kind === 'in') {
        incoming += q
        balance += q
        if (move.openingOrigin === 'opening') known = true
      } else if (move.kind === 'out') {
        outgoing += q
        balance -= q
      } else valid = false
      if (balance < 0n) valid = false
    }
    return { move, value: units(balance), known }
  })
  const reconciled = valid && quantityUnits(stock) === balance
  return {
    incoming: units(incoming), outgoing: units(outgoing), adjustments, reconciled,
    rows: timeline.map(({ move, value, known: established }) => ({
      move, balance: reconciled && (!adjustments || established) ? value : null,
    })),
  }
}

type Lot = { currency: CurrencyCode; goods: bigint; capitalized: bigint | null; total: bigint; unit: number }

// Use the frozen distribution and only the share actually posted by this receipt.
// A previous purchase without freight metadata can evidence goods but not a freight amount.
function postedLot(purchase: PurchaseRef, move: StockMove, prior: bigint, org: string): Lot | null {
  const { currency: c, inbound: freight, items } = purchase
  const q = quantityUnits(move.qty)
  if (!isCurrency(c) || !q || q < 0n || prior < 0n || !purchase.stockPosted) return null
  const amounts = merchandiseBreakdown(items.map(purchaseMoneyLine), c)
  if (!amounts) return null
  let goods: bigint
  let capitalized: bigint | null = null
  if (freight) {
    const cost = natural(freight.cost)
    if (cost === null || freight.org !== org || !freight.terms || freight.terms.currency !== c ||
        freight.terms.deferred || freight.terms.treatment === 'pending' || !freight.shares ||
        (cost && !['expense','inventory'].includes(freight.terms.treatment ?? ''))) return null
    const shares = allocateFreight(items, cost ? freight.terms : { ...freight.terms, allocation: 'value' }, cost)
    if (!shares || shares.length !== freight.shares.length || shares.some((s, i) => {
      const line = freight.shares?.[i]
      return !line || s.qty !== line.qty || s.productId !== line.productId || s.goods !== line.goods || s.freight !== line.freight
    }) || shares.reduce((sum, line) => sum + BigInt(line.goods), invoiceFreight(freight)) !== fromNumber(purchase.total, c)) return null
    const released = releaseShare(shares, move.productId, prior, q)
    if (!released || natural(move.freightMinor) !== released.freight) return null
    capitalized = freight.terms.treatment === 'inventory' ? released.freight : 0n
    if (natural(move.costAddedMinor) !== capitalized) return null
    goods = released.goods
  } else {
    if (move.costAddedMinor !== undefined || move.freightMinor !== undefined || amounts.total !== purchase.total) return null
    const matching = items.filter(i => i.productId === move.productId)
    const item = only(matching)
    if (!item || prior + q > (quantityUnits(item.qty) ?? -1n)) return null
    const part = merchandiseBreakdown([{ quantity: move.qty, unitValue: item.cost }], c, true)
    if (!part) return null
    goods = move.qty === item.qty ? amounts.subtotals[items.indexOf(item)] : part.subtotals[0]
  }
  const total = goods + (capitalized ?? 0n)
  const value = exact(total, c)
  if (value === null) return null
  return { currency: c, goods, capitalized, total, unit: value / move.qty }
}

// Historical amounts are line shares from the sale snapshot. Today's product record
// is never an input. Show a realized result only with a matching active journal.
export function productSaleLines(d: AppData, sale: Sale, productId: string) {
  const c = sale.currency
  const valid = isCurrency(c) && (!sale.delivery || (natural(sale.delivery.charge) !== null && sale.delivery.org === d.ledger.orgId))
  const net = valid && saleBreakdown(sale.items, c)
  const costs = valid && !sale.cogsStatus && !sale.items.some(i => i.costPending) && saleCostBreakdown(sale.items, c)
  const proof = valid && !sale.canceledAt && saleProof(d, sale)
  const total = valid ? fromNumber(sale.cogs, c) : null
  const journal = proof && proof.journal
  const entry = proof && total !== null && costEntry(d, sale, proof, total)
  const verified = proof && journal && entry && total !== null && proof.event.payload.saleId === sale.id &&
    proof.event.source.module === 'sales' && journal.idempotencyKey === proof.event.idempotencyKey &&
    [journal, entry].every(j => !validateEntry(d.ledger, j).length &&
      d.ledger.journal.filter(v => v.id === j.id).length === 1 &&
      d.ledger.events.filter(v => v.id === j.eventId).length === 1) &&
    journalNet(d.ledger, entry, 'cogs') === total && journalNet(d.ledger, entry, 'inventory') === -total
  return sale.items.flatMap((item, index) => {
    if (item.productId !== productId || item.serviceId !== undefined) return []
    const revenue = net && net.total === merchandiseOnly(sale) ? net.subtotals[index] : null
    // Zero in an older sale can mean its acquisition cost was never entered.
    const reviewed = verified && !!(sale.cogsZeroReview || sale.cogsRecoveryId)
    const cogs = costs && costs.total === sale.cogs && (item.cost > 0 || reviewed) ? costs.subtotals[index] : null
    const bundled = item.use?.mode === 'included'
    const gross = verified && !bundled && revenue !== null && cogs !== null ? revenue - cogs : null
    return [{ item, revenue, cogs, gross, bundled, index }]
  })
}

function uniqueDocs<T extends { id: string }>(rows: T[]) {
  const index = new Map<string,T>()
  const clashes = new Set<string>()
  for (const row of rows) {
    if (!row.id || clashes.has(row.id)) continue
    if (index.has(row.id)) {
      index.delete(row.id)
      clashes.add(row.id)
    } else index.set(row.id, row)
  }
  return index
}

export function productDetails(d: AppData, p: Product) {
  const org = d.ledger.orgId
  const scope = (doc: { environment?: Product['environment'] }) => sameScope(p, doc)
  const owned = (doc: { orgId: string; environment?: Product['environment'] }) => !!org && doc.orgId === org && scope(doc)
  const moves = d.moves.filter(m => m.productId === p.id && scope(m))
  const validMoves = uniqueDocs(moves)
  const summary = reconcileMoves(moves, p.stock)
  const currency = costCurrency(d,p)
  const value = currency && isCurrency(currency)
    ? merchandiseBreakdown([{ quantity:p.stock, unitValue:p.cost }], currency, true)?.subtotals[0] ?? null : null
  const supplier = p.primarySupplierId && only(d.contacts.filter(c => scope(c) && c.kind === 'supplier' && c.id === p.primarySupplierId))
  const hasProduct = (line: { productId?: string }) => line.productId === p.id
  const buys = [...uniqueDocs(d.purchases.filter(scope)).values()].filter(b => b.items?.some(hasProduct))
  const sales = [...uniqueDocs(d.sales.filter(scope)).values()].filter(s => s.items?.some(hasProduct))
  const orders = [...uniqueDocs(d.workOrders.filter(scope)).values()].filter(o =>
    o.items?.some(hasProduct) || o.costing?.rows?.some(hasProduct))
  const buyIds = new Set(buys.map(b => b.id))
  const saleIds = new Set(sales.map(s => s.id))
  const orderIds = new Set(orders.map(o => o.id))
  const shipments = [...uniqueDocs(d.shipments.filter(owned)).values()].filter(s =>
    s.items?.some(hasProduct) && s.orderRef?.id &&
    (s.orderRef.kind === 'purchase' ? buyIds : saleIds).has(s.orderRef.id))
  const receipts = [...uniqueDocs(d.receipts.filter(owned)).values()].filter(r =>
    r.purchaseId && buyIds.has(r.purchaseId) && r.lines?.some(hasProduct) &&
    shipments.some(s => s.id === r.shipmentId && s.orderRef?.kind === 'purchase' && s.orderRef.id === r.purchaseId))
  const purchases = buys.map(doc => {
    const trace = tracePurchase(d, doc)
    return { doc, items: doc.items.filter(hasProduct), trace }
  })
  const transactions = sales.map(doc => {
    const order = only(orders.filter(o =>
      (doc.workOrderId ? doc.workOrderId === o.id && (!o.saleId || o.saleId === doc.id) : o.saleId === doc.id)))
    const lines = productSaleLines(d, doc, p.id)
    const issues = moves.filter(m => saleIssue(m,doc.id))
    const issue = only(issues)
    const quantity = lines.reduce((n,l) => n + (quantityUnits(l.item.qty) ?? -1n), 0n)
    const move = issue && issue.date === doc.date && !issue.serviceCostId &&
      (!issue.workOrderId || issue.workOrderId === order?.id) && quantity === quantityUnits(issue.qty) ? issue : undefined
    return { doc, lines, order, move }
  })

  const prior = new Map<string,bigint>()
  let average: number | null = null
  const ascending = summary.rows.map(({move, balance}) => {
    const identified = validMoves.has(move.id)
    const buy = identified && move.kind === 'in' ? only(purchases.filter(b => b.trace?.moves.includes(move))) : undefined
    const receipt = buy ? only(receipts.filter(r => r.purchaseId === buy.doc.id && r.stockMode === 'posted' &&
      (move.receiptId ? move.receiptId === r.id : !move.purchaseId && move.note === r.id + ' · ' + r.shipmentId) &&
      r.lines.some(l => hasProduct(l) && l.acceptedQty === move.qty))) : undefined
    const purchase = move.receiptId && !receipt ? undefined : buy?.doc
    const sale = identified && !move.purchaseId && !move.receiptId ? only(transactions.filter(v => v.move === move)) : undefined
    const order = sale?.order ?? (identified && move.workOrderId ? only(orders.filter(o => o.id === move.workOrderId &&
      o.costing?.rows?.some(r => r.moveId === move.id && hasProduct(r)))) : undefined)
    let lot: Lot | null = null
    if (purchase) {
      const cursor = prior.get(purchase.id) ?? 0n
      lot = postedLot(purchase, move, cursor, org)
      prior.set(purchase.id, lot ? cursor + (quantityUnits(move.qty) ?? 0n) : -1n)
    }
    if (balance === null || move.kind === 'adjust') average = null
    else if (move.kind === 'in') {
      const previous = balance - move.qty
      if (move.openingOrigin === 'opening' && move.openingCurrency === currency &&
          previous === 0 && move.openingUnitCost && validQty(Number(move.openingUnitCost))) {
        average = Number(move.openingUnitCost)
      } else if (lot && lot.currency === currency && (previous === 0 || average !== null)) {
        average = weightedAverageFromValue(previous, average ?? 0, move.qty, toDisplayNumber(lot.total, lot.currency))
      } else average = null
    }
    return { move, balance, purchase, receipt, sale: sale?.doc, order, lot, average }
  })
  if (average !== null && Math.abs(average-p.cost) > 1e-9) {
    for (const row of ascending) row.average = null
  }
  const linked = new Set(purchases.flatMap(b => b.trace?.events ?? []))
  const events = [...uniqueDocs(d.ledger.events.filter(owned)).values()].filter(e => {
    const v = e.payload
    return linked.has(e) || v.productId === p.id ||
      (typeof v.stockMoveId === 'string' && validMoves.has(v.stockMoveId)) ||
      (typeof v.workOrderId === 'string' && orderIds.has(v.workOrderId)) ||
      (typeof v.saleId === 'string' && saleIds.has(v.saleId)) ||
      (e.source.module === 'sales' && saleIds.has(e.source.recordId)) ||
      (typeof v.receiptId === 'string' && receipts.some(r => r.id === v.receiptId))
  })
  const journal = [...uniqueDocs(d.ledger.journal.filter(owned)).values()].filter(j =>
    events.some(e => e.id === j.eventId && e.journalEntryId === j.id && e.currency === j.currency))
  return { summary, rows: ascending.reverse(), purchases, transactions, shipments, receipts, orders, events, journal,
    supplier: supplier || undefined, currency, value, margin: listMargin(d,p) }
}

export type ProductReport = ReturnType<typeof productDetails>
