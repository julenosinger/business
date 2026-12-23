import { adjustWeightStock, weightInGrams } from './quantity'
// Recebimento de mercadorias (fase 1B). É o único ponto da logística que soma estoque, e só depois de uma conferência validada.
//
// Regras:
// - Só remessas de entrada já entregues (chegada física confirmada) podem ser recebidas, e uma única vez por remessa.
// - Mudar o status para "entregue" nunca soma estoque. O estoque só muda ao confirmar o recebimento.
// - Compra ligada que aguardava recebimento (stockPosted = false): soma o estoque aceito agora e marca a compra como lançada.
// - Compra ligada já lançada (stockPosted = true, fluxo padrão da aba Compras): o estoque já foi somado, então nada é somado de novo.
// - Sem compra ligada: o usuário precisa escolher explicitamente entre somar ou registrar que o estoque já foi lançado.
// - Itens danificados não entram no estoque. A decisão sobre eles (devolver, descartar, reestocar) fica para a fase de devoluções.
import type { AppData, Product, GoodsReceipt, PurchaseRef, PurchaseRefItem, ReceiptLine, ReceiptStockMode, Shipment, StockMove } from './types'
import type { NetworkId } from './network'
import { addAcquisition } from './inventory-currency'
import { DEFAULT_ORG, clean, event, fail, nextShipmentId, replace, round2, transitionShipment, receiptCompletesShipment, receiptClosingDifference, uid, type Outcome } from './logistics'

export interface ReceiptLineInput {
  itemId: string
  receivedQty: number
  damagedQty: number
}

export interface ReceiptInput {
  operationId?: string
  previousReceiptId?: string | null
  lines: ReceiptLineInput[]
  notes: string
  /** Obrigatório só quando a remessa não está ligada a uma compra registrada. */
  stockChoice?: 'post' | 'already_counted'
  /** Confirmação explícita para receber quantidade acima da pedida (excedente). */
  allowExcess?: boolean
  closeWithDifference?: boolean
}

export function nextPurchaseId(purchases: readonly { id: string }[]): string {
  const max = purchases.reduce((m, p) => {
    const n = /^PUR-(\d+)$/.exec(p.id)
    return n ? Math.max(m, Number(n[1])) : m
  }, 0)
  return `PUR-${String(max + 1).padStart(4, '0')}`
}

export function nextReceiptId(receipts: readonly GoodsReceipt[]): string {
  const max = receipts.reduce((m, r) => {
    const n = /^GR-(\d+)$/.exec(r.id)
    return n ? Math.max(m, Number(n[1])) : m
  }, 0)
  return `GR-${String(max + 1).padStart(4, '0')}`
}

/**
 * Monta a remessa de ENTRADA automática para uma compra que aguarda recebimento. A remessa nasce
 * em `ready` (aguardando recebimento) e ligada à compra via `orderRef`. O estoque só muda quando o
 * recebimento é confirmado (`receiveGoods`), nunca na criação da remessa.
 */
