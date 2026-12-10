import { accountOutstanding, accountOutstandingMinor } from './account-balances'
// Projection only. A civil transaction date admits documented direct quotes effective by
// the end of that business day. The operator's current checkout rate is never used.
import type { Account, AppData, CurrencyCode, Entry, PurchaseRef, Sale } from './types'
import type { StoredFxRate } from './accounting/types'
import { isValidIso } from './dates'
import { businessDate } from './business-date'
import { fromNumber, fxConvert, SUPPORTED_CURRENCIES, toDisplayNumber } from './accounting/money'

type Reason = 'unknown_currency' | 'conflicting_currency' | 'missing_rate' | 'invalid_rate' | 'invalid_amount'
export interface Denomination {
  currency: CurrencyCode | null
  refs: string[]
  conflict?: boolean
}
export interface FxLine {
  id: string
  date: string
  source: Denomination
  amount: string
  minor: bigint | null
  converted: bigint | null
  rate?: StoredFxRate
  issue?: Reason
}
export interface Projection {
  currency: CurrencyCode
  partialMinor: bigint
  completeMinor: bigint | null
  breakdown: Partial<Record<CurrencyCode, bigint>>
  lines: FxLine[]
}
export const projection = (currency: CurrencyCode): Projection => ({
  currency,
  partialMinor: 0n,
  completeMinor: 0n,
  breakdown: {},
  lines: [],
})
export function include(p: Projection, line: FxLine) {
  p.lines.push(line)
  if (line.source.currency && line.minor !== null)
    p.breakdown[line.source.currency] = (p.breakdown[line.source.currency] ?? 0n) + line.minor
  if (line.converted !== null) p.partialMinor += line.converted
  p.completeMinor = p.completeMinor === null || line.converted === null ? null : p.partialMinor
}
export function displayProjection(p: Projection): number {
  return displayMinor(p.completeMinor, p.currency)
}
export function displayMinor(minor: bigint | null, currency: CurrencyCode): number {
  if (minor === null) return NaN
  const value = toDisplayNumber(minor, currency)
  return fromNumber(value, currency) === minor ? value : NaN
}
function denomination(parts: [unknown, string][]): Denomination {
  const known = parts.filter(([c]) => c !== undefined && c !== null)
  const units = new Set(known.map(([c]) => c))
  const [unit] = units
  return {
    currency:
      units.size === 1 && SUPPORTED_CURRENCIES.includes(unit as CurrencyCode) ? (unit as CurrencyCode) : null,
    refs: known.map(([, id]) => id),
    conflict: units.size > 1,
  }
}

