import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

GlobalRegistrator.register()
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')

function openStore() {
  let store!: Store
  function Capture() { store = useStore(); return null }
  const root = createRoot(document.createElement('div'))
  React.act(() => root.render(<StoreProvider><Capture /></StoreProvider>))
  return { read: () => store, close: () => React.act(() => root.unmount()) }
}

test('each sale acknowledged to a concurrent register has a durable sale, stock deduction and journal', () => {
  const first = openStore()
  let productId = ''
  React.act(() => {
    productId = first.read().addProduct({ sku: 'TABS', name: 'Synthetic stock', category: 'Fixture', unit: 'ea', cost: 1, price: 2, stock: 2, minStock: 0 })
  })
  const second = openStore()
  const accepted: string[] = []
  try {
    React.act(() => {
      for (const [i, tab] of [first, second].entries()) {
        const intentId = 'register-' + i
        if (tab.read().recordSale({ method: 'prazo', intentId, items: [{ productId, qty: 1, price: 2 }] }).ok) accepted.push(intentId)
      }
    })
  } finally {
    first.close()
    second.close()
  }
  const restored = openStore()
  try {
    const data = restored.read().data
    expect(accepted.length).toBeGreaterThan(0)
    expect({
      sales: data.sales.filter(s => accepted.includes(s.intentId ?? '')).map(s => s.intentId).sort(),
      remaining: data.products.find(p => p.id === productId)?.stock,
      journals: data.ledger.events.filter(e => e.type === 'sale.recorded' && e.status === 'posted').length,
      receivables: data.accounts.filter(a => a.source === 'sale').length,
    }).toEqual({sales: accepted.sort(), remaining: 2 - accepted.length, journals: accepted.length, receivables: accepted.length})
  } finally {
    restored.close()
  }
})
