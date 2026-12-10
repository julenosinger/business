import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

try {
  GlobalRegistrator.register()
} catch {
  // Já registrado em outro arquivo de teste do mesmo processo.
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { parseBackup } = await import('../src/lib/backup')
const { salePrice, saleTotal, saleBreakdown, serviceRevenueMinor } = await import('../src/lib/sale-pricing')
const { saleNote } = await import('../src/lib/note')
const { money } = await import('../src/lib/format')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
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
  React.act(() => {
    root.render(React.createElement(StoreProvider, null, React.createElement(Capture)))
  })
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

const product = (over: Partial<Parameters<Store['addProduct']>[0]> = {}): Parameters<Store['addProduct']>[0] => ({
  sku: 'SKU1',
  name: 'Produto',
  category: 'Geral',
  unit: 'un',
  cost: 10,
  price: 20,
  stock: 100,
  minStock: 0,
  ...over,
})

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
})

afterEach(() => {
  localStorage.clear()
})

describe('integridade da execução de vendas (FIN-03.2.1)', () => {
  const addProduct = (store: () => Store, over: Partial<Parameters<Store['addProduct']>[0]> = {}): string => {
    commit(store, (s) => s.addProduct(product(over)))
    return store().data.products[0]!.id
  }

  test('produtos repetidos são consolidados: 60 + 60 acima do estoque de 100 é rejeitado sem mutação', () => {
    const { store, unmount } = renderStore()
    const pid = addProduct(store, { stock: 100 })
    // snapshot para verificar que nada muda
    const before = JSON.stringify(store().data)
    const ok = commit(store, (s) =>
      s.recordSale({
        method: 'pix',
        items: [
          { productId: pid, qty: 60, price: 20 },
          { productId: pid, qty: 60, price: 20 },
        ],
      }),
    )
    expect(ok.ok).toBe(false)
    expect(store().data.sales).toHaveLength(0)
    expect(store().data.products.find((p) => p.id === pid)?.stock).toBe(100) // estoque intacto
    expect(JSON.stringify(store().data)).toBe(before) // nenhuma mutação parcial
    unmount()
  })

  test('produtos repetidos válidos são consolidados e a venda é registrada com estoque correto', () => {
    const { store, unmount } = renderStore()
    const pid = addProduct(store, { stock: 100, price: 20, cost: 10 })
    const ok = commit(store, (s) =>
      s.recordSale({
        method: 'pix',
        items: [
          { productId: pid, qty: 60, price: 20 },
          { productId: pid, qty: 30, price: 20 },
        ],
      }),
    )
    expect(ok.ok).toBe(true)
    const sale = store().data.sales[0]!
    expect(sale.items).toHaveLength(1) // consolidado
    expect(sale.items[0]!.qty).toBe(90)
    expect(sale.total).toBe(1800)
    expect(sale.cogs).toBe(900)
    expect(store().data.products.find((p) => p.id === pid)?.stock).toBe(10)
    unmount()
  })

  test('quantidade acima do estoque é rejeitada e preserva o carrinho (sem venda)', () => {
    const { store, unmount } = renderStore()
    const pid = addProduct(store, { stock: 1000000 })
    const ok = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2000000, price: 20 }] }))
    expect(ok.ok).toBe(false)
    expect(store().data.sales).toHaveLength(0)
    expect(store().data.products.find((p) => p.id === pid)?.stock).toBe(1000000)
    unmount()
  })
})