import {capital,exact,invoiceFreight,quantityUnits,releaseShare} from './trade-freight'
export function awaitingReceiptShipment(
  d: AppData,
  purchase: { id: string; supplierName: string; items: PurchaseRefItem[]; total: number },
  now: string,
  env: NetworkId,
): Shipment {
  const id = nextShipmentId(d.shipments)
  const supplier = clean(purchase.supplierName, 80)
  const company = clean(d.settings.company, 80)
  const actor = clean(d.settings.owner || 'user', 60)
  return {
    id,
    orgId: DEFAULT_ORG,
    direction: 'inbound',
    status: 'ready',
    orderRef: { kind: 'purchase', id: purchase.id, label: supplier },
    origin: { name: supplier, city: '', country: '' },
    destination: { name: company, city: '', country: '' },
    senderName: supplier,
    recipientName: company,
    carrier: '',
    trackingNumber: '',
    method: '',
    packages: [],
    items: purchase.items.map((i) => ({ id: uid(), productId: i.productId, name: clean(i.name, 80), sku: clean(i.sku, 40), qty: i.qty, ...(i.quantityUnit ? { quantityUnit: i.quantityUnit } : {}) })),
    declaredValue: purchase.items.some(i => i.packaging) ? purchase.total : round2(purchase.total),
    currency: d.settings.currency,
    freightCost: 0,
    documents: [],
    events: [event({ kind: 'created', at: now, toStatus: 'ready', description: '', actor })],
    environment: env,
    createdAt: now,
    updatedAt: now,
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

const isQty = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/**
 * Valor de aquisição alocado a `needed` unidades, consumindo as linhas da compra em ordem
 * (alocação determinística e auditável). Devolve também `excess` (quantidade além da compra),
 * que NÃO é valorizada automaticamente pelo último custo — exige tratamento explícito.
 */
export function allocatePurchaseValue(queue: { cost: number; qty: number }[], needed: number, weighted = false): { value: number; excess: number } {
  let value = 0
  let remaining = needed
  while (remaining > 0 && queue.length > 0) {
    const head = queue[0]
    const take = Math.min(head.qty, remaining)
    value += take * head.cost
    head.qty = weighted ? adjustWeightStock(head.qty, -take) : head.qty - take
    remaining = weighted ? adjustWeightStock(remaining, -take) : remaining - take
    if (head.qty <= 0) queue.shift()
  }
  return { value, excess: remaining }
}

/** Consome `needed` unidades da fila (FIFO) sem devolver valor — usado para os recebimentos anteriores. */
function consumeFifo(queue: { cost: number; qty: number }[], needed: number, weighted: boolean): void {
  let remaining = needed
  while (remaining > 0 && queue.length > 0) {
    const head = queue[0]
    const take = Math.min(head.qty, remaining)
    head.qty = weighted ? adjustWeightStock(head.qty, -take) : head.qty - take
    remaining = weighted ? adjustWeightStock(remaining, -take) : remaining - take
    if (head.qty <= 0) queue.shift()
  }
}

/**
 * Fila de custos RESTANTE de uma compra, após consumir os recebimentos anteriores em ordem cronológica.
 * Deriva a alocação do histórico imutável de recebimentos (não reconstrói a fila original a cada recebimento).
 */
export function remainingPurchaseAllocation(purchase: PurchaseRef, receipts: readonly GoodsReceipt[]): Map<string, { cost: number; qty: number }[]> {
  const queue = new Map<string, { cost: number; qty: number }[]>()
  for (const pi of purchase.items) {
    const arr = queue.get(pi.productId) ?? []
    arr.push({ cost: pi.cost, qty: pi.qty })
    queue.set(pi.productId, arr)
  }
  const prior = receipts.filter((r) => r.purchaseId === purchase.id && r.environment === purchase.environment).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
  for (const r of prior) {
    for (const line of r.lines) {
      if (!line.productId || line.acceptedQty <= 0) continue
      consumeFifo(queue.get(line.productId) ?? [], line.acceptedQty,
        purchase.items.some(item => item.productId === line.productId && item.quantityUnit === 'kg'))
    }
  }
  return queue
}

export interface ReceiptResult {
  receiptId: string
  stockMode: ReceiptStockMode
  /** Entradas de estoque feitas (vazio quando o estoque não muda). */
  posted: { productId: string; qty: number }[]
}

/** `now` é o instante (ISO) e `today` a data local (YYYY-MM-DD) usada nas movimentações de estoque. */
export function receiveGoods(d: AppData, shipmentId: string, input: ReceiptInput, now: string, today: string, actor: string, env: NetworkId = 'mainnet'): Outcome<ReceiptResult> {
  const cur = d.shipments.find((s) => s.id === shipmentId)
  if (!cur) return fail('not_found')
  if (receiptClosingDifference(d, cur)) return fail('already_received')
  if (input.operationId && d.receipts.some((r) => r.shipmentId === cur.id && r.operationId === input.operationId)) return fail('already_received')
  if (input.previousReceiptId !== undefined && input.previousReceiptId !== (cur.receiptId ?? null)) return fail('already_received')
  if (cur.direction !== 'inbound') return fail('not_inbound')
  // Remessas de devolução só voltam ao estoque pela inspeção da devolução (itens não inspecionados nunca entram).
  if (cur.returnId) return fail('return_shipment')
  // Remessa ligada a uma compra registrada pode ser recebida direto de `ready` (a compra "aguardar
  // recebimento" já cria a remessa pronta para receber). As demais exigem `delivered`.
  const linkedPurchase = cur.orderRef?.kind === 'purchase' && !!cur.orderRef.id
  if (cur.status !== 'delivered' && !(cur.status === 'ready' && linkedPurchase)) return fail('not_delivered')
  // Remessa sem compra é recebida uma única vez. Com compra, aceita recebimentos parciais (e excedentes,
  // com confirmação) até a quantidade total ser recebida.
  if (cur.receiptId && !linkedPurchase) return fail('already_received')

  // Já aceito nesta remessa (por item), para calcular o que ainda falta em recebimentos parciais.
  const receivedByItem = new Map<string, number>()
  for (const r of d.receipts) {
    if (r.shipmentId !== cur.id || r.orgId !== cur.orgId || r.environment !== cur.environment) continue
    for (const l of r.lines) {
      receivedByItem.set(l.itemId, (receivedByItem.get(l.itemId) ?? 0) + l.acceptedQty)
    }
  }

  // Cada item da remessa precisa ser conferido exatamente uma vez.
  if (input.lines.length !== cur.items.length || new Set(input.lines.map((l) => l.itemId)).size !== cur.items.length) return fail('invalid_receipt')
  const lines: ReceiptLine[] = []
  for (const item of cur.items) {
    const l = input.lines.find((x) => x.itemId === item.id)
    if (!l || !isQty(l.receivedQty) || !isQty(l.damagedQty) || l.damagedQty > l.receivedQty) return fail('invalid_receipt')
    const weighted = item.quantityUnit === 'kg'
    if (weighted && (weightInGrams(l.receivedQty) === null || weightInGrams(l.damagedQty) === null)) return fail('invalid_receipt')
    const round = weighted ? round3 : round2
    const received = round(l.receivedQty)
    const damaged = round(l.damagedQty)
    const remainingExpected = round(Math.max(0, item.qty - (receivedByItem.get(item.id) ?? 0)))
    lines.push({
      itemId: item.id,
      productId: item.productId,
      name: item.name,
      sku: item.sku,
      expectedQty: remainingExpected,
      receivedQty: received,
      damagedQty: damaged,
      acceptedQty: round(received - damaged),
      discrepancy: damaged > 0 ? 'damaged' : received < remainingExpected ? 'short' : received > remainingExpected ? 'over' : 'none',
    })
  }
  const closeWithDifference = input.closeWithDifference === true
  const notes = clean(input.notes, 300)
  if ((closeWithDifference || lines.some((l) => l.discrepancy !== 'none')) && notes.length < 3) return fail('receipt_note_required')

  const purchase = cur.orderRef?.kind === 'purchase' && cur.orderRef.id ? d.purchases.find((p) => p.id === cur.orderRef?.id) : undefined
  if (cur.orderRef?.kind === 'purchase' && cur.orderRef.id && !purchase) return fail('unknown_purchase')
  // Totais da compra (nível da compra) e da remessa (nível da remessa): a remessa pode ser um subconjunto
  // da compra (remessa parcial) e só aceita até a própria quantidade, com excedente explícito.
  if(purchase?.inbound?.terms.deferred)return fail('freight_review')
  const priorForPurchase = purchase ? d.receipts.filter((r) => r.purchaseId === purchase.id) : []
  const purchaseReceived = purchase?.receivedQty ?? priorForPurchase.reduce((sum, r) => sum + r.lines.reduce((n, l) => n + l.acceptedQty, 0), 0)
  const previouslyCounted = purchase?.stockPosted && (purchase.awaitsReceipt === false ||
    (purchase.awaitsReceipt === undefined && !priorForPurchase.some((r) => r.stockMode === 'posted')))
  if (closeWithDifference && (!purchase || purchase.awaitsReceipt !== true ||
      !lines.some(line => line.acceptedQty < line.expectedQty &&
        cur.items.some(item => item.id === line.itemId && item.quantityUnit === 'kg')))) return fail('invalid_receipt')
  const hasWeight = cur.items.some(i => i.quantityUnit === 'kg')
  const roundTotal = hasWeight || purchase?.items.some(i => i.quantityUnit === 'kg') ? round3 : round2
  const acceptedTotal = roundTotal(lines.reduce((s, l) => s + (l.acceptedQty ?? 0), 0))

  const allocQueue = purchase ? remainingPurchaseAllocation(purchase, d.receipts) : new Map<string, { cost: number; qty: number }[]>()
  const requestedByProduct = new Map<string, number>()
  for (const l of lines) {
    if (l.productId) requestedByProduct.set(l.productId, (requestedByProduct.get(l.productId) ?? 0) + l.acceptedQty)
  }
  const exceedsOrder = purchase && [...requestedByProduct].some(([id, qty]) =>
    roundTotal(qty) > roundTotal((allocQueue.get(id) ?? []).reduce((sum, line) => sum + line.qty, 0)))

  // Remessa integralmente recebida (sem excedente) não aceita nova baixa.
  const fullyReceived = lines.every(line => line.expectedQty === 0)
  if (purchase && acceptedTotal === 0 && fullyReceived) return fail('already_received')
  // Excedente (receber acima do pedido da compra) exige confirmação explícita.
  if (purchase && (exceedsOrder || lines.some((l) => l.acceptedQty > l.expectedQty)) && input.allowExcess !== true) return fail('excess_not_confirmed')

  // Define se o estoque entra agora (permite recebimentos parciais e excedentes sucessivos).
  let stockMode: ReceiptStockMode
  if (purchase) {
    stockMode = !previouslyCounted || lines.some((l) => l.acceptedQty > l.expectedQty) ? 'posted' : 'already_counted'
  } else {
    if (input.stockChoice !== 'post' && input.stockChoice !== 'already_counted') return fail('stock_mode_required')
    stockMode = input.stockChoice === 'post' ? 'posted' : 'already_counted'
  }

  const receiptId = nextReceiptId(d.receipts)
  const posted: { productId: string; qty: number }[] = []
  let products = d.products
  const moves: StockMove[] = []
  let hasExcess = false
  let acquisitionValue = 0
  const freight=purchase?.inbound
  let portion=0n,goods=0n
  const prior=new Map<string,bigint>()
  if(freight&&stockMode==='posted'){
    if(previouslyCounted||exceedsOrder||closeWithDifference||!freight.shares||freight.org!==d.ledger.orgId||purchase?.currency!==freight.terms.currency)return fail('freight_review')
    for(const r of priorForPurchase){
      if(r.stockMode!=='posted')continue
      for(const l of r.lines)if(l.productId){
        const q=quantityUnits(l.acceptedQty)
        if(q===null)return fail('invalid_receipt')
        prior.set(l.productId,(prior.get(l.productId)??0n)+q)
      }
    }
  }
  if (stockMode === 'posted') {
    for (const l of lines) {
      if (!l.productId || l.acceptedQty <= 0) continue
      const weighted = cur.items.some(i => i.id === l.itemId && i.quantityUnit === 'kg')
      const additional = Math.max(0, l.acceptedQty - l.expectedQty)
      const addedQty = previouslyCounted ? (weighted ? round3(additional) : additional) : l.acceptedQty
      if (addedQty <= 0) continue
      const environment = cur.environment ?? env
      const product = products.find(p => p.id === l.productId && (!p.environment || p.environment === environment))
      if (!product) return fail('unknown_product')
      // Produto na compra: aloca por linha; excedente é valorizado pelo custo atual. Fora da compra: custo atual.
      let basis: Pick<Product, 'cost' | 'costCurrency'> = { cost: product.cost, costCurrency: product.costCurrency }
      let assigned:Pick<StockMove,'freightMinor'|'costAddedMinor'>={}
      if(freight){
        const before=prior.get(l.productId)??0n
        const count=quantityUnits(addedQty)
        const share=count&&releaseShare(freight.shares!,l.productId,before,count)
        if(!share||!count)return fail('invalid_receipt')
        prior.set(l.productId,before+count)
        const added=capital(freight)?share.freight:0n
        const c=freight.terms.currency
        const basisValue=exact(share.goods+added,c)
        if(basisValue===null)return fail('invalid_receipt')
        basis=addAcquisition(d,product,addedQty,basisValue,c,today)
        if(added&&!basis.costCurrency)return fail('freight_review')
        goods+=share.goods
        portion+=share.freight
        const total=exact(goods+(invoiceFreight(freight)?portion:0n),c)
        if(total===null)return fail('invalid_receipt')
        acquisitionValue=total
        assigned={freightMinor:String(share.freight),costAddedMinor:String(added)}
      }else if (!previouslyCounted && allocQueue.has(l.productId)) {
        const r = allocatePurchaseValue(allocQueue.get(l.productId) ?? [], l.acceptedQty, weighted)
        acquisitionValue += r.value
        if (r.excess < addedQty) basis = addAcquisition(d, product, addedQty, r.value, purchase?.currency ?? null, today, r.excess)
        if (r.excess > 0) hasExcess = true
      } else {
        if (previouslyCounted) hasExcess = true
      }
      products = products.map((p) =>
        p === product
          ? { ...p, stock: (weighted || (p.saleByWeight && p.unit === 'kg')) ? adjustWeightStock(p.stock, addedQty) : round2(p.stock + addedQty), ...basis }
          : p,
      )
      moves.push({ ...assigned,id: uid(), purchaseId: purchase?.id, receiptId, productId: l.productId, kind: 'in', qty: addedQty, date: today, note: `${receiptId} · ${cur.id}`, environment: cur.environment ?? env })
      posted.push({ productId: l.productId, qty: addedQty })
    }
  }

  if(freight&&stockMode==='posted'&&posted.length&&!acquisitionValue)return fail('invalid_receipt')
  const receipt: GoodsReceipt = {
    ...(freight&&stockMode==='posted'?{freightMinor:String(portion),landedMinor:String(goods+(capital(freight)?portion:0n))}:{}),
    id: receiptId,
    orgId: DEFAULT_ORG,
    shipmentId: cur.id,
    purchaseId: purchase?.id,
    lines,
    stockMode,
    ...(closeWithDifference ? { closedWithDifference: true as const } : {}),
    ...(purchase && stockMode === 'posted' ? { acquisitionValue } : {}),
    notes,
    receivedAt: now,
    accountingDate: today,
    ...(input.operationId ? { operationId: input.operationId } : {}),
    receivedBy: clean(actor, 60),
    environment: cur.environment ?? env,
  }
  const ev = event({ kind: 'receipt', at: now, description: receiptId, fields: [stockMode, ...(closeWithDifference ? ['closed_with_difference'] : []), ...(hasExcess ? ['excess'] : [])], actor: clean(actor, 60) })
  const next: AppData = {
    ...replace(d, { ...cur, receiptId, events: [...cur.events, ev], updatedAt: now }),
    products,
    moves: moves.length ? [...moves, ...d.moves] : d.moves,
    receipts: [receipt, ...d.receipts],
    purchases: purchase && stockMode === 'posted' && (!closeWithDifference || acceptedTotal > 0) ? d.purchases.map((p) => (p.id === purchase.id ? { ...p, stockPosted: true, receiptId, receivedQty: roundTotal(purchaseReceived + acceptedTotal) } : p)) : d.purchases,
  }
  const updated = next.shipments.find((s) => s.id === cur.id)!
  const delivery = updated.status === 'ready' && (closeWithDifference || receiptCompletesShipment(next, updated))
    ? transitionShipment(next, cur.id, 'delivered', { deliveredAt: today, note: receiptId }, now, today, actor)
    : undefined
  if (closeWithDifference && delivery && !delivery.ok) return delivery
  return { ok: true, data: delivery?.ok ? delivery.data : next, value: { receiptId, stockMode, posted } }
}
