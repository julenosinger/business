import { merchandiseBreakdown, merchandiseValue } from './accounting/money'
import type { CurrencyCode, Product, SaleItem } from './types'

export type SalePriceMode = 'retail' | 'wholesale'

export function salePrice(product: Pick<Product, 'price' | 'wholesalePrice'>, mode: SalePriceMode) {
  const wholesale = product.wholesalePrice
  if (mode === 'wholesale' && wholesale !== undefined && Number.isFinite(wholesale) && wholesale >= 0) {
    return { unitPrice: wholesale, retailFallback: false }
  }
  return { unitPrice: product.price, retailFallback: mode === 'wholesale' }
}

type PricedItem = Pick<SaleItem, 'qty' | 'price'>

function merchandiseLine(item: PricedItem) {
  return { quantity: item.qty, unitValue: item.price }
}

export function saleTotal(items: readonly PricedItem[], currency: CurrencyCode) {
  return merchandiseValue(items.map(merchandiseLine), currency)
}

export function saleBreakdown(items: readonly PricedItem[], currency: CurrencyCode) {
  return merchandiseBreakdown(items.map(merchandiseLine), currency)
}