describe('proteção de mutações financeiras (FIN-03.2.1)', () => {
  test('updateAccount rejeita categoria incompatível com o tipo da conta', () => {
    const { store, unmount } = renderStore()
    const id = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'x', contactName: 'c', amount: 100, dueDate: '2026-12-01', category: 'Aluguel' }))
    const ok = commit(store, (s) => s.updateAccount(id, { category: 'Venda de mercadorias' })) // income em payable
    expect(ok).toBe(false)
    expect(store().data.accounts.find((a) => a.id === id)?.category).toBe('Aluguel')
    unmount()
  })

  test('updateAccount rejeita edição de conta de outro ambiente', () => {
    const { store, unmount } = renderStore()
    // Conta a pagar Testnet histórica (campo environment) — não editável a partir da Mainnet.
    commit(store, (s) => s.importData({ ...s.data, accounts: [{ id: 'a-t', kind: 'payable', description: 'x', contactName: 'c', amount: 100, dueDate: '2026-12-01', category: 'Aluguel', status: 'open', source: 'manual', environment: 'testnet' }] }))
    const ok = commit(store, (s) => s.updateAccount('a-t', { amount: 200 }))
    expect(ok).toBe(false)
    expect(store().data.accounts.find((a) => a.id === 'a-t')?.amount).toBe(100)
    unmount()
  })

  test('updateAccount não permite alterar o environment em edição comum', () => {
    const { store, unmount } = renderStore()
    const id = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'x', contactName: 'c', amount: 100, dueDate: '2026-12-01', category: 'Aluguel' }))
    const ok = commit(store, (s) => s.updateAccount(id, { environment: 'testnet' as never }))
    expect(ok).toBe(false)
    expect(store().data.accounts.find((a) => a.id === id)?.environment).toBe('mainnet')
    unmount()
  })

  test('updateAccount aceita edição válida dentro do mesmo ambiente', () => {
    const { store, unmount } = renderStore()
    const id = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'x', contactName: 'c', amount: 100, dueDate: '2026-12-01', category: 'Aluguel' }))
    const ok = commit(store, (s) => s.updateAccount(id, { amount: 150, category: 'Impostos' }))
    expect(ok).toBe(true)
    expect(store().data.accounts.find((a) => a.id === id)?.amount).toBe(150)
    unmount()
  })
})

describe('preços do PDV', () => {
  test('preço de atacado zero é válido, preço ausente ou inválido usa varejo', () => {
    expect(salePrice({ price: 14, wholesalePrice: 0 }, 'wholesale')).toEqual({ unitPrice: 0, retailFallback: false })
    for (const wholesalePrice of [undefined, -1, NaN, Infinity]) {
      expect(salePrice({ price: 14, wholesalePrice }, 'wholesale')).toEqual({ unitPrice: 14, retailFallback: true })
    }
    expect(salePrice({ price: 14 }, 'retail')).toEqual({ unitPrice: 14, retailFallback: false })
  })

  for (const method of ['pix', 'cartao', 'dinheiro', 'prazo', 'usdc'] as const) {
    test('preço registrado, estoque e cancelamento no atacado · ' + method, () => {
      const { store, unmount } = renderStore()
      const id = commit(store, s => s.addProduct(product({ price: 14, wholesalePrice: 12, cost: 8 })))
      const { unitPrice } = salePrice(store().data.products[0]!, 'wholesale')
      const items = [6, 4].map(qty => ({ productId: id, qty, price: unitPrice }))
      const shown = saleTotal(items, store().data.settings.currency)
      const result = commit(store, s => s.recordSale({ items, method }))
      if (!result.ok) throw new Error('venda recusada')
      const sale = store().data.sales[0]!
      expect(shown).toBe(120)
      expect(sale.total).toBe(shown)
      expect(sale.items).toEqual([{ productId: id, name: 'Produto', qty: 10, price: 12, cost: 8 }])
      expect(store().data.products[0]!.stock).toBe(90)
      expect(sale.total - sale.cogs).toBe(40)

      const posted = store().data.ledger.events.find(e => e.idempotencyKey === `sale:${sale.id}:recorded`)
      expect(posted).toMatchObject({ status: 'posted', amountMinor: '120000000', payload: { cogsMinor: '80000000' } })

      expect(commit(store, s => s.updateProduct(id, { price: 24, wholesalePrice: 20 }))).toBe(true)
      const saved = store().data.sales[0]!
      expect(saved).toEqual(sale)
      const note = new DOMParser().parseFromString(saleNote(saved, store().data.settings), 'text/html')
      const row = note.querySelector('table:not(.meta) tbody tr')!
      expect(row.querySelectorAll('td')[2]!.textContent).toBe(money(12))
      expect(row.querySelectorAll('td')[3]!.textContent).toBe(money(120))

      const deferred = method === 'prazo' || method === 'usdc'
      const account = store().data.accounts.find(a => a.id === result.accountId)
      if (deferred) expect(account).toMatchObject({ amount: 120, kind: 'receivable', sourceId: sale.id })
      else expect(store().data.entries.find(e => e.sourceId === sale.id)).toMatchObject({ type: 'in', amount: 120 })
      commit(store, s => s.cancelSale(sale.id))
      expect(store().data.products[0]!.stock).toBe(100)
      expect(store().data.accounts.some(a => a.sourceId === sale.id)).toBe(false)
      const refunds = store().data.entries.filter(e => e.sourceId === sale.id && e.type === 'out')
      expect(refunds.map(e => e.amount)).toEqual(deferred ? [] : [120])
      unmount()
    })
  }

  test('backup v1 sem preço de atacado mantém a venda antiga e o varejo usa o custo médio do recebimento', () => {
    const { store, unmount } = renderStore()
    const legacy = { id: 'antiga', method: 'pix', date: '2026-01-10', customerName: 'Cliente',
      items: [{ productId: 'p1', name: 'Produto', qty: 1, price: 11, cost: 4 }], total: 11, cogs: 4 }
    const backup = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: {
      products: [{ ...product({ price: 14, cost: 5, stock: 10 }), id: 'p1', costCurrency: 'BRL', environment: 'mainnet' }],
      sales: [legacy], settings: { currency: 'BRL' },
    } }))
    if (!backup.ok) throw new Error(backup.error)
    commit(store, s => s.importData(backup.data))
    expect(commit(store, s => s.recordPurchase({ paidNow: false, awaitReceipt: true, dueDate: '2027-01-10',
      items: [{ productId: 'p1', qty: 10, cost: 9 }] }))).toBe(true)
    const shipment = store().data.shipments[0]!
    expect(store().data.products[0]!.stock).toBe(10)
    expect(commit(store, s => s.receiveShipmentGoods(shipment.id, {
      lines: [{ itemId: shipment.items[0]!.id, receivedQty: 10, damagedQty: 0 }], notes: '',
    })).ok).toBe(true)
    const received = store().data.products[0]!
    expect(received).toMatchObject({ cost: 7, stock: 20, price: 14 })
    const { unitPrice } = salePrice(received, 'retail')
    const items = [{ productId: received.id, qty: 10, price: unitPrice }]
    expect(commit(store, s => s.recordSale({ items, method: 'pix' })).ok).toBe(true)
    expect(store().data.sales[0]).toMatchObject({ total: 140, cogs: 70, items: [{ qty: 10, cost: 7, price: 14 }] })
    expect(store().data.sales[1]).toEqual(legacy)
    unmount()
  })

  test('o total é arredondado no agregado da moeda e distingue zero de valor irrepresentável', () => {
    const lines = [{ qty: 1, price: 0.005 }, { qty: 1, price: 0.005 }]
    expect(saleTotal(lines, 'BRL')).toBe(0.01)
    const tiny = [{ qty: 1, price: 0.0000001 }]
    expect(saleTotal(tiny, 'USDC')).toBeNull()
    expect(saleTotal([{ qty: 10, price: 0 }], 'USDC')).toBe(0)
  })

  test('o comprovante conserva a precisão de USDC da venda', () => {
    const { store, unmount } = renderStore()
    const id = commit(store, s => s.addProduct(product({ wholesalePrice: 1.000001 })))
    const { unitPrice } = salePrice(store().data.products[0]!, 'wholesale')
    const items = [{ productId: id, qty: 3, price: unitPrice }]
    expect(commit(store, s => s.recordSale({ items, method: 'usdc' })).ok).toBe(true)
    const sale = store().data.sales[0]!
    const note = new DOMParser().parseFromString(saleNote(sale, store().data.settings), 'text/html')
    expect(sale.total).toBe(3.000003)
    expect(note.querySelector('.summary .sub .num')?.textContent).toBe(money(sale.total))
    expect(note.querySelector('.summary .grand .num')?.textContent).toBe(money(sale.total))
    unmount()
  })
})

