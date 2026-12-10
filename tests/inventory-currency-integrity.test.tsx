import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

GlobalRegistrator.register()
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { stockValue } = await import('../src/lib/selectors')

test('documented opening inventory retains its currency in valuation and a later BRL sale', () => {
  let store!: Store
  function Capture() {
    store = useStore()
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    React.act(() => root.render(<StoreProvider><Capture /></StoreProvider>))
    React.act(() => store.updateSettings({ currency: 'USDC' }))
    let productId = ''
    React.act(() => {
      productId = store.addProduct({ sku: 'COST-FX', name: 'FX fixture', category: 'Fixture', unit: 'ea', cost: 0.1, price: 1, stock: 100, minStock: 0 }, true, 'Synthetic opening inventory')
    })
    const opening = store.data.moves.find(move => move.productId === productId)!
    expect([opening.openingCurrency, opening.openingUnitCost]).toEqual(['USDC', '0.1'])
    React.act(() => {
      expect(store.recordLedgerFxRate({ from: 'USDC', to: 'BRL', rate: '5', source: 'Documented fixture', at: opening.date + 'T00:00:00Z' }).ok).toBe(true)
    })
    React.act(() => store.updateSettings({ currency: 'BRL' }))
    const openingValueBrl = stockValue(store.data)
    React.act(() => {
      expect(store.recordSale({ method: 'prazo', items: [{ productId, qty: 2, price: 1 }] }).ok).toBe(true)
    })
    const sale = store.data.sales[0]!
    const event = store.data.ledger.events.find(row => row.type === 'sale.recorded' && row.idempotencyKey === `sale:${sale.id}:recorded`)!
    expect({
      units: store.data.products.find(p => p.id === productId)?.stock,
      openingValueBrl,
      closingValueBrl: stockValue(store.data),
      revenueBrl: sale.total,
      cogsBrl: sale.cogs,
      grossProfitBrl: sale.total - sale.cogs,
      journalCurrency: event.currency,
      journalCogsMinor: event.payload.cogsMinor,
      eventStatus: event.status,
    }).toEqual({
      units: 98, openingValueBrl: 50, closingValueBrl: 49, revenueBrl: 2, cogsBrl: 1,
      grossProfitBrl: 1, journalCurrency: 'BRL', journalCogsMinor: '100', eventStatus: 'posted',
    })
  } finally {
    React.act(() => root.unmount())
  }
})

test('legacy stock without a cost denomination can sell once and leaves COGS open for review after restore', async () => {
  const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
  const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
  let store!: Store
  function Capture() { store = useStore(); return null }
  const root = createRoot(document.createElement('div'))
  try {
    React.act(() => root.render(<StoreProvider><Capture /></StoreProvider>))
    const id = 'legacy-stock-without-evidence'
    React.act(() => store.importData({ ...store.data, settings: { ...store.data.settings, currency: 'BRL' },
      products: [{ id, sku: 'LEG', name: 'Legacy', category: 'Fixture', unit: 'ea', price: 2, cost: 0.1, stock: 100, minStock: 0, environment: 'mainnet' }],
    }))
    const order = { method: 'prazo' as const, intentId: 'unique-legacy-sale', items: [{ productId: id, qty: 2, price: 1 }] }
    React.act(() => { expect(store.recordSale(order).ok).toBe(true) })
    const captured = JSON.stringify(store.data)
    React.act(() => store.importData(JSON.parse(captured)))
    React.act(() => { expect(store.recordSale(order).ok).toBe(false) })
    const sale = store.data.sales.find(row => row.intentId === order.intentId)!
    const event = store.data.ledger.events.find(e => e.idempotencyKey === 'sale:' + sale.id + ':recorded')!
    const posted = store.data.ledger.journal.find(j => j.id === event.journalEntryId)!
    expect(store.data.products.find(p => p.id === id)?.stock).toBe(98)
    expect(sale).toMatchObject({ cogsStatus: 'pending_review', currency: 'BRL', total: 2 })
    expect(event.payload.cogsPending).toBe(true)
    expect(posted.lines.map(l => l.accountCode).sort()).toEqual(['1100','4000'])
    const kpis = treasuryReportKpis(store.data, 'mainnet', {from: sale.date,to: sale.date,label:'fixture'})
    expect(kpis.projections.cogs.completeMinor).toBeNull()
    expect(kpis.netMinor).toBeNull()
    expect(kpis.cogsIncomplete).toBe(true)
    expect(buildReconciliation(store.data).find(i => i.key === 'sale:' + sale.id + ':cogs')).toMatchObject({state:'review',reason:'sale_cogs_review'})
  } finally {
    React.act(() => root.unmount())
  }
})
