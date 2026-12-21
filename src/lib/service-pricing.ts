import { formatCurrency } from './format'
import { t } from './i18n'
import type { CatalogService, CurrencyCode } from './types'

export function flexible(s: CatalogService) {
  return s.pricing === 'quote' || s.pricing === 'starting'
}

export function catalogPrice(s: CatalogService, currency: CurrencyCode) {
  if (s.pricing === 'quote') return t('Sob orçamento', 'By quotation')
  if (s.price === undefined) return t('Confira o preço', 'Check price')
  const price = formatCurrency(s.price, s.currency ?? currency, 20)
  return s.pricing === 'starting' ? t('A partir de ', 'Starting at ') + price : price
}
