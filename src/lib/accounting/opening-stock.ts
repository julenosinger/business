import type { AppData, CurrencyCode, StockMove } from '../types'
import { isCurrency, parseRate, EXPONENT } from './money'
import { journalNet } from './obligations'
import { isDateClosed, postEvent, type Ctx } from './engine'
import type { EventDraft } from './types'

const key = (m: StockMove) => `inventory:${m.productId}:opening`
export function openingCandidates(d: AppData): StockMove[] {
  return d.moves.filter((m) => m.environment === 'mainnet' && m.kind === 'in' && m.qty > 0 &&
    (m.openingOrigin || /^(estoque inicial|opening stock)$/i.test(m.note.trim())) &&
    d.products.some((p) => p.id === m.productId && p.environment === m.environment) &&
    !d.ledger.events.some((e) => e.orgId === d.ledger.orgId && e.environment === m.environment &&
      (e.idempotencyKey === key(m) || e.payload.stockMoveId === m.id) && e.status === 'posted'))
}

export function openingDraft(d: AppData, m: StockMove, unitCost: string, currency: CurrencyCode, document: string, now: string): EventDraft | undefined {
  const price = parseRate(unitCost)
  const qty = parseRate(String(m.qty))
  if (!isCurrency(currency) || !price || !qty || !document.trim()) return
  const numerator = price.num * qty.num * 10n ** BigInt(EXPONENT[currency])
  const divisor = price.den * qty.den
  if (numerator % divisor !== 0n) return
  return { orgId: d.ledger.orgId, idempotencyKey: key(m), type: 'adjustment', source: { module: 'adjustment', recordId: m.id },
    accountingDate: m.date, occurredAt: now, currency, amountMinor: (numerator / divisor).toString(), confirmation: 'confirmed',
    environment: m.environment, payload: { debit: 'inventory', credit: 'opening', reason: 'Opening stock', productId: m.productId,
      stockMoveId: m.id, quantity: String(m.qty), unitCost, document: document.trim().slice(0, 250) } }
}

export function recoverOpening(d: AppData, id: string, unitCost: string, currency: CurrencyCode, document: string, ctx: Ctx): AppData {
  const candidates = openingCandidates(d)
  const m = candidates.find((x) => x.id === id)
  if (!m || candidates.filter((x) => x.productId === m.productId).length !== 1 || isDateClosed(d.ledger, m.date, m.environment) ||
      (m.openingUnitCost && m.openingUnitCost !== unitCost) || (m.openingCurrency && m.openingCurrency !== currency) ||
      document.trim().length < 3 || ctx.actor.kind !== 'user') return d
  const draft = openingDraft(d, m, unitCost, currency, document, ctx.now)
  if (!draft) return d
  const unlinked = d.ledger.journal.some((j) => j.orgId === d.ledger.orgId && j.environment === m.environment && j.currency === currency &&
    (journalNet(d.ledger, j, 'inventory') ?? 0n) > 0n && (journalNet(d.ledger, j, 'opening') ?? 0n) < 0n &&
    !d.ledger.events.some((e) => e.journalEntryId === j.id && e.payload.stockMoveId && e.payload.productId !== m.productId))
  if (unlinked) return d
  const posted = postEvent(d.ledger, draft, ctx)
  return posted.ok ? { ...d, ledger: posted.ledger } : d
}
