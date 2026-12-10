import { fromNumber, merchandiseBreakdown, merchandiseValue } from './accounting/money'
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

export function saleCostBreakdown(items: readonly SaleItem[], currency: CurrencyCode) {
  return merchandiseBreakdown(items.map(item => ({ quantity: item.qty, unitValue: item.cost })), currency, true)
}

/** Usa a mesma distribuição de centavos do comprovante, sem arredondar por tipo de item. */
export function serviceRevenueMinor(items: readonly SaleItem[], total: number, currency: CurrencyCode): bigint | null {
  if (!items.some(item => item.serviceId !== undefined)) return 0n
  const breakdown = saleBreakdown(items, currency)
  if (!breakdown || breakdown.total !== total || fromNumber(total, currency) === null) return null
  return items.reduce((sum, item, index) => item.serviceId !== undefined ? sum + breakdown.subtotals[index] : sum, 0n)
}