test('os subtotais distribuem as frações na ordem da venda, com a precisão de cada moeda', () => {
  const items = [0.004, 0.004, 0, 0.004, 1.235].map(price => ({ qty: 1, price }))
  for (const currency of ['BRL', 'USD', 'EUR'] as const) {
    const amounts = saleBreakdown(items, currency)
    expect(amounts).toEqual({ total: 1.25, subtotals: [0n, 1n, 0n, 0n, 124n] })
    expect(amounts?.total).toBe(saleTotal(items, currency))
  }

  const micros = [0.0000005, 0, 0.0000005].map(price => ({ qty: 1, price }))
  expect(saleBreakdown(micros, 'USDC')).toEqual({ total: 0.000001, subtotals: [1n, 0n, 0n] })
  expect(saleBreakdown(micros.slice(0, 1), 'USDC')).toBeNull()
  expect(saleBreakdown([], 'BRL')).toEqual({ total: 0, subtotals: [] })
})

test('o comprovante sinaliza uma venda legada com soma irrepresentável em USDC', () => {
  const { store, unmount } = renderStore()
  const html = saleNote({
    id: 'antiga', date: '2026-01-01', method: 'pix', customerName: 'Cliente',
    items: [{ productId: 'a', name: 'A', qty: 1, price: 0.0000005, cost: 0 }],
    total: 0.000003, cogs: 0,
  }, store().data.settings)
  const note = new DOMParser().parseFromString(html, 'text/html')
  expect(note.querySelector('.summary .sub .num')?.textContent).toBe('—')
  expect(note.querySelector('.summary .grand .num')?.textContent).toBe(money(0.000003))
  expect(note.querySelector('.divergence')).not.toBeNull()
  unmount()
})

