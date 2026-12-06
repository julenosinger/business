import { merchandiseValue } from './accounting/money'
import type { CurrencyCode, Product, SaleItem } from './types'

export type SalePriceMode = 'retail' | 'wholesale'

export function salePrice(product: Pick<Product, 'price' | 'wholesalePrice'>, mode: SalePriceMode) {
  const wholesale = product.wholesalePrice
  if (mode === 'wholesale' && wholesale !== undefined && Number.isFinite(wholesale) && wholesale >= 0) {
    return { unitPrice: wholesale, retailFallback: false }
  }
  return { unitPrice: product.price, retailFallback: mode === 'wholesale' }
}

export function saleTotal(items: readonly Pick<SaleItem, 'qty' | 'price'>[], currency: CurrencyCode) {
  return merchandiseValue(items.map(item => ({ quantity: item.qty, unitValue: item.price })), currency)
}
