import { businessDate } from './business-date'
import { isValidIso } from './dates'
import { parseRate } from './accounting/money'
import type { StoredFxRate } from './accounting/types'
import type { CurrencyCode } from './types'

export function documentedRate(rates: StoredFxRate[], from: CurrencyCode, target: CurrencyCode, date: string, zone: string):
  { rate: StoredFxRate; issue?: never } | { issue: 'missing_rate' | 'invalid_rate'; rate?: StoredFxRate } {
  const pair = rates.filter((r) => r.from === from && r.to === target)
  if (!isValidIso(date)) return { issue: 'invalid_rate' }
  const candidates = pair.filter((r) => Number.isFinite(Date.parse(r.at)) && businessDate(r.at, zone) <= date)
  candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const rate = candidates[0]
  if (!rate)
    return {
      issue: pair.some((r) => !Number.isFinite(Date.parse(r.at))) ? 'invalid_rate' : 'missing_rate',
    }
  const ambiguous = candidates.some((r) => Date.parse(r.at) === Date.parse(rate.at) && r.rate !== rate.rate)
  if (ambiguous || typeof rate.rate !== 'string' || typeof rate.source !== 'string' || !rate.source.trim() || !parseRate(rate.rate))
    return { rate, issue: 'invalid_rate' }
  return { rate }
}