describe('vendas de serviços', () => {
  test('receita de serviços recebe os mesmos centavos do comprovante em uma venda mista', () => {
    const line = { name: 'Item', qty: 1, price: 0.335, cost: 0 }
    const service = { ...line, serviceId: 's' }
    const product = { ...line, productId: 'p' }
    expect(serviceRevenueMinor([product, service], 0.67, 'BRL')).toBe(33n)
    expect(serviceRevenueMinor([service, product], 0.67, 'BRL')).toBe(34n)
    expect(serviceRevenueMinor([product, service], 0.68, 'BRL')).toBeNull()
  })

  test('serviço a prazo gera conta a receber sem estoque e preserva o comprovante após editar o catálogo', () => {
    const { store, unmount } = renderStore()
    try {
      commit(store, s => s.updateSettings({ currency: 'BRL' }))
      const service = { name: 'Corte', price: 60, durationMinutes: 30, active: true }
      expect(commit(store, s => s.saveService(service))).toBe(true)
      const { id } = store().data.services[0]!
      const before = store().data
      const result = commit(store, s => s.recordSale({
        method: 'prazo', dueDate: '2027-01-15', intentId: 'service-credit',
        items: [{ serviceId: id, qty: 1, price: 60 }],
      }))
      expect(result.ok).toBe(true)
      const sale = store().data.sales[0]!
      expect(sale).toMatchObject({ total: 60, cogs: 0, items: [{ serviceId: id, name: 'Corte', price: 60 }] })
      expect(store().data.accounts[0]).toMatchObject({ kind: 'receivable', amount: 60, sourceId: sale.id, dueDate: '2027-01-15' })
      expect(store().data.products).toEqual(before.products)
      expect(store().data.moves).toEqual(before.moves)
      const event = store().data.ledger.events.find(e => e.idempotencyKey === `sale:${sale.id}:recorded`)!
      expect(event).toMatchObject({ status: 'posted', currency: 'BRL', amountMinor: '6000', payload: { serviceMinor: '6000' } })
      const journal = store().data.ledger.journal.find(j => j.id === event.journalEntryId)!
      expect(journal.lines.map(line => [line.accountCode, line.side, line.amountMinor])).toEqual([
        ['1100', 'debit', '6000'], ['4100', 'credit', '6000'],
      ])
      expect(buildReconciliation(store().data).find(item => item.key === `sale:${sale.id}`)).toMatchObject({ state: 'matched' })
      expect(commit(store, s => s.saveService({ ...service, name: 'Novo corte', price: 75, active: false }, id))).toBe(true)
      expect(saleNote(store().data.sales[0]!, store().data.settings)).toContain('>Corte</td>')
      expect(commit(store, s => s.recordSale({ method: 'pix', items: [{ serviceId: id, qty: 1, price: 75 }] }))).toEqual({ ok: false })
      commit(store, s => s.cancelSale(sale.id))
      expect(store().data.accounts).toEqual(before.accounts)
      expect(store().data.moves).toEqual(before.moves)
    } finally {
      unmount()
    }
  })

  test('venda mista registra um único valor e restaura apenas o produto no cancelamento', () => {
    const { store, unmount } = renderStore()
    try {
      commit(store, s => s.updateSettings({ currency: 'BRL' }))
      const productId = commit(store, s => s.addProduct(product({ price: 35, stock: 4 })))
      commit(store, s => s.saveService({ name: 'Corte', price: 60, active: true }))
      const serviceId = store().data.services[0]!.id
      const sale = commit(store, s => s.recordSale({
        method: 'pix', intentId: 'mixed',
        items: [{ serviceId, qty: 1, price: 60 }, { productId, qty: 1, price: 35 }],
      }))
      if (!sale.ok) throw new Error('Venda mista não registrada')
      expect(store().data.sales[0]).toMatchObject({ total: 95, cogs: 10 })
      expect(store().data.entries[0]).toMatchObject({ type: 'in', amount: 95, sourceId: sale.saleId })
      expect(store().data.products[0]?.stock).toBe(3)
      const ledger = store().data.ledger
      const event = ledger.events.find(e => e.idempotencyKey === `sale:${sale.saleId}:recorded`)!
      const journal = ledger.journal.find(j => j.id === event.journalEntryId)!
      expect(journal.lines.map(line => [line.accountCode, line.side, line.amountMinor])).toEqual([
        ['1000', 'debit', '9500'], ['4000', 'credit', '3500'], ['4100', 'credit', '6000'],
        ['5000', 'debit', '1000'], ['1200', 'credit', '1000'],
      ])
      expect(buildReconciliation(store().data).find(item => item.key === `sale:${sale.saleId}`)).toMatchObject({ state: 'matched' })
      commit(store, s => s.cancelSale(sale.saleId))
      expect(store().data.ledger.journal.some(j => j.reversalOf === journal.id)).toBe(true)
      expect(store().data.products[0]?.stock).toBe(4)
      expect(store().data.moves.slice(0, 2).map(({ productId: id, kind }) => [id, kind])).toEqual([[productId, 'in'], [productId, 'out']])
      expect(store().data.entries[0]).toMatchObject({ type: 'out', amount: 95, sourceId: sale.saleId })
    } finally {
      unmount()
    }
  })

  test('catálogo persiste e backups antigos recebem uma lista vazia de serviços', () => {
    const initial = renderStore()
    commit(initial.store, s => s.saveService({ name: 'Reparo', price: 100, active: true }))
    initial.unmount()
    const reopened = renderStore()
    try {
      const { services, ...legacy } = reopened.store().data
      expect(services).toMatchObject([{ name: 'Reparo', price: 100, environment: 'mainnet' }])
      const parse = (data: unknown) => parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data }))
      expect(parse(legacy)).toMatchObject({ ok: true, data: { services: [] } })
      expect(parse({ ...legacy, services })).toMatchObject({ ok: true, data: { services } })
    } finally {
      reopened.unmount()
    }
  })
})

