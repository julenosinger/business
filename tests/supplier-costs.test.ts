import { expect, test } from 'bun:test'
import { purchaseCostTier } from '../src/lib/supplier-costs'
import type { Product, SupplierCostTable } from '../src/lib/types'

test('seleciona o maior mínimo aplicável na unidade, moeda e ambiente do produto', () => {
  const product: Product = { id: 'p', environment: 'mainnet', unit: 'kg', name: 'Produto', sku: 'P', category: 'G', cost: 9, price: 16, stock: 2, minStock: 0 }
  const table: SupplierCostTable = { productId: 'p', supplierId: 's', environment: 'mainnet', unit: 'kg', currency: 'BRL',
    tiers: [{ minQty: 24, unitCost: 7 }, { minQty: 30.5, unitCost: 0 }, { minQty: 1, unitCost: 8 }] }
  for (const [qty, cost] of [[0.5, undefined], [1, 8], [23.99, 8], [24, 7], [30.49, 7], [30.5, 0], [100, 0], [NaN, undefined]] as const) {
    expect(purchaseCostTier(table, product, 'BRL', qty)?.unitCost).toBe(cost)
  }
  expect(purchaseCostTier(undefined, product, 'BRL', 24)).toBeUndefined()
  expect(purchaseCostTier(table, product, 'USD', 24)).toBeUndefined()
  expect(purchaseCostTier(table, { ...product, unit: 'cx' }, 'BRL', 24)).toBeUndefined()
  expect(purchaseCostTier(table, { ...product, environment: 'testnet' }, 'BRL', 24)).toBeUndefined()
})
