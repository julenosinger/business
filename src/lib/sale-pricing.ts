import { fromNumber, merchandiseBreakdown, parseMinor, toDisplayNumber } from './accounting/money'
import type { CurrencyCode, Product, SaleItem } from './types'

export type SalePriceMode = 'retail' | 'wholesale'

export function salePrice(product: Pick<Product, 'price' | 'wholesalePrice'>, mode: SalePriceMode) {
  const wholesale = product.wholesalePrice
  if (mode === 'wholesale' && wholesale !== undefined && Number.isFinite(wholesale) && wholesale >= 0) {
    return { unitPrice: wholesale, retailFallback: false }
  }
  return { unitPrice: product.price, retailFallback: mode === 'wholesale' }
}

/** A fixed discount applies once per line, including when the quantity exceeds one. */
type PricedItem = Pick<SaleItem, 'qty' | 'price' | 'discount'>

export function exactAmount(text: string, currency: CurrencyCode) {
  const minor = parseMinor(text.trim().replace(',', '.'), currency)
  if (minor === null || minor < 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) return NaN
  const n = toDisplayNumber(minor, currency)
  return parseMinor(String(n), currency) === minor ? n : NaN
}

function merchandiseLine(item: PricedItem) {
  return { quantity: item.qty, unitValue: item.price }
}

export function saleTotal(items: readonly PricedItem[], currency: CurrencyCode) {
  return saleBreakdown(items, currency)?.total ?? null
}

export function saleBreakdown(items: readonly PricedItem[], currency: CurrencyCode) {
  const gross = merchandiseBreakdown(items.map(merchandiseLine), currency)
  if (!gross || items.every((i) => i.discount === undefined)) return gross
  const subtotals: bigint[] = []
  for (const [index, item] of items.entries()) {
    const discount = parseMinor(String(item.discount ?? 0), currency)
    if (discount === null || discount < 0n || discount > gross.subtotals[index]) return null
    subtotals.push(gross.subtotals[index] - discount)
  }
  const net = subtotals.reduce((s, v) => s + v, 0n)
  const total = toDisplayNumber(net, currency)
  return fromNumber(total, currency) === net ? { total, subtotals } : null
}

export function saleCostBreakdown(items: readonly SaleItem[], currency: CurrencyCode) {
  return merchandiseBreakdown(
    items.map((item) => ({ quantity: item.qty, unitValue: item.cost })),
    currency,
    true,
  )
}

/** Usa a mesma distribuição de centavos do comprovante, sem arredondar por tipo de item. */
export function serviceRevenueMinor(items: readonly SaleItem[], total: number, currency: CurrencyCode): bigint | null {
  if (!items.some((item) => item.serviceId !== undefined)) return 0n
  const breakdown = saleBreakdown(items, currency)
  if (!breakdown || breakdown.total !== total || fromNumber(total, currency) === null) return null
  return items.reduce((sum, item, index) => (item.serviceId !== undefined ? sum + breakdown.subtotals[index] : sum), 0n)
}
