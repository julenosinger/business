import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'
import type { ToolInput } from '../src/lib/business-tools'

GlobalRegistrator.register()
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { currentScope } = await import('../src/lib/ai-profile')
const { scopes } = await import('../src/lib/ai-contract')
const { snapshotReport } = await import('../src/lib/business-snapshot')

test('ERP and Copilot agree with posted sale currencies and the documented rate for the period', () => {
  let store!: Store
  function Capture() {
    store = useStore()
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    React.act(() => root.render(<StoreProvider><Capture /></StoreProvider>))
    for (const currency of ['USDC', 'BRL'] as const) {
      React.act(() => store.updateSettings({ currency }))
      React.act(() => store.addProduct({
        sku: currency, name: currency, category: 'fixture', unit: 'ea', cost: 0, price: 10, stock: 1, minStock: 0,
      }))
      const product = store.data.products.find(p => p.sku === currency)!
      React.act(() => {
        expect(store.recordSale({ items: [{ productId: product.id, qty: 1, price: 10 }], method: 'prazo' }).ok).toBe(true)
      })
    }
    const date = store.data.sales[0]!.date
    const period = { from: date, to: date, label: 'Fixture' }
    const source = store.data.ledger.events.filter(e => e.type === 'sale.recorded')
    expect(source.map(e => [e.currency, e.amountMinor]).sort()).toEqual([['BRL', '1000'], ['USDC', '10000000']])
    React.act(() => {
      expect(store.recordLedgerFxRate({ from: 'USDC', to: 'BRL', rate: '5', source: 'Fixture', at: date + 'T00:00:00Z' }).ok).toBe(true)
    })
    const data = store.data
    const workspace = currentScope(data)
    const revenueMinor = (tool: 'sales' | 'intelligence' | 'executive') => {
      const input: ToolInput = {
        version: 1, id: 'synthetic', org: data.ledger.orgId, workspace, agent: 'template:' + tool,
        tool, currency: 'BRL', from: date, to: date,
      }
      return snapshotReport(data, input, workspace, scopes[tool]).rows.find(r => r.key === 'revenue')?.value
    }
    expect({
      erpBrl: treasuryReportKpis(data, 'mainnet', period).revenue,
      salesCentavos: revenueMinor('sales'),
      intelligenceCentavos: revenueMinor('intelligence'),
      executiveCentavos: revenueMinor('executive'),
    }).toEqual({ erpBrl: 60, salesCentavos: '6000', intelligenceCentavos: '6000', executiveCentavos: '6000' })
  } finally {
    React.act(() => root.unmount())
  }
})
