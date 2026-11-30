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
const { normalizeLedger, emptyLedger } = await import('../src/lib/accounting/engine')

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

describe('FIN-AUTOMATION 1.0 — lançamento automático por padrão', () => {
  test('adaptadores seguros nascem ligados; folha, logística e tesouraria desligados', () => {
    const { store, unmount } = renderStore()
    const f = store().data.ledger.flags.adapters
    expect(f.sales).toBe(true)
    expect(f.purchases).toBe(true)
    expect(f.payables).toBe(true)
    expect(f.cashBook).toBe(true)
    expect(f.payroll).toBe(false)
    expect(f.logistics).toBe(false)
    expect(f.treasury).toBe(false)
    unmount()
  })

  test('compra sem aguardar recebimento lança purchase.recorded automaticamente', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 5 }] }))
    const purchaseId = store().data.purchases[0]!.id
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)
    unmount()
  })

  test('compra aguardando recebimento só lança ao marcar como recebido', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 5 }] }))
    const purchaseId = store().data.purchases[0]!.id
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded`)).toBe(false)
    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase')!
    commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: i.qty, damagedQty: 0 })), notes: '' }))
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)
    unmount()
  })

  test('venda lança receita + CMV automaticamente', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 100, minStock: 0 }))
    const r = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2, price: 8 }] }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `sale:${r.saleId}:recorded` && e.status === 'posted')).toBe(true)
    unmount()
  })

  test('criação de obrigação e liquidação lançam automaticamente', () => {
    const { store, unmount } = renderStore()
    const accId = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'Aluguel', contactName: 'Imob', amount: 500, dueDate: '2026-12-01', category: 'Aluguel' }))
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `account:${accId}:created:r0` && e.status === 'posted')).toBe(true)
    commit(store, (s) => s.settleAccount(accId))
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `account:${accId}:settle:1` && e.status === 'posted')).toBe(true)
    // Razão equilibrado.
    const tb = store().data.ledger
    expect(tb.journal.length).toBeGreaterThanOrEqual(2)
    unmount()
  })

  test('idempotência: reaplicar a mesma operação não duplica o lançamento', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ intentId: 'int-1', paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 5 }] }))
    // Reenvio com a mesma intenção não cria nova compra.
    commit(store, (s) => s.recordPurchase({ intentId: 'int-1', paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 5 }] }))
    expect(store().data.purchases).toHaveLength(1)
    const purchaseId = store().data.purchases[0]!.id
    const events = store().data.ledger.events.filter((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded`)
    expect(events).toHaveLength(1)
    unmount()
  })
})

describe('FIN-AUTOMATION 1.0 — migração de flags (sem reprocessar histórico)', () => {
  test('emptyLedger vem com os adaptadores seguros ligados', () => {
    expect(emptyLedger().flags.adapters).toEqual({ cashBook: true, sales: true, purchases: true, payables: true, payroll: false, logistics: false, treasury: false })
  })

  test('normalizeLedger liga adaptadores seguros em ledgers antigos', () => {
    const raw = { flags: { adapters: { cashBook: true, sales: false, purchases: false, payables: false, payroll: false, logistics: false, treasury: false } }, audit: [] }
    const migrated = normalizeLedger(raw as never)
    expect(migrated.flags.adapters.sales).toBe(true)
    expect(migrated.flags.adapters.purchases).toBe(true)
    expect(migrated.flags.adapters.payables).toBe(true)
    expect(migrated.flags.adapters.payroll).toBe(false)
    expect(migrated.flags.adapters.treasury).toBe(false)
  })

  test('normalizeLedger respeita desligamento explícito (trilha flag.changed)', () => {
    const raw = {
      flags: { adapters: { cashBook: true, sales: false, purchases: false, payables: false, payroll: false, logistics: false, treasury: false } },
      audit: [{ id: 'AU-1', at: '', actor: { id: 'x', kind: 'user' }, action: 'flag.changed', orgId: 'local', detail: 'adapter sales -> off' }],
    }
    const migrated = normalizeLedger(raw as never)
    expect(migrated.flags.adapters.sales).toBe(false) // desligado explicitamente → respeitado
    expect(migrated.flags.adapters.purchases).toBe(true) // nunca alternado → ligado
    expect(migrated.flags.adapters.payables).toBe(true)
  })
})