test('agenda bloqueia sobreposição e só registra receita uma vez ao vender o atendimento', () => {
  const initial = renderStore()
  let unmount = initial.unmount
  try {
    const { store } = initial
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    const customer = commit(store, s => s.addContact({
      kind: 'customer', name: 'Ana', doc: '', email: '', phone: '', wallet: '',
    }))
    if (!customer.ok) throw new Error(customer.message)
    commit(store, s => s.saveService({ name: 'Corte', price: 60, durationMinutes: 30, active: true }))
    const serviceId = store().data.services[0]!.id
    const booking = { customerId: customer.id, serviceId, startsAt: '2027-02-17T10:00', durationMinutes: 30 }
    const before = store().data
    expect(commit(store, s => s.saveAppointment(booking))).toBe('ok')
    const first = store().data.appointments[0]!.id
    expect(commit(store, s => s.saveAppointment({ ...booking, startsAt: '2027-02-17T10:29' }))).toBe('conflict')
    expect(commit(store, s => s.saveAppointment({ ...booking, startsAt: '2027-02-30T10:30' }))).toBe('invalid')
    expect(commit(store, s => s.saveAppointment({ ...booking, startsAt: '2027-02-17T10:30' }))).toBe('ok')
    const second = store().data.appointments[1]!.id
    expect(commit(store, s => s.saveAppointment({ ...booking, startsAt: '2027-02-17T10:15' }, second))).toBe('conflict')
    expect(commit(store, s => s.closeAppointment(second, 'canceled'))).toBe(true)
    expect(commit(store, s => s.saveAppointment({ ...booking, startsAt: '2027-02-17T10:15' }, first))).toBe('ok')
    const sale = { appointmentId: first, customerId: customer.id, method: 'pix' as const, items: [{ serviceId, qty: 1, price: 60 }] }
    expect(commit(store, s => s.recordSale(sale))).toEqual({ ok: false })
    expect(commit(store, s => s.closeAppointment(first, 'completed'))).toBe(true)
    expect(store().data.entries).toEqual(before.entries)
    expect(store().data.accounts).toEqual(before.accounts)
    expect(store().data.ledger.journal).toEqual(before.ledger.journal)
    expect(commit(store, s => s.recordSale({ ...sale, customerId: undefined }))).toEqual({ ok: false })
    expect(commit(store, s => s.recordSale({ ...sale, items: [] }))).toEqual({ ok: false })
    const data = store().data
    commit(store, s => s.importData({ ...data, appointments: [
      ...data.appointments, { ...data.appointments[0]!, id: 'archived', environment: 'testnet' },
    ] }))
    expect(commit(store, s => s.recordSale({ ...sale, appointmentId: 'archived' }))).toEqual({ ok: false })
    const result = commit(store, s => s.recordSale(sale))
    if (!result.ok) throw new Error('Venda de atendimento não registrada')
    unmount()
    const reloaded = renderStore()
    unmount = reloaded.unmount
    expect(reloaded.store().data.appointments[0]).toMatchObject({ status: 'completed', saleId: result.saleId })
    expect(commit(reloaded.store, s => s.recordSale({ ...sale, intentId: 'new-attempt' }))).toEqual({ ok: false })
    expect(reloaded.store().data.sales).toHaveLength(1)
    expect(reloaded.store().data.sales[0]).toMatchObject({ appointmentId: first, total: 60 })
    expect(reloaded.store().data.moves).toEqual(before.moves)
    expect(reloaded.store().data.ledger.events.filter(e => e.type === 'sale.recorded')).toHaveLength(1)
  } finally {
    unmount()
  }
})

