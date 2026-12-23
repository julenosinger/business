import { businessDate } from './business-date'
import { inventoryValue, weightedAverageFromValue } from './costing'
import { documentedRate } from './documented-rate'
import type { AppData, CurrencyCode, Product } from './types'

/** Older weighted averages cannot be assigned the currency of today's Settings.
 * Recover only an unambiguous documented opening without subsequent inbound stock. */
export function costCurrency(data: AppData, product: Product): CurrencyCode | null {
  if (product.costCurrency !== undefined) return product.costCurrency
  const inbound = data.moves.filter(m => m.productId === product.id && m.environment === product.environment && m.kind !== 'out')
  const opening = inbound[0]
  if (inbound.length !== 1 || !opening) return null
  if (opening.openingOrigin === 'opening' && Number(opening.openingUnitCost) === product.cost && opening.openingCurrency) return opening.openingCurrency
  const documented = data.ledger.events.filter(e => e.orgId === data.ledger.orgId && e.environment === product.environment &&
    e.idempotencyKey === 'inventory:' + product.id + ':opening' && e.status === 'posted' &&
    e.payload.stockMoveId === opening.id && e.payload.productId === product.id && typeof e.payload.unitCost === 'string' &&
    Number(e.payload.unitCost) === product.cost && typeof e.payload.document === 'string' && e.payload.document.trim() &&
    data.ledger.journal.some(j => j.id === e.journalEntryId && j.orgId === e.orgId && j.environment === e.environment && j.eventId === e.id && j.currency === e.currency) &&
    !data.ledger.journal.some(j => j.reversalOf === e.journalEntryId))
  return documented.length === 1 ? documented[0].currency : null
}

/** Multiply decimal unit values before the existing merchandise aggregation rounds them.
 * Return null when the result cannot round-trip through the ERP's numeric unit-cost field. */
function scaleUnit(value: number, rate: string): number | null {
  function parts(decimal: string) {
    const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(decimal)
    if (!match) return null
    return { n: BigInt(match[1] + (match[2] ?? '')), exponent: Number(match[3] ?? 0) - (match[2]?.length ?? 0) }
  }
  const a = parts(String(value)), b = parts(rate)
  if (!a || !b) return null
  const n = a.n * b.n, exponent = a.exponent + b.exponent
  const number = Number(n.toString() + 'e' + exponent)
  const back = parts(String(number))
  if (!back) return null
  const base = Math.min(exponent, back.exponent)
  return n * 10n ** BigInt(exponent - base) === back.n * 10n ** BigInt(back.exponent - base) ? number : null
}

export function costInCurrency(data: AppData, product: Product, currency: CurrencyCode, date: string) {
  const from = costCurrency(data, product)
  if (!from) return null
  if (from === currency) return { unit: product.cost, from }
  const line = documentedRate(data.ledger.fxRates, from, currency, date, data.settings.accountingTimeZone ?? 'UTC')
  if (!line.rate || line.issue) return null
  const unit = scaleUnit(product.cost, line.rate.rate)
  return unit === null ? null : { unit, from, fxId: line.rate.id }
}

export function inventoryInReportingCurrency(data: AppData, products: Product[], date = businessDate(new Date(), data.settings.accountingTimeZone)) {
  const valued = []
  for (const p of products) {
    if (p.stock === 0) continue
    const cost = costInCurrency(data, p, data.settings.currency, date)
    if (!cost) return NaN
    valued.push({ ...p, cost: cost.unit })
  }
  return inventoryValue(valued, data.settings.currency)
}

/** New receipts keep the existing moving-average basis. An unresolved denominator remains
 * explicit until documented review. Empty stock starts a fresh, evidenced basis. */
export function addAcquisition(data: AppData, p: Product, qty: number, value: number, currency: CurrencyCode | null, date: string, excessQty = 0) {
  const basis = p.stock > 0 ? costCurrency(data, p) : currency
  const unresolved = {cost: p.cost, costCurrency: null}
  if (!basis || !currency) return unresolved
  if (basis !== currency) {
    const quote = documentedRate(data.ledger.fxRates, currency, basis, date, data.settings.accountingTimeZone ?? 'UTC')
    const converted = quote.rate && !quote.issue ? scaleUnit(value, quote.rate.rate) : null
    if (converted === null) return unresolved
    value = converted
  }
  return { cost: weightedAverageFromValue(p.stock, p.cost, qty, value + excessQty * p.cost), costCurrency: basis }
}