export function reportingContext(data: AppData) {
  const target = data.settings.currency
  const zone = data.settings.accountingTimeZone ?? 'UTC'
  const journals = new Map(data.ledger.journal.map((j) => [j.id, j]))
  const posted = new Map<string, [unknown, string][]>()
  const obligations = new Map<string, [unknown, string][]>()
  for (const e of data.ledger.events) {
    if (e.orgId !== data.ledger.orgId || e.status !== 'posted' || !e.journalEntryId) continue
    const j = journals.get(e.journalEntryId)
    if (!j || j.eventId !== e.id || j.orgId !== e.orgId || j.environment !== e.environment) continue
    const key = JSON.stringify([e.environment, e.source.module, e.source.recordId])
    const units = posted.get(key) ?? []
    units.push([e.currency, e.id], [j.currency, j.id])
    posted.set(key, units)
    if (
      (e.type === 'receivable.created' || e.type === 'payable.created') &&
      typeof e.payload.accountId === 'string'
    ) {
      const id = JSON.stringify([e.environment, e.type, e.payload.accountId])
      obligations.set(id, [...(obligations.get(id) ?? []), [e.currency, e.id], [j.currency, j.id]])
    }
  }
  const lookup = (env: unknown, module: string, id: string) => posted.get(JSON.stringify([env, module, id])) ?? []
  const accounts = new Map(data.accounts.map((a) => [a.id, a]))
  const bySource = new Map<string, Account[]>()
  for (const a of data.accounts) {
    if (!a.sourceId) continue
    const key = JSON.stringify([a.environment, a.source, a.sourceId])
    const list = bySource.get(key) ?? []
    list.push(a)
    bySource.set(key, list)
  }
  const linked = (env: unknown, kind: string, id: string): [unknown, string][] =>
    (bySource.get(JSON.stringify([env, kind, id])) ?? []).map((a) => [a.currency, a.id])
  const sales = new Map(data.sales.map((s) => [s.id, s]))
  const saleSource = (s: Sale): Denomination =>
    denomination([
      [s.currency, s.id],
      ...lookup(s.environment, 'sales', s.id),
      ...linked(s.environment, 'sale', s.id),
      ...(s.accountId
        ? [accounts.get(s.accountId)].flatMap((a) =>
            a && a.environment === s.environment && a.kind === 'receivable' && (!a.sourceId || a.sourceId === s.id)
              ? [[a.currency, a.id] as [unknown, string]]
              : [],
          )
        : []),
    ])
  const purchaseSource = (p: PurchaseRef): Denomination =>
    denomination([
      [p.currency, p.id],
      ...lookup(p.environment, 'purchases', p.id),
      ...linked(p.environment, 'purchase', p.id),
      ...(data.ledger.purchaseOrders ?? [])
        .filter((o) => o.orgId === data.ledger.orgId && o.environment === p.environment && o.purchaseId === p.id)
        .map((o) => [o.currency, o.accountId] as [unknown, string]),
    ])
  const accountSource = (a: Account): Denomination => {
    const type = a.kind === 'payable' ? 'payable.created' : 'receivable.created'
    const parts: [unknown, string][] = [
      [a.currency, a.id],
      ...(obligations.get(JSON.stringify([a.environment, type, a.id])) ?? []),
    ]
    if (a.sourceId && (a.source === 'sale' || a.source === 'purchase')) {
      parts.push(...lookup(a.environment, a.source === 'sale' ? 'sales' : 'purchases', a.sourceId))
    }
    return denomination(parts)
  }
  function entrySource(e: Entry): Denomination {
    const parts: [unknown, string][] = [[e.currency, e.id], ...lookup(e.environment, 'cashbook', e.id)]
    if (e.sourceKind === 'sale' && e.sourceId) {
      const s = sales.get(e.sourceId)
      if (s && s.environment === e.environment) {
        const source = saleSource(s)
        if (source.conflict) return source
        parts.push(...source.refs.map((id) => [source.currency, id] as [unknown, string]))
      }
    }
    if (e.sourceKind === 'account' && e.sourceId) {
      const a = accounts.get(e.sourceId)
      if (a && a.environment === e.environment) {
        const source = accountSource(a)
        if (source.conflict) return source
        parts.push(...source.refs.map((id) => [source.currency, id] as [unknown, string]))
      }
    }
    if (e.sourceKind === 'purchase' && e.sourceId)
      parts.push(
        ...linked(e.environment, 'purchase', e.sourceId),
        ...lookup(e.environment, 'purchases', e.sourceId),
      )
    return denomination(parts)
  }
  function convert(id: string, date: string, source: Denomination, amount: number | bigint): FxLine {
    const from = source.currency
    const minor = typeof amount === 'bigint' ? amount : from && fromNumber(amount, from)
    const line: FxLine = { id, date, source, amount: String(amount), minor, converted: null }
    if (!from) return { ...line, issue: source.conflict ? 'conflicting_currency' : 'unknown_currency' }
    if (minor === null) return { ...line, issue: 'invalid_amount' }
    if (from === target) return { ...line, converted: minor }
    const pair = data.ledger.fxRates.filter((r) => r.from === from && r.to === target)
    if (!isValidIso(date)) return { ...line, issue: 'invalid_rate' }
    const candidates = pair.filter((r) => Number.isFinite(Date.parse(r.at)) && businessDate(r.at, zone) <= date)
    candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    const rate = candidates[0]
    if (!rate)
      return {
        ...line,
        issue: pair.some((r) => !Number.isFinite(Date.parse(r.at))) ? 'invalid_rate' : 'missing_rate',
      }
    const ambiguous = candidates.some((r) => Date.parse(r.at) === Date.parse(rate.at) && r.rate !== rate.rate)
    if (ambiguous || typeof rate.rate !== 'string' || typeof rate.source !== 'string')
      return { ...line, rate, issue: 'invalid_rate' }
    const converted = fxConvert(minor, from, rate)
    return 'error' in converted
      ? { ...line, rate, issue: 'invalid_rate' }
      : { ...line, rate, converted: converted.amountMinor }
  }
  return { saleSource, purchaseSource, accountSource, entrySource, convert, target }
}

export function outstandingProjection(
  data: AppData,
  accounts: Account[],
  asOf = businessDate(new Date(), data.settings.accountingTimeZone),
) {
  const ctx = reportingContext(data),
    p = projection(ctx.target)
  for (const a of accounts) {
    const source = ctx.accountSource(a)
    const amount = source.currency ? accountOutstandingMinor({ ...a, currency: source.currency }) : null
    include(p, ctx.convert(a.id, asOf, source, amount ?? (source.currency ? NaN : accountOutstanding(a))))
  }
  return p
}

export function purchaseProjection(data: AppData, purchases: PurchaseRef[]) {
  const ctx = reportingContext(data),
    total = projection(ctx.target)
  for (const p of purchases) include(total, ctx.convert(p.id, p.date, ctx.purchaseSource(p), p.total))
  return total
}

export function saleProjection(
  data: AppData,
  sales: Sale[],
  value: (s: Sale, currency: CurrencyCode) => bigint | number | null = (s) => s.total,
) {
  const ctx = reportingContext(data),
    total = projection(ctx.target)
  for (const s of sales) {
    const source = ctx.saleSource(s)
    include(
      total,
      ctx.convert(s.id, s.date, source, source.currency ? (value(s, source.currency) ?? NaN) : s.total),
    )
  }
  return total
}
