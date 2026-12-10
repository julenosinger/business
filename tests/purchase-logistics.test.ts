import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { shipmentIncidents } from '../src/lib/control-tower'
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

const addSupplier = (store: () => Store): string => {
  const r = commit(store, (s) => s.addContact({ kind: 'supplier', name: 'Fornecedor', doc: '', email: '', phone: '', wallet: '' }))
  return r.ok ? r.id : ''
}

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
})
afterEach(() => {
  localStorage.clear()
})

describe('Compras — aguardar recebimento cria remessa na Logística Global', () => {
  test('cria compra sem estoque + remessa de entrada ligada + conta a pagar', () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))

    const ok = commit(store, (s) => s.recordPurchase({ supplierId, paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 5 }] }))
    expect(ok).toBe(true)

    const d = store().data
    const purchase = d.purchases[0]!
    expect(purchase.stockPosted).toBe(false)
    expect(d.products.find((p) => p.id === pid)?.stock).toBe(0) // estoque não muda ainda
    expect(d.moves).toHaveLength(0)

    // Remessa de entrada criada automaticamente, ligada à compra, em `ready`.
    const shipment = d.shipments.find((s) => s.orderRef?.kind === 'purchase' && s.orderRef.id === purchase.id)
    expect(shipment).toBeTruthy()
    expect(shipment!.direction).toBe('inbound')
    expect(shipment!.status).toBe('ready')
    expect(shipment!.items).toHaveLength(1)
    expect(shipment!.items[0]!.productId).toBe(pid)
    expect(shipment!.items[0]!.qty).toBe(10)

    // Conta a pagar aberta (não há entrada de caixa).
    expect(d.accounts.some((a) => a.kind === 'payable' && a.source === 'purchase' && a.status === 'open')).toBe(true)
    expect(d.entries.filter((e) => e.sourceKind === 'purchase')).toHaveLength(0)
    unmount()
  })

  test('marcar como recebido soma estoque, recalcula custo médio e marca a compra como lançada', () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))

    commit(store, (s) => s.recordPurchase({ supplierId, paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase')!

    const res = commit(store, (s) =>
      s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: i.qty, damagedQty: 0 })), notes: '' }),
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const d = store().data
    const product = d.products.find((p) => p.id === pid)!
    expect(product.stock).toBe(10)
    expect(product.cost).toBeCloseTo(8, 10) // custo médio: 0@5 + 10@8 → 8
    expect(d.purchases[0]!.stockPosted).toBe(true)
    expect(d.receipts).toHaveLength(1)
    unmount()
  })

  test('lança na contabilidade ao receber quando o adaptador purchases está ligado', () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.setLedgerAdapter('purchases', true))

    commit(store, (s) => s.recordPurchase({ supplierId, paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const purchaseId = store().data.purchases[0]!.id
    // Antes do recebimento, nada lançado no razão.
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded`)).toBe(false)

    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase')!
    commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: i.qty, damagedQty: 0 })), notes: '' }))

    // Depois do recebimento, o evento purchase.recorded entra no razão.
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)
    unmount()
  })
})

describe('Compras — "Pago agora" não liquida sem evidência', () => {
  test('cria conta a pagar (aberta) em vez de entrada de caixa', () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))

    const ok = commit(store, (s) => s.recordPurchase({ supplierId, paidNow: true, dueDate: '', items: [{ productId: pid, qty: 10, cost: 5 }] }))
    expect(ok).toBe(true)

    const d = store().data
    // Estoque somado imediatamente (compra sem aguardar recebimento).
    expect(d.products.find((p) => p.id === pid)?.stock).toBe(10)
    // Nenhuma entrada de caixa fabricada; existe uma conta a pagar aberta.
    expect(d.entries.filter((e) => e.sourceKind === 'purchase')).toHaveLength(0)
    const payable = d.accounts.find((a) => a.kind === 'payable' && a.source === 'purchase')
    expect(payable).toBeTruthy()
    expect(payable!.status).toBe('open')
    expect(payable!.dueDate).toBe(d.purchases[0]!.date) // vencimento hoje
    unmount()
  })

  test('compra sem aguardar recebimento continua somando estoque + custo imediatamente', () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 10, minStock: 0 }))

    commit(store, (s) => s.recordPurchase({ supplierId, paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const d = store().data
    const product = d.products.find((p) => p.id === pid)!
    expect(product.stock).toBe(20)
    expect(product.cost).toBeCloseTo((10 * 5 + 10 * 8) / 20, 10) // média ponderada
    expect(d.shipments).toHaveLength(0) // sem remessa (não aguardava recebimento)
    expect(d.moves.filter((m) => m.kind === 'in' && m.productId === pid)).toHaveLength(2) // estoque inicial + compra
    unmount()
  })
})

describe('PURCHASE-LOGISTICS 1.1 — recebimentos parciais e excedentes', () => {
  const setup = () => {
    const { store, unmount } = renderStore()
    const supplierId = addSupplier(store)
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ supplierId, paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase')!
    const lines = (qty: number) => shipment.items.map((i) => ({ itemId: i.id, receivedQty: qty, damagedQty: 0 }))
    return { store, unmount, pid, shipment, lines }
  }

  test('recebimento parcial: recebe menos e o restante depois, somando estoque a cada vez', () => {
    const { store, unmount, pid, shipment, lines } = setup()
    const r1 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(4), notes: 'Recebimento parcial' }))
    expect(r1.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(4)
    expect(store().data.purchases[0]!.receivedQty).toBe(4)

    const r2 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(6), notes: '' }))
    expect(r2.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(10)
    expect(store().data.purchases[0]!.receivedQty).toBe(10)
    expect(store().data.receipts).toHaveLength(2)
    unmount()
  })

  test('avarias em parciais mantêm uma ocorrência ativa e preservam as resoluções após recarga', () => {
    let { store, unmount, pid, shipment } = setup()
    const receive = (operationId: string, damagedQty: number) => commit(store, s => s.receiveShipmentGoods(shipment.id, {
      operationId, notes: 'Avaria na conferência', lines: [{ itemId: shipment.items[0]!.id, receivedQty: 3, damagedQty }],
    }))
    const queue = () => shipmentIncidents(store().data.shipments, store().data.receipts, '2026-12-05')
    const track = (patch: { status?: 'working' | 'resolved' | 'open'; assignee?: string }) => {
      const before = store().data
      expect(commit(store, s => s.trackIncident(shipment.id, 'damage', patch))).toBe(true)
      expect({ ...store().data, shipments: before.shipments }).toEqual(before)
    }
    const reload = () => {
      unmount()
      ;({ store, unmount } = renderStore())
    }
    expect(receive('partial-1', 1).ok).toBe(true)
    const first = store().data.receipts[0]!.id
    track({ status: 'resolved', assignee: 'owner' })
    const resolution = queue()[0]!.followUp.resolution!
    expect(resolution).toEqual({ evidenceIds: [first], assignee: 'owner', at: expect.any(String) })
    reload()
    expect(queue()[0]!.followUp.status).toBe('resolved')
    const beforeRetry = store().data
    expect(receive('partial-1', 1).ok).toBe(false)
    expect(store().data).toBe(beforeRetry)

    expect(receive('partial-2', 2).ok).toBe(true)
    const second = store().data.receipts[0]!.id
    expect(queue()).toHaveLength(1)
    expect(queue()[0]).toMatchObject({ reason: 'damage', damage: 2, followUp: { status: 'open', history: [resolution] } })
    reload()
    expect(queue().filter(i => i.followUp.status !== 'resolved')).toHaveLength(1)
    track({ status: 'working', assignee: 'owner' })
    expect(receive('partial-3', 1).ok).toBe(true)
    const third = store().data.receipts[0]!.id
    expect(queue()).toHaveLength(1)
    expect(queue()[0]).toMatchObject({ damage: 3, followUp: { status: 'working', assignee: 'owner', history: [resolution] } })
    expect(store().data.products.find(p => p.id === pid)?.stock).toBe(5)
    expect(store().data.moves.map(m => m.qty).sort()).toEqual([1, 2, 2])
    track({ status: 'resolved' })
    reload()
    expect(queue()[0]!.followUp.resolution?.evidenceIds.sort()).toEqual([second, third].sort())
    expect(queue()[0]!.followUp.history).toEqual([resolution])
    const latest = queue()[0]!.followUp.resolution!
    track({ status: 'open' })
    expect(queue()[0]).toMatchObject({ damage: 3, followUp: { history: [resolution, latest] } })
    unmount()
  })

  test.each(['open', 'working'] as const)('reabertura manual para %s preserva a primeira resolução após recarregar e resolver novamente', (status) => {
    const { shipment, ...initial } = setup()
    let { store, unmount } = initial
    const receive = (operationId: string, damagedQty: number) => commit(store, s => s.receiveShipmentGoods(shipment.id, {
      operationId, lines: [{ itemId: shipment.items[0]!.id, receivedQty: 3, damagedQty }], notes: 'Conferência com avaria',
    }))
    const incident = () => {
      const rows = shipmentIncidents(store().data.shipments, store().data.receipts, '2026-12-05')
      expect(rows).toHaveLength(1)
      return rows[0]!
    }
    const track = (patch: Parameters<Store['trackIncident']>[2]) => {
      const before = store().data
      expect(commit(store, s => s.trackIncident(shipment.id, 'damage', patch))).toBe(true)
      expect({ ...store().data, shipments: before.shipments }).toEqual(before)
    }
    try {
      expect(receive('first', 2).ok).toBe(true)
      const first = store().data.receipts[0]!.id
      const morning = '2026-12-05T10:00:00.000Z'
      const afternoon = '2026-12-05T14:00:00.000Z'
      setSystemTime(new Date(morning))
      track({ assignee: 'owner' })
      track({ status: 'resolved' })
      const firstResolution = { at: morning, assignee: 'owner', evidenceIds: [first] }
      expect(incident().followUp.resolution).toEqual(firstResolution)

      track({ status })
      track({ status })
      unmount()
      ;({ store, unmount } = renderStore())
      expect(incident().followUp.resolution).toBeUndefined()
      expect(incident()).toMatchObject({ damage: 2, followUp: { status, assignee: 'owner' } })
      expect(receive('first', 2).ok).toBe(false)
      setSystemTime(new Date(afternoon))
      track({ status: 'resolved' })
      track({ status: 'resolved' })
      const secondResolution = { at: afternoon, assignee: 'owner', evidenceIds: [first] }
      expect(incident().followUp.resolution).toEqual(secondResolution)
      expect(incident().followUp.history).toEqual([firstResolution])
      expect(incident().damage).toBe(2)

      expect(receive('second', 1).ok).toBe(true)
      expect(incident()).toMatchObject({ damage: 1, followUp: { status: 'open', history: [firstResolution, secondResolution] } })
      track({ status: 'resolved' })
      expect(incident().followUp.resolution?.evidenceIds).toEqual([store().data.receipts[0]!.id])
    } finally {
      setSystemTime()
      unmount()
    }
  })

  test('resolução legada cobre somente as evidências existentes ao restaurar o backup v1', async () => {
    const { parseBackup } = await import('../src/lib/backup')
    const { store, unmount, shipment, lines } = setup()
    const receive = () => commit(store, s => s.receiveShipmentGoods(shipment.id, {
      lines: lines(3).map(line => ({ ...line, damagedQty: 1 })), notes: 'Parcial com avaria',
    }))
    expect(receive().ok).toBe(true)
    const d = store().data
    const first = d.receipts[0]!.id
    const backup = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: {
      ...d, shipments: [{ ...d.shipments[0]!, incidentFollowUp: { damage: { status: 'resolved', assignee: 'owner' } } }],
    } }))
    if (!backup.ok) throw new Error(backup.error)
    commit(store, s => s.importData(backup.data))
    const saved = store().data.shipments[0]!.incidentFollowUp!.damage!
    expect(saved.status).toBe('resolved')
    expect(saved.resolution).toEqual({ evidenceIds: [first], assignee: 'owner' })
    expect(receive().ok).toBe(true)
    const [row] = shipmentIncidents(store().data.shipments, store().data.receipts, '2026-12-05')
    expect(row).toMatchObject({ damage: 1, followUp: { status: 'open', history: [saved.resolution] } })

    commit(store, s => s.importData(backup.data))
    expect(commit(store, s => s.trackIncident(shipment.id, 'damage', { status: 'open' }))).toBe(true)
    const [reopened] = shipmentIncidents(store().data.shipments, store().data.receipts, '2026-12-05')
    expect(reopened).toMatchObject({ damage: 1, followUp: { assignee: 'owner', status: 'open' } })
    expect(reopened!.followUp.history).toEqual([{ evidenceIds: [first], assignee: 'owner' }])
    unmount()
  })

  test('excedente sem confirmação é rejeitado e não soma estoque', () => {
    const { store, unmount, pid, shipment, lines } = setup()
    const res = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(12), notes: 'Excedente' }))
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.errors).toContain('excess_not_confirmed')
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(0)
    expect(store().data.purchases[0]!.receivedQty).toBeUndefined()
    unmount()
  })

  test('excedente com confirmação soma estoque e fica auditável', () => {
    const { store, unmount, pid, shipment, lines } = setup()
    const res = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(12), notes: 'Excedente confirmado', allowExcess: true }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(12)
    expect(store().data.purchases[0]!.receivedQty).toBe(12)
    const after = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase')!
    expect(after.events.some((e) => e.kind === 'receipt' && e.fields?.includes('excess'))).toBe(true)
    unmount()
  })

  test('remessa totalmente recebida não aceita nova baixa (idempotência)', () => {
    const { store, unmount, pid, shipment, lines } = setup()
    const r1 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(10), notes: '' }))
    expect(r1.ok).toBe(true)
    const r2 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: lines(0), notes: '' }))
    expect(r2.ok).toBe(false)
    if (r2.ok) return
    expect(r2.errors).toContain('already_received')
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(10) // não duplicou
    expect(store().data.receipts).toHaveLength(1)
    unmount()
  })
})

describe('custos de compra por fornecedor', () => {
  const setup = () => {
    const ctx = renderStore()
    const supplierId = addSupplier(ctx.store)
    const productId = commit(ctx.store, s => s.addProduct({
      sku: 'T1', name: 'Produto', category: 'Geral', unit: 'kg', price: 16,
      cost: 10, stock: 12, minStock: 0, purchasePrice: 11, wholesalePrice: 12, primarySupplierId: supplierId,
    }))
    const table = { environment: 'mainnet' as const, supplierId, productId, unit: 'kg', currency: 'BRL' as const,
      tiers: [{ minQty: 24, unitCost: 7 }, { minQty: 1, unitCost: 8 }] }
    commit(ctx.store, s => s.updateSettings({ currency: 'BRL' }))
    commit(ctx.store, s => s.recordLedgerFxRate({ from: 'BRL', to: 'USDC', rate: '1', source: 'Synthetic purchase-cost scenario', at: '2020-01-01T00:00:00Z' }))
    return { ...ctx, table }
  }

  test('valida faixas e escopo antes de gravar e restaura backups com e sem a tabela', async () => {
    const { parseBackup } = await import('../src/lib/backup')
    const { store, table, unmount } = setup()
    const d = store().data
    commit(store, s => s.importData({ ...d, contacts: [...d.contacts,
      { ...d.contacts[0]!, id: 'outro', environment: 'testnet' }, { ...d.contacts[0]!, id: 'cliente', kind: 'customer' }],
      products: [...d.products, { ...d.products[0]!, id: 'outro-p', environment: 'testnet' }] }))
    const before = store().data
    for (const patch of [
      { tiers: [{ minQty: 0, unitCost: 0 }] }, { tiers: [{ minQty: Infinity, unitCost: 1 }] },
      { tiers: [{ minQty: 1, unitCost: -1 }] }, { tiers: [{ minQty: 1, unitCost: NaN }] },
      { tiers: [...table.tiers, { minQty: 1, unitCost: 9 }] }, { environment: 'testnet' as const },
      { supplierId: 'outro' }, { supplierId: 'cliente' }, { productId: 'outro-p' }, { currency: 'USD' as const }, { unit: 'cx' },
    ]) expect(commit(store, s => s.saveSupplierCostTable({ ...table, ...patch }))).toBe(false)
    expect(store().data).toEqual(before)

    expect(commit(store, s => s.saveSupplierCostTable(table))).toBe(true)
    const after = store().data
    expect(after).toEqual({ ...before, supplierCostTables: [{ ...table, tiers: [...table.tiers].reverse() }] })
    const snapshot = (data: unknown) => parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data }))
    const restored = snapshot(after)
    expect(restored.ok && restored.data.supplierCostTables).toEqual(after.supplierCostTables)
    expect(snapshot({ ...after, supplierCostTables: [table, table] }).ok).toBe(false)
    const { supplierCostTables: _tables, ...oldData } = before
    const legacy = snapshot(oldData)
    expect(legacy.ok && legacy.data.supplierCostTables).toEqual([])
    expect(legacy.ok && legacy.data.products).toEqual(before.products)
    unmount()
    const reloaded = renderStore()
    expect(reloaded.store().data.supplierCostTables).toEqual(after.supplierCostTables)
    expect(commit(reloaded.store, s => s.saveSupplierCostTable({ ...table, tiers: [] }))).toBe(true)
    expect(reloaded.store().data.supplierCostTables).toEqual([])
    reloaded.unmount()
  })

  test('alterar e remover a tabela mantém o par com os mesmos IDs de outro ambiente', () => {
    const { store, table, unmount } = setup()
    const d = store().data
    const archived = { ...table, environment: 'testnet' as const }
    commit(store, s => s.importData({ ...d, supplierCostTables: [archived],
      contacts: [...d.contacts, { ...d.contacts[0]!, environment: 'testnet' }],
      products: [...d.products, { ...d.products[0]!, environment: 'testnet' }] }))
    expect(commit(store, s => s.saveSupplierCostTable(table))).toBe(true)
    expect(store().data.supplierCostTables).toHaveLength(2)
    commit(store, s => s.removeContact(table.supplierId))
    expect(store().data.supplierCostTables).toEqual([archived])
    expect(store().data.contacts.map(c => c.environment)).toEqual(['testnet'])
    commit(store, s => s.removeProduct(table.productId))
    expect(store().data.supplierCostTables).toEqual([archived])
    expect(store().data.products.map(p => p.environment)).toEqual(['testnet'])
    unmount()
  })

  for (const awaitReceipt of [false, true]) {
    test('custo confirmado e obrigação preservados · ' + (awaitReceipt ? 'recebimentos parciais' : 'entrada imediata'), async () => {
      const { purchaseCostTier } = await import('../src/lib/supplier-costs')
      const { store, table, unmount } = setup()
      commit(store, s => s.saveSupplierCostTable(table))
      const p = store().data.products[0]!
      const data = store().data
      const archivedProduct = { ...p, environment: 'testnet' as const, name: 'Produto de outro ambiente', stock: 90, cost: 50 }
      const archivedSupplier = { ...data.contacts[0]!, environment: 'testnet' as const, name: 'Fornecedor de outro ambiente' }
      commit(store, s => s.importData({ ...data, products: [archivedProduct, ...data.products], contacts: [archivedSupplier, ...data.contacts] }))
      const currentProduct = () => store().data.products.find(item => item.id === p.id && item.environment === 'mainnet')
      const tier = purchaseCostTier(table, p, 'BRL', 24)!
      expect(tier.unitCost).toBe(7)
      expect(commit(store, s => s.recordPurchase({ supplierId: table.supplierId, paidNow: false, dueDate: '2027-01-01',
        awaitReceipt, items: [{ productId: p.id, qty: 24, cost: tier.unitCost }] }))).toBe(true)
      const original = store().data.purchases[0]!
      const account = store().data.accounts.find(a => a.sourceId === original.id)!
      expect(original.supplierName).toBe(data.contacts[0]!.name)
      expect(original.items[0]).toMatchObject({ name: p.name, cost: 7 })
      expect(original.total).toBe(168)
      expect(account).toMatchObject({ kind: 'payable', status: 'open', amount: 168, currency: 'BRL', contactId: table.supplierId })
      commit(store, s => s.saveSupplierCostTable({ ...table, tiers: [{ minQty: 1, unitCost: 3 }] }))
      if (awaitReceipt) {
        expect(currentProduct()).toMatchObject({ stock: 12, cost: 10 })
        const shipment = store().data.shipments[0]!
        const receive = () => commit(store, s => s.receiveShipmentGoods(shipment.id, {
          lines: [{ itemId: shipment.items[0]!.id, receivedQty: 12, damagedQty: 0 }], notes: 'Recebimento em duas etapas',
        }))
        expect(receive().ok).toBe(true)
        expect(currentProduct()).toMatchObject({ stock: 24, cost: 8.5 })
        expect(receive().ok).toBe(true)
      }
      expect(currentProduct()).toMatchObject({ stock: 36, cost: 8, purchasePrice: 11, wholesalePrice: 12 })
      expect(store().data.products.find(item => item.environment === 'testnet')).toEqual(archivedProduct)
      expect(store().data.purchases[0]!.items).toEqual(original.items)
      expect(store().data.accounts.find(a => a.id === account.id)).toEqual(account)
      unmount()
    })
  }
})

test('receber uma compra após vender por peso preserva os gramas restantes', () => {
  const { store, unmount } = renderStore()
  try {
    const supplierId = addSupplier(store)
    const productId = commit(store, s => s.addProduct({
      sku: 'KG', name: 'Castanhas', category: 'Geral', unit: 'kg', saleByWeight: true,
      cost: 20, price: 40, stock: 1, minStock: 0,
    }))
    const sale = commit(store, s => s.recordSale({ method: 'pix', items: [
      { productId, qty: 0.1, price: 40 }, { productId, qty: 0.251, price: 40 },
    ] }))
    expect(sale.ok).toBe(true)
    expect(store().data.products[0]?.stock).toBe(0.649)
    expect(commit(store, s => s.recordPurchase({
      supplierId, paidNow: false, dueDate: '2026-12-31', awaitReceipt: true,
      items: [{ productId, qty: 2, cost: 20 }],
    }))).toBe(true)
    const shipment = store().data.shipments.find(s => s.orderRef?.kind === 'purchase')!
    expect(commit(store, s => s.receiveShipmentGoods(shipment.id, {
      lines: shipment.items.map(i => ({ itemId: i.id, receivedQty: i.qty, damagedQty: 0 })), notes: '',
    })).ok).toBe(true)
    expect(store().data.products[0]?.stock).toBe(2.649)
    expect(store().data.products[0]?.cost).toBe(20)
    commit(store, s => s.cancelSale(store().data.sales[0]!.id))
    expect(store().data.products[0]?.stock).toBe(3)
  } finally {
    unmount()
  }
})

test('compra em embalagem preserva centavos, gramas e custo em recebimentos parciais e venda', async () => {
  const { unpackPurchase } = await import('../src/lib/purchase-packaging')
  const { purchaseNote } = await import('../src/lib/note')
  const { store, unmount } = renderStore()
  try {
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    const productId = commit(store, s => s.addProduct({
      sku: 'PKG-G', name: 'Café', category: 'Geral', unit: 'kg', saleByWeight: true,
      cost: 20, price: 40, stock: 0, minStock: 0,
    }))
    const packaging = { count: 2, kgPerPackage: 0.351, pricePerPackage: 7.01 }
    const normalized = unpackPurchase(packaging)!
    const purchase = { paidNow: false, dueDate: '2026-12-31', awaitReceipt: true,
      items: [{ productId, ...normalized, packaging }] }
    expect(commit(store, s => s.recordPurchase({ ...purchase, items: [{ ...purchase.items[0], qty: 1 }] }))).toBe(false)
    expect(commit(store, s => s.recordPurchase(purchase))).toBe(true)
    expect(store().data.products[0]?.stock).toBe(0)
    expect(store().data.accounts[0]?.amount).toBe(14.02)
    const shipment = store().data.shipments[0]!
    expect(shipment.items[0]).toMatchObject({ qty: 0.702, quantityUnit: 'kg' })
    const receive = (qty: number, damagedQty: number, operationId: string) => commit(store, s => s.receiveShipmentGoods(shipment.id, {
      operationId, notes: 'conferência',
      lines: [{ itemId: shipment.items[0]!.id, receivedQty: qty, damagedQty }],
    }))
    expect(receive(0.3501, 0, 'invalid').ok).toBe(false)
    expect(receive(0.352, 0.001, 'partial').ok).toBe(true)
    expect(store().data.products[0]?.stock).toBe(0.351)
    expect(store().data.purchases[0]?.receivedQty).toBe(0.351)
    expect(receive(0.352, 0, 'excess').ok).toBe(false)
    expect(receive(0.351, 0, 'rest').ok).toBe(true)
    expect(receive(0.351, 0, 'rest').ok).toBe(false)
    expect(store().data.products[0]?.stock).toBe(0.702)
    expect(store().data.products[0]?.cost).toBeCloseTo(normalized.cost, 8)
    expect(purchaseNote(store().data.purchases[0]!, store().data.settings)).not.toContain('class="divergence"')
    expect(commit(store, s => s.recordSale({ method: 'pix', items: [{ productId, qty: 0.301, price: 40 }] })).ok).toBe(true)
    expect(store().data.products[0]?.stock).toBe(0.401)
    expect(store().data.sales[0]?.total).toBe(12.04)
  } finally {
    unmount()
  }
})

test('encerrar uma remessa em kg preserva o saldo aceito, o motivo e a conta a pagar', () => {
  const { store, unmount } = renderStore()
  try {
    const productId = commit(store, s => s.addProduct({ sku: 'REAL-KG', name: 'Café', category: 'Geral', unit: 'kg',
      saleByWeight: true, stock: 0, minStock: 0, cost: 20, price: 40 }))
    expect(commit(store, s => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', awaitReceipt: true,
      items: [{ productId, qty: 50, cost: 20 }] }))).toBe(true)
    const shipment = store().data.shipments[0]!
    const payable = store().data.accounts[0]!
    const receive = (receivedQty: number, notes: string, closeWithDifference = false, damagedQty = 0) =>
      commit(store, s => s.receiveShipmentGoods(shipment.id, {
        notes, closeWithDifference,
        lines: [{ itemId: shipment.items[0]!.id, receivedQty, damagedQty }],
      }))

    expect(receive(49, 'Primeira entrega').ok).toBe(true)
    expect(store().data.shipments[0]?.status).toBe('ready')
    const before = store().data
    expect(receive(1, 'Entrega completa', true).ok).toBe(false)
    expect(receive(0.65, '', true).ok).toBe(false)
    expect(store().data).toEqual(before)

    const reason = 'Fornecedor confirmou que não enviará o restante.'
    expect(receive(0.651, reason, true, 0.001).ok).toBe(true)
    expect(store().data.receipts[0]).toMatchObject({
      closedWithDifference: true, notes: reason,
      lines: [{ expectedQty: 1, receivedQty: 0.651, damagedQty: 0.001, acceptedQty: 0.65 }],
    })
    expect(store().data.shipments[0]?.status).toBe('delivered')
    expect(store().data.purchases[0]).toMatchObject({ receivedQty: 49.65, total: 1000 })
    expect(store().data.products[0]).toMatchObject({ stock: 49.65, cost: 20 })
    expect(store().data.accounts[0]).toEqual(payable)
    const closed = store().data
    expect(receive(0.35, 'Nova tentativa').ok).toBe(false)
    expect(store().data).toEqual(closed)
  } finally {
    unmount()
  }
})

test('negociação e abatimento confirmado preservam aquisição, estoque e valor original da compra', async () => {
  const { decidePurchaseDiscrepancy, purchaseDiscrepancy } = await import('../src/lib/purchase-discrepancy')
  const { store, unmount } = renderStore()
  try {
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    commit(store, s => s.setLedgerAdapter('purchases', true))
    commit(store, s => s.setLedgerAdapter('payables', true))
    const productId = commit(store, s => s.addProduct({ sku: 'RECON-KG', name: 'Café', category: 'Geral', unit: 'kg',
      saleByWeight: true, stock: 0, minStock: 0, cost: 20, price: 40 }))
    expect(commit(store, s => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', awaitReceipt: true,
      items: [{ productId, qty: 50, cost: 20 }] }))).toBe(true)
    const shipment = store().data.shipments[0]!
    expect(commit(store, s => s.receiveShipmentGoods(shipment.id, {
      notes: 'Fornecedor confirmou a falta.', closeWithDifference: true,
      lines: [{ itemId: shipment.items[0]!.id, receivedQty: 49.65, damagedQty: 0 }],
    })).ok).toBe(true)
    const before = store().data
    const payable = before.accounts[0]!
    const plan = purchaseDiscrepancy(before, payable, 'mainnet')
    expect(plan?.difference).toBe(700n)
    let result = false
    await React.act(async () => {
      result = await store().resolvePurchaseDiscrepancy(payable.id, { status: 'negotiating', reference: 'Solicitação enviada' })
    })
    expect(result).toBe(true)
    const pending = store().data
    expect(pending.accounts[0]).toMatchObject({ amount: 1000, purchaseDiscrepancyHistory: [{ status: 'negotiating' }] })
    const discount = { status: 'discounted' as const, reference: 'Confirmação 123', discount: '7,00' }
    const now = new Date().toISOString()
    expect(decidePurchaseDiscrepancy(pending, payable.id, { ...discount, discount: '7,01' }, 'mainnet', now)).toBe(pending)
    const paid = { ...pending, accounts: [{ ...pending.accounts[0]!, status: 'paid' as const }] }
    expect(decidePurchaseDiscrepancy(paid, payable.id, discount, 'mainnet', now)).toBe(paid)
    expect(decidePurchaseDiscrepancy(pending, payable.id, discount, 'testnet', now)).toBe(pending)
    await React.act(async () => { result = await store().resolvePurchaseDiscrepancy(payable.id, discount) })
    expect(result).toBe(true)
    const after = store().data
    expect(after.accounts[0]).toMatchObject({ amount: 993, status: 'open', purchaseDiscrepancyHistory: [
      { status: 'negotiating' },
      { status: 'discounted', originalMinor: '100000', discountMinor: '700', balanceMinor: '99300' },
    ] })
    expect(after.ledger.purchaseOrders?.[0]?.amountMinor).toBe('99300')
    expect(after.ledger.events).toEqual(before.ledger.events)
    expect(after.purchases).toEqual(before.purchases)
    expect(after.products).toEqual(before.products)
    expect(after.moves).toEqual(before.moves)
    expect(after.entries).toEqual(before.entries)
    expect(decidePurchaseDiscrepancy(after, payable.id, discount, 'mainnet', now)).toBe(after)
    expect(commit(store, s => s.updateAccount(payable.id, { amount: 1000 }))).toBe(false)
    commit(store, s => s.settleAccount(payable.id))
    expect(store().data.accounts[0]?.status).toBe('paid')
    expect(store().data.accounts[0]?.settlements?.[0]?.amount).toBe(993)
    expect(store().data.ledger.events.some(e => e.type === 'payable.settled' && e.amountMinor === '99300' && e.status === 'posted')).toBe(true)
  } finally {
    unmount()
  }
})

test('crédito confirmado reaproveita o adiantamento pago e reduz outra compra sem novo caixa', async () => {
  const { supplierCreditPlan, applySupplierCredit } = await import('../src/lib/supplier-credit')
  const { reverseEntry } = await import('../src/lib/accounting/engine')
  const { store, unmount } = renderStore()
  try {
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    commit(store, s => s.setLedgerAdapter('purchases', true))
    commit(store, s => s.setLedgerAdapter('payables', true))
    const supplierId = addSupplier(store)
    const productId = commit(store, s => s.addProduct({ sku: 'CREDIT-KG', name: 'Café', category: 'Geral',
      unit: 'kg', saleByWeight: true, stock: 0, minStock: 0, cost: 20, price: 40 }))
    const base = { supplierId, paidNow: false, dueDate: '2026-12-31', items: [{ productId, qty: 50, cost: 20 }] }
    expect(commit(store, s => s.recordPurchase({ ...base, awaitReceipt: true }))).toBe(true)
    const shipment = store().data.shipments[0]!
    const sourceId = store().data.accounts[0]!.id
    expect(commit(store, s => s.receiveShipmentGoods(shipment.id, {
      notes: 'Remessa entregue com falta.', closeWithDifference: true,
      lines: [{ itemId: shipment.items[0]!.id, receivedQty: 49.65, damagedQty: 0 }],
    })).ok).toBe(true)
    commit(store, s => s.settleAccount(sourceId))
    expect(store().data.accounts[0]?.status).toBe('paid')
    expect(store().data.ledger.events.some(e => e.type === 'payable.settled' && e.payload.advanceMinor === '700' && e.status === 'posted')).toBe(true)
    expect(commit(store, s => s.recordPurchase({ ...base, awaitReceipt: true, items: [{ productId, qty: 5, cost: 20 }] }))).toBe(true)
    const targetShipment = store().data.shipments[0]!
    expect(commit(store, s => s.receiveShipmentGoods(targetShipment.id, {
      notes: '', lines: [{ itemId: targetShipment.items[0]!.id, receivedQty: 5, damagedQty: 0 }],
    })).ok).toBe(true)
    const before = store().data
    const targetId = before.accounts[0]!.id
    let success = false
    await React.act(async () => { success = await store().confirmSupplierCredit(sourceId, '7,00', 'Confirmação 456') })
    expect(success).toBe(true)
    expect(store().data.ledger.journal).toEqual(before.ledger.journal)
    await React.act(async () => { success = await store().applyCreditToPurchase(sourceId, targetId, '4,00', 'partial-credit') })
    expect(success).toBe(true)
    const after = store().data
    const source = after.accounts.find(a => a.id === sourceId)!
    expect(supplierCreditPlan(after, source, 'mainnet')?.available).toBe(300n)
    expect(source).toMatchObject({ amount: 1000, status: 'paid', settlements: [{ amount: 1000 }] })
    expect(after.accounts[0]).toMatchObject({ amount: 96, status: 'open' })
    expect(after.purchases).toEqual(before.purchases)
    expect(after.entries).toEqual(before.entries)
    expect(after.products).toEqual(before.products)
    const ctx = { now: new Date().toISOString(), actor: { id: 'test', kind: 'user' as const } }
    expect(applySupplierCredit(after, sourceId, targetId, '2,00', 'partial-credit', 'mainnet', ctx)).toBe(after)
    expect(applySupplierCredit(after, sourceId, targetId, '3,01', 'excess-credit', 'mainnet', ctx)).toBe(after)
    expect(applySupplierCredit(after, sourceId, targetId, '1,00', 'wrong-env', 'testnet', ctx)).toBe(after)
    const entry = after.ledger.journal[after.ledger.journal.length - 1]!
    expect(reverseEntry(after.ledger, entry.id, 'Reversão direta', ctx).ok).toBe(false)
    expect(commit(store, s => s.cancelAccount(targetId)).ok).toBe(false)
    const request = { kind: 'request', refundId: 'refund-1', amount: '2,00', reference: 'Solicitação ao fornecedor' } as const
    await React.act(async () => { success = await store().recordSupplierRefund(sourceId, request) })
    expect(success).toBe(true)
    const reserved = store().data
    expect(reserved.ledger.journal).toEqual(after.ledger.journal)
    expect(supplierCreditPlan(reserved, reserved.accounts.find(a => a.id === sourceId)!, 'mainnet')).toMatchObject({
      available: 100n, reserved: 200n,
    })
    expect(applySupplierCredit(reserved, sourceId, targetId, '1,01', 'blocked-reserve', 'mainnet', ctx)).toBe(reserved)
    await React.act(async () => { success = await store().recordSupplierRefund(sourceId, { kind: 'cancel', refundId: request.refundId }) })
    expect(success).toBe(true)
    expect(supplierCreditPlan(store().data, store().data.accounts.find(a => a.id === sourceId)!, 'mainnet')?.available).toBe(300n)
    await React.act(async () => { success = await store().recordSupplierRefund(sourceId, { ...request, refundId: 'refund-2' }) })
    expect(success).toBe(true)
    const confirm = { kind: 'confirm', refundId: 'refund-2', reference: 'Extrato 123' } as const
    await React.act(async () => { success = await store().recordSupplierRefund(sourceId, confirm) })
    expect(success).toBe(true)
    const refunded = store().data
    const paidSource = refunded.accounts.find(a => a.id === sourceId)!
    expect(paidSource).toMatchObject({ amount: 1000, status: 'paid', settlements: [{ amount: 1000 }],
      supplierCredit: { refunds: [{ status: 'canceled' }, { status: 'confirmed', paymentReference: 'Extrato 123' }] } })
    expect(supplierCreditPlan(refunded, paidSource, 'mainnet')).toMatchObject({ available: 100n, reserved: 0n })
    expect(refunded.products).toEqual(after.products)
    expect(refunded.entries).toEqual(after.entries)
    expect(refunded.ledger.events.filter(e => e.payload.supplierRefundId)).toMatchObject([
      { status: 'posted', currency: 'BRL', amountMinor: '200', payload: { debit: 'cash', credit: 'supplier_advance' } },
    ])
    await React.act(async () => { success = await store().recordSupplierRefund(sourceId, confirm) })
    expect(success).toBe(false)
    expect(store().data).toEqual(refunded)
    const application = refunded.ledger.events.find(e => e.payload.supplierCreditSource === sourceId && e.payload.accountId === targetId)!
    await React.act(async () => { success = await store().reverseSupplierCredit(sourceId, application.id, '') })
    expect(success).toBe(false)
    await React.act(async () => { success = await store().reverseSupplierCredit(sourceId, application.id, 'Aplicação na compra errada') })
    expect(success).toBe(true)
    const reversed = store().data
    expect(reversed.accounts.find(a => a.id === targetId)).toMatchObject({ amount: 100, status: 'open' })
    expect(reversed.ledger.purchaseOrders?.find(order => order.accountId === targetId)?.amountMinor).toBe('10000')
    expect(reversed.ledger.journal.filter(j => j.reversalOf === application.journalEntryId)).toMatchObject([
      { reason: 'Aplicação na compra errada' },
    ])
    expect(supplierCreditPlan(reversed, reversed.accounts.find(a => a.id === sourceId)!, 'mainnet')).toMatchObject({
      available: 500n, reversedApplications: [{ event: { id: application.id } }],
    })
    expect(reversed.entries).toEqual(refunded.entries)
    expect(reversed.products).toEqual(refunded.products)
    await React.act(async () => { success = await store().reverseSupplierCredit(sourceId, application.id, 'Tentativa duplicada') })
    expect(success).toBe(false)
    expect(store().data).toEqual(reversed)
    await React.act(async () => { success = await store().applyCreditToPurchase(sourceId, targetId, '4,00', 'apply-again') })
    expect(success).toBe(true)
    const appliedAgain = store().data.ledger.events.find(e => e.idempotencyKey.endsWith(':apply-again'))!
    commit(store, s => s.settleAccount(targetId))
    expect(store().data.ledger.events.some(e => e.type === 'payable.settled' && e.payload.accountId === targetId &&
      e.amountMinor === '9600' && e.payload.advanceMinor === '0' && e.status === 'posted')).toBe(true)
    await React.act(async () => { success = await store().reverseSupplierCredit(sourceId, appliedAgain.id, 'Pagamento já feito') })
    expect(success).toBe(false)
  } finally {
    unmount()
  }
})

test('an authorized surplus on one SKU does not make the remaining SKU an excess receipt', () => {
  const { store, unmount } = renderStore()
  try {
    const [a, b] = ['A', 'B'].map(sku => commit(store, s => s.addProduct({
      sku, name: sku, category: 'Fixture', unit: 'un', cost: 1, price: 2, stock: 0, minStock: 0,
    })))
    expect(commit(store, s => s.recordPurchase({
      paidNow: false, dueDate: '2026-12-31', awaitReceipt: true,
      items: [a!, b!].map(productId => ({ productId, qty: 1, cost: 1 })),
    }))).toBe(true)
    const shipment = store().data.shipments[0]!
    const receive = (operationId: string, qtyA: number, qtyB: number, allowExcess = false) =>
      commit(store, s => s.receiveShipmentGoods(shipment.id, {
        operationId, allowExcess, notes: 'Synthetic delivery',
        lines: shipment.items.map(i => ({ itemId: i.id, receivedQty: i.productId === a ? qtyA : qtyB, damagedQty: 0 })),
      }))
    expect(receive('first', 2, 0).ok).toBe(false)
    expect(receive('first', 2, 0, true).ok).toBe(true)
    expect(receive('second', 0, 1).ok).toBe(true)
    expect(receive('second', 0, 1).ok).toBe(false)
    expect(store().data.products.find(p => p.id === a)?.stock).toBe(2)
    expect(store().data.products.find(p => p.id === b)?.stock).toBe(1)
    expect(store().data.receipts).toHaveLength(2)
  } finally {
    unmount()
  }
})
