import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

try {
  GlobalRegistrator.register()
} catch {
  // já registrado
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { kpisForEnvironment, monthPeriod } = await import('../src/lib/selectors')
const { trialBalance } = await import('../src/lib/accounting/engine')

let captured: Store | null = null
function Capture(): null {
  const store = useStore()
  React.useEffect(() => {
    captured = store
  })
  return null
}
function renderStore(): { store: () => Store; unmount: () => void } {
  captured = null
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  return {
    store: () => captured!,
    unmount: () => {
      React.act(() => root.unmount())
      container.remove()
      captured = null
    },
  }
}
function commit<T>(store: () => Store, op: (s: Store) => T): T {
  let out: T = undefined as unknown as T
  React.act(() => {
    out = op(store())
  })
  return out
}

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
})
afterEach(() => {
  localStorage.clear()
})

describe('ERP-CERTIFICATION 1.0 — fluxo integral de ponta a ponta', () => {
  test('compra (aguardar) → recebimento parcial/total → venda → liquidação → razão balanceado', () => {
    const { store, unmount } = renderStore()

    // 1. Produto
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))

    // 2. Compra com "Aguardar recebimento" (10 un @ 8, a prazo)
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const purchaseId = store().data.purchases[0]!.id
    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase' && s.orderRef.id === purchaseId)!
    expect(shipment).toBeTruthy()
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(0) // ainda não recebeu
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded`)).toBe(false)

    // 3. Recebimento parcial (4 de 10)
    const r1 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: 4, damagedQty: 0 })), notes: 'Parcial' }))
    expect(r1.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(4)
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)

    // 4. Recebimento do restante (6 de 10)
    const r2 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: 6, damagedQty: 0 })), notes: '' }))
    expect(r2.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(10)
    // Custo médio ponderado: 10 un @ 8 → custo 8
    expect(store().data.products.find((p) => p.id === pid)!.cost).toBeCloseTo(8, 10)

    // 5. Venda à vista (2 un @ 8)
    const sale = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2, price: 8 }] }))
    expect(sale.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(8)
    if (!sale.ok) return
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `sale:${sale.saleId}:recorded` && e.status === 'posted')).toBe(true)

    // 6. Liquidação da conta a pagar da compra
    const payable = store().data.accounts.find((a) => a.kind === 'payable' && a.source === 'purchase')
    expect(payable).toBeTruthy()
    expect(payable!.status).toBe('open')
    commit(store, (s) => s.settleAccount(payable!.id))
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `account:${payable!.id}:settle:1` && e.status === 'posted')).toBe(true)

    // 7. Partida dobrada balanceada
    const tb = trialBalance(store().data.ledger)[0]
    expect(tb?.balanced).toBe(true)
    // Estoque físico coerente (10 - 2 = 8)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(8)
    unmount()
  })

  test('compra sem aguardar → estoque + custo + razão balanceado', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const purchaseId = store().data.purchases[0]!.id
    const product = store().data.products.find((p) => p.id === pid)!
    expect(product.stock).toBe(10)
    expect(product.cost).toBeCloseTo(8, 10)
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)

    // Liquida a conta a pagar e confere o balanço.
    const payable = store().data.accounts.find((a) => a.kind === 'payable' && a.source === 'purchase')!
    commit(store, (s) => s.settleAccount(payable.id))
    expect(trialBalance(store().data.ledger)[0]?.balanced).toBe(true)
    unmount()
  })

  test('venda e cancelamento restauram estoque e mantêm razão balanceado', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 20, minStock: 0 }))
    const sale = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2, price: 8 }] }))
    expect(sale.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(18)
    if (!sale.ok) return
    // Cancela a venda: estoque volta.
    commit(store, (s) => s.cancelSale(sale.saleId))
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(20)
    expect(trialBalance(store().data.ledger)[0]?.balanced).toBe(true)
    unmount()
  })
})

describe('ERP 2.0.1A — reconhecimento financeiro no Store', () => {
  for (const opening of [false, true]) {
    test(`Arc Mainnet, reconhecimento antes e depois da evidência (abertura ${opening ? 100 : 0})`, () => {
      const { store, unmount } = renderStore()
      const s = () => store().data
      const balance = (code: string) => trialBalance(s().ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === code)?.balance ?? 0n
      const product = commit(store, (api) => api.addProduct({
        sku: 'ARC', name: 'Item', category: 'Geral', unit: 'un', cost: 0.5, price: 1, stock: opening ? 200 : 0, minStock: 0,
      }, opening))
      const extra = commit(store, (api) => api.addProduct({
        sku: 'B', name: 'Item B', category: 'Geral', unit: 'un', cost: 0, price: 1, stock: 0, minStock: 0,
      }))
      const openingMinor = opening ? 100_000_000n : 0n
      expect(balance('1200')).toBe(openingMinor)
      expect(balance('3900')).toBe(openingMinor)
      for (const [id, cost] of [[product, 0.5], [extra, 0.2]] as const) {
        expect(commit(store, (api) => api.recordPurchase({ paidNow: true, dueDate: '2026-12-31', items: [{ productId: id, qty: 1, cost }] }))).toBe(true)
      }
      const sale = commit(store, (api) => api.recordSale({ method: 'usdc', items: [{ productId: product, qty: 1, price: 1 }] }))
      expect(sale.ok).toBe(true)
      expect(balance('4000')).toBe(1_000_000n)
      expect(balance('5000')).toBe(500_000n)
      expect(balance('1100')).toBe(1_000_000n)
      expect(balance('2000')).toBe(700_000n)
      expect(balance('1010')).toBe(0n)
      expect(balance('1020')).toBe(0n)
      expect(balance('1200')).toBe(openingMinor + 200_000n)
      for (const [i, account] of s().accounts.entries()) {
        const hash = '0x' + String(i + 1).padStart(64, '0')
        const ref = 'https://explorer.example/tx/' + hash
        commit(store, (api) => api.settleAccount(account.id, ref))
        const key = `account:${account.id}:settle:1`
        expect(s().ledger.events.find((e) => e.idempotencyKey === key)?.status).toBe('pending')
        const review = { itemKey: 'event:' + key, decision: 'confirmed' as const, note: 'Conciliado com comprovante institucional simulado', evidence: { txHash: hash } }
        expect(commit(store, (api) => api.reviewLedgerItem(review)).ok).toBe(true)
        expect(commit(store, (api) => api.reviewLedgerItem(review)).ok).toBe(false)
      }
      expect(balance('1100')).toBe(0n)
      expect(balance('2000')).toBe(0n)
      expect(balance('1010')).toBe(0n)
      expect(balance('1020')).toBe(300_000n)
      expect(balance('4000') - balance('5000')).toBe(500_000n)
      expect(s().ledger.journal.filter((j) => j.lines.some((l) => l.accountCode === '4000'))).toHaveLength(1)
      expect(s().entries.reduce((sum, e) => sum + Math.round(e.amount * 100) * (e.type === 'in' ? 1 : -1), 0)).toBe(30)
      expect(kpisForEnvironment(s(), 'mainnet', monthPeriod())).toMatchObject({
        revenue: 1, cogs: 0.5, grossProfit: 0.5, profit: 0.5, inflow: 1, outflow: 0.7,
      })
      const snapshot = JSON.parse(JSON.stringify(s())) as ReturnType<typeof s>
      commit(store, (api) => api.importData(snapshot))
      expect(store().data.ledger.journal).toEqual(snapshot.ledger.journal)
      unmount()
      const again = renderStore()
      expect(again.store().data.ledger.journal).toEqual(snapshot.ledger.journal)
      again.unmount()
    })
  }

  test('adiantamento realocado por recebimento e duas baixas concorrentes contra o mesmo saldo', () => {
    const { store, unmount } = renderStore()
    const product = commit(store, (s) => s.addProduct({ sku: 'AP', name: 'A', category: 'Geral', unit: 'un', cost: 0, price: 3, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, awaitReceipt: true, dueDate: '2026-12-31', items: [{ productId: product, qty: 5, cost: 2 }] }))
    const account = store().data.accounts[0]!
    const shipment = store().data.shipments[0]!
    const balance = (code: string) => trialBalance(store().data.ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === code)?.balance ?? 0n
    React.act(() => {
      const api = store()
      api.settleAccountPartial(account.id, 7)
      api.settleAccountPartial(account.id, 7)
    })
    expect(store().data.accounts[0]?.settlements).toHaveLength(1)
    expect(balance('1300')).toBe(7_000_000n)
    expect(balance('2000')).toBe(0n)
    const receive = (qty: number) => commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: [{ itemId: shipment.items[0]!.id, receivedQty: qty, damagedQty: 0 }], notes: 'Conferido' }))
    expect(receive(2).ok).toBe(true)
    expect(balance('1300')).toBe(3_000_000n)
    expect(balance('1200')).toBe(4_000_000n)
    expect(receive(3).ok).toBe(true)
    expect(balance('1300')).toBe(0n)
    expect(balance('1200')).toBe(10_000_000n)
    expect(balance('2000')).toBe(3_000_000n)
    commit(store, (s) => s.settleAccount(account.id))
    expect(balance('2000')).toBe(0n)
    expect(balance('1000')).toBe(-10_000_000n)
    unmount()
  })
})

test('venda histórica USDC: diagnóstico, período fechado, rollback atômico e correção autorizada uma vez', async () => {
  const { store, unmount } = renderStore()
  const { emptyLedger, postEvent, closePeriod } = await import('../src/lib/accounting/engine')
  const { saleRepairPlans } = await import('../src/lib/accounting/sale-repair')
  const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
  const product = commit(store, (s) => s.addProduct({ sku: 'A', name: 'A', unit: 'un', category: 'Geral', cost: 0.5, price: 1, minStock: 0, stock: 2 }))
  commit(store, (s) => s.recordSale({ method: 'usdc', items: [{ productId: product, qty: 1, price: 1 }] }))
  const live = store().data
  const sale = live.sales[0]!
  const correct = live.ledger.events.find((e) => e.type === 'sale.recorded')!
  const ctx = { now: correct.occurredAt, actor: { id: 'owner', kind: 'user' as const } }
  const legacy = postEvent(emptyLedger(), { ...correct, payload: { ...correct.payload, paidNow: true, settleIn: 'usdc_wallet' } }, ctx).ledger
  const data = { ...live, ledger: legacy }
  const id = legacy.journal[0]!.id
  expect(buildReconciliation(data).find((i) => i.key === 'sale:' + sale.id)?.reason).toBe('economic_mismatch')
  expect(saleRepairPlans(data)).toHaveLength(1)
  const badSettlement = { ...correct, idempotencyKey: 'bad', type: 'receivable.settled' as const,
    source: { module: 'receivables' as const, recordId: sale.accountId! }, payload: { accountId: sale.accountId!, settleIn: 'usdc_gateway' } }
  expect(postEvent(legacy, badSettlement, ctx).ok).toBe(false)
  const closed = closePeriod(legacy, sale.date.slice(0, 7), 'mainnet', ctx).ledger
  commit(store, (s) => s.importData({ ...data, ledger: closed }))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  const disabled = { ...legacy, chart: legacy.chart.map((a) => a.subtype === 'receivable' ? { ...a, active: false } : a) }
  commit(store, (s) => s.importData({ ...data, ledger: disabled }))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  expect(store().data.ledger.journal).toEqual(legacy.journal)
  commit(store, (s) => s.importData(data))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(true)
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  expect(store().data.ledger.journal[1]?.reversalOf).toBe(id)
  expect(store().data.ledger.journal[2]?.links.correctsEntryId).toBe(id)
  const repaired = store().data
  expect(buildReconciliation(repaired).find((i) => i.key === 'sale:' + sale.id)?.reason).toBe('corrected')
  expect(postEvent(repaired.ledger, { ...badSettlement, currency: 'EUR' }, ctx).ok).toBe(false)
  expect(postEvent(repaired.ledger, { ...badSettlement, amountMinor: '1000001' }, ctx).ok).toBe(false)
  expect(repaired.sales).toEqual(live.sales)
  expect(repaired.entries).toEqual(live.entries)
  expect(repaired.moves).toEqual(live.moves)
  expect(repaired.treasuryOps).toEqual(live.treasuryOps)
  unmount()
})

test('reconciliação de pagamento Gateway exige comprovante e preserva parcela de seis casas', () => {
  const { store, unmount } = renderStore()
  const accountId = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'Serviço', contactName: 'Fornecedor', amount: 1, dueDate: '2026-12-31', category: 'Aluguel' }))
  const hash = '0x' + '3'.repeat(64)
  const recipient = '0x' + '4'.repeat(40)
  const op = { id: 'verified-payment', kind: 'spend' as const, accountId, amount: '0.000001', recipient, txHash: hash,
    chain: 'Arc', destChain: 'Arc', date: new Date().toISOString(), status: 'confirmed' as const, note: '' }
  const state = store().data
  commit(store, (s) => s.importData({ ...state, treasuryOps: [op] }))
  for (let i = 0; i < 2; i++) {
    expect(commit(store, (s) => s.reconcileAccounting(op.id))).toEqual({ ok: true, status: 'requires_review' })
    expect(store().data.accounts[0]?.settlements?.length ?? 0).toBe(0)
  }
  const receiptEvidence = { chainId: 5042, txHash: hash, accountId, amountMinor: '1', blockNumber: '100', to: recipient }
  commit(store, (s) => s.importData({ ...state, treasuryOps: [{ ...op, receiptEvidence }] }))
  expect(commit(store, (s) => s.reconcileAccounting(op.id))).toEqual({ ok: true, status: 'partially_settled' })
  commit(store, (s) => s.reconcileAccounting(op.id))
  expect(store().data.accounts[0]?.settlements).toHaveLength(1)
  const tb = trialBalance(store().data.ledger, { currency: 'USDC' })[0]!
  expect(tb.rows.find((row) => row.code === '1020')!.balance).toBe(-1n)
  expect(tb.rows.find((row) => row.code === '2000')!.balance).toBe(999999n)
  unmount()
})
