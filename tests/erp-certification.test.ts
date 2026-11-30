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