test('ordem de serviço cobra uma vez pelo orçamento aprovado, mesmo após alterar o catálogo', () => {
  const initial = renderStore()
  let unmount = initial.unmount
  try {
    const { store } = initial
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    const customer = commit(store, s => s.addContact({
      kind: 'customer', name: 'Ana', doc: '', email: '', phone: '', wallet: '',
    }))
    if (!customer.ok) throw new Error(customer.message)
    const productId = commit(store, s => s.addProduct(product({ name: 'Peça', price: 55, stock: 4 })))
    const service = { name: 'Reparo', price: 140, active: true }
    commit(store, s => s.saveService(service))
    const serviceId = store().data.services[0]!.id
    const input = { customerId: customer.id, description: 'Reparo com troca de peça', items: [
      { serviceId, name: 'Reparo', qty: 1, price: 120 }, { productId, name: 'Peça', qty: 1, price: 45 },
    ] }
    const before = store().data
    expect(commit(store, s => s.saveWorkOrder(input))).toBe(true)
    const order = store().data.workOrders[0]!
    expect(order).toMatchObject({ total: 165, currency: 'BRL', status: 'draft' })
    const pay = { workOrderId: order.id, customerId: customer.id, method: 'prazo' as const,
      items: [{ serviceId, qty: 1, price: 1 }] }
    expect(commit(store, s => s.recordSale(pay))).toEqual({ ok: false })
    expect(commit(store, s => s.moveWorkOrder(order.id, 'completed'))).toBe(false)
    expect(commit(store, s => s.moveWorkOrder(order.id, 'approved'))).toBe(true)
    expect(commit(store, s => s.saveWorkOrder(input, order.id))).toBe(false)
    expect(commit(store, s => s.moveWorkOrder(order.id, 'in_progress'))).toBe(true)
    expect(commit(store, s => s.moveWorkOrder(order.id, 'completed'))).toBe(true)
    expect(store().data.entries).toEqual(before.entries)
    expect(store().data.moves).toEqual(before.moves)
    expect(store().data.ledger.journal).toEqual(before.ledger.journal)
    expect(commit(store, s => s.saveService({ ...service, name: 'Outro nome', price: 180, active: false }, serviceId))).toBe(true)
    commit(store, s => s.updateSettings({ currency: 'USDC' }))
    expect(commit(store, s => s.recordSale(pay))).toEqual({ ok: false })
    commit(store, s => s.updateSettings({ currency: 'BRL' }))
    const sale = commit(store, s => s.recordSale(pay))
    if (!sale.ok) throw new Error('Ordem não cobrada')
    expect(store().data.sales[0]).toMatchObject({ workOrderId: order.id, total: 165, items: input.items })
    expect(store().data.accounts[0]).toMatchObject({ amount: 165, sourceId: sale.saleId })
    expect(store().data.products[0]?.stock).toBe(3)
    const event = store().data.ledger.events.find(row => row.source.recordId === sale.saleId && row.type === 'sale.recorded')
    expect(event).toMatchObject({ status: 'posted', currency: 'BRL', payload: { serviceMinor: '12000' } })
    unmount()
    const reopened = renderStore()
    unmount = reopened.unmount
    expect(reopened.store().data.workOrders[0]).toMatchObject({ saleId: sale.saleId })
    expect(commit(reopened.store, s => s.recordSale(pay))).toEqual({ ok: false })
    expect(reopened.store().data.sales).toHaveLength(1)
  } finally {
    unmount()
  }
})
