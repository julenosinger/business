/**
 * Conciliação e recuperação segura (RECONCILIATION 1.0).
 *
 * Detecta operações sem lançamento correspondente no razão — compras (`purchase.recorded`), vendas
 * (`sale.recorded`) e liquidações (`payable.settled`/`receivable.settled`) — e propõe os lançamentos
 * faltantes (dry-run). A aplicação é idempotente: a mesma chave nunca gera um segundo lançamento.
 *
 * Regras de segurança:
 * - `planReconciliation` é SOMENTE leitura; nada é gravado.
 * - `applyReconciliation` só lança itens `ready`, com as chaves de idempotência do razão.
 * - Operações já `posted` são ignoradas; nada é reprocessado.
 * - Liquidação só é proposta quando a OBRIGAÇÃO correspondente já está no razão (senão `requires_review`).
 * - Operações novas (que já lançam automaticamente) não aparecem aqui.
 */
import type { AppData } from '../types'
import { saleEvent, settlementEvent } from './adapters'
import { activeObligations } from './obligations'
import { isReversed, postEvent, type Ctx } from './engine'
import { planPurchaseReconciliation } from './purchase-reconcile'
import { today } from '../format'
import type { EventDraft, LedgerState, PayloadValue } from './types'

export type ReconKind = 'purchase' | 'sale' | 'settlement'
export type ReconStatus = 'ready' | 'posted' | 'requires_review'

export interface ReconItem {
  kind: ReconKind
  /** Chave estável e única (ex.: `purchase:PUR-0001`, `sale:<id>`, `settlement:<id>:1`). */
  key: string
  label: string
  date: string
  status: ReconStatus
  reason?: string
  /** Rascunhos a aplicar quando `ready` (um item pode gerar mais de um evento). */
  drafts: EventDraft[]
}

const str = (v: string | undefined | null): PayloadValue => v ?? null

/** Dry-run: lista todas as operações sem lançamento (compras + vendas + liquidações). */
export function planReconciliation(data: AppData): ReconItem[] {
  return [...planPurchases(data), ...planSales(data), ...planSettlements(data)]
}

function planPurchases(data: AppData): ReconItem[] {
  return planPurchaseReconciliation(data).map((i) => {
    const base = { kind: 'purchase' as const, key: `purchase:${i.purchaseId}`, label: i.supplier || i.purchaseId, date: i.date }
    if (i.status === 'posted') return { ...base, status: 'posted' as const, drafts: [] }
    if (i.status === 'awaiting_receipt') return { ...base, status: 'requires_review' as const, reason: 'awaiting_receipt', drafts: [] }
    if (i.status === 'requires_review') return { ...base, status: 'requires_review' as const, reason: i.reason, drafts: [] }
    const drafts = [i.draft!, ...(i.settlementDraft ? [i.settlementDraft] : [])]
    return { ...base, status: 'ready' as const, drafts }
  })
}

function planSales(data: AppData): ReconItem[] {
  const currency = data.settings.currency
  const items: ReconItem[] = []
  for (const s of data.sales) {
    if (s.canceledAt) continue // venda cancelada não reconhece receita
    const base = { kind: 'sale' as const, key: `sale:${s.id}`, label: s.customerName || s.id, date: s.date }
    const existing = data.ledger.events.find((e) => e.idempotencyKey === `sale:${s.id}:recorded`)
    if (existing?.status === 'posted' && existing.journalEntryId && !isReversed(data.ledger, existing.journalEntryId)) {
      items.push({ ...base, status: 'posted', drafts: [] })
      continue
    }
    if (existing) {
      items.push({ ...base, status: 'requires_review', reason: existing.status === 'pending' ? 'event_pending' : 'event_rejected', drafts: [] })
      continue
    }
    const cashEntryId = !s.accountId ? data.entries.find((e) => e.sourceKind === 'sale' && e.sourceId === s.id && (e.environment === s.environment || (!s.environment && e.environment === 'mainnet')) && e.type === 'in' && e.amount === s.total)?.id : undefined
    const obligation = data.accounts.find((a) => a.id === s.accountId && a.source === 'sale' && a.kind === 'receivable' &&
      (!a.sourceId || a.sourceId === s.id) && a.amount === s.total && a.environment === s.environment)
    if (s.delivery||(!cashEntryId && !obligation)) {
      items.push({ ...base, status: 'requires_review', reason: 'no_evidence', drafts: [] })
      continue
    }
    const res = saleEvent(data.ledger, { id: s.id, date: s.date, total: s.total, cogs: s.cogs, cogsStatus: s.cogsStatus, items: s.items, method: s.method, canceled: false, immediateReceipt: !!cashEntryId }, data.accounts.find((a) => a.id === s.accountId)?.currency ?? currency, { forceEnabled: true, imported: true })
    if (!res.ok) {
      items.push({ ...base, status: 'requires_review', reason: res.reason, drafts: [] })
      continue
    }
    const draft: EventDraft = { ...res.draft, environment: s.environment ?? data.entries.find((e) => e.id === cashEntryId)?.environment, payload: { ...res.draft.payload, saleId: s.id, cashEntryId: str(cashEntryId), accountId: str(s.accountId) } }
    items.push({ ...base, status: 'ready', drafts: [draft] })
  }
  return items
}

function planSettlements(data: AppData): ReconItem[] {
  const currency = data.settings.currency
  const items: ReconItem[] = []
  for (const a of data.accounts) {
    if (a.kind !== 'payable' && a.kind !== 'receivable') continue
    if (a.source === 'payroll' || a.canceledAt) continue
    const acctCurrency = a.currency ?? currency

    // Liquidações a recuperar: a lista de liquidações parciais, ou uma liquidação total legada.
    const settlements: { id?: string; amount: number; date: string; sequence: number; treasuryTx?: string }[] = (a.settlements ?? []).map((s) => ({ id: s.id, amount: s.amount, date: s.date, sequence: s.sequence, treasuryTx: s.treasuryTx }))
    if (settlements.length === 0 && a.status === 'paid') {
      settlements.push({ id: undefined, amount: a.amount, date: a.paidAt ?? today(), sequence: 1, treasuryTx: a.treasuryTx })
    }

    for (const st of settlements) {
      const key = `settlement:${a.id}:${st.sequence}`
      const base = { kind: 'settlement' as const, key, label: a.description || a.id, date: st.date }
      const existing = data.ledger.events.find((e) => e.idempotencyKey === `account:${a.id}:settle:${st.sequence}`)
      if (existing?.status === 'posted' && existing.journalEntryId && !isReversed(data.ledger, existing.journalEntryId)) {
        items.push({ ...base, status: 'posted', drafts: [] })
        continue
      }
      if(a.settlements?.some(s=>s.id===st.id && s.advanceId)){
        items.push({...base,status:'requires_review',reason:'obligation_missing',drafts:[]})
        continue
      }
      if (existing) {
        items.push({ ...base, status: 'requires_review', reason: existing.status === 'pending' ? 'event_pending' : 'event_rejected', drafts: [] })
        continue
      }
      // A baixa só faz sentido se a obrigação correspondente já está no razão.
      const origins = activeObligations(data.ledger, a.id).filter((o) => o.subtype === a.kind && o.event.currency === acctCurrency)
      const environments = new Set(origins.map((o) => o.event.environment))
      const environment = a.environment ?? (environments.size === 1 ? origins[0]?.event.environment : undefined)
      if (!origins.length || environments.size !== 1 || !environments.has(environment) || environment === 'testnet') {
        items.push({ ...base, status: 'requires_review', reason: 'obligation_missing', drafts: [] })
        continue
      }
      const settleIn = st.treasuryTx ? ('usdc_gateway' as const) : ('cash' as const)
      const res = settlementEvent(data.ledger, { accountId: a.id, kind: a.kind, amount: st.amount, date: st.date, sequence: st.sequence, settleIn }, acctCurrency, { forceEnabled: true, imported: true })
      if (!res.ok) {
        items.push({ ...base, status: 'requires_review', reason: res.reason, drafts: [] })
        continue
      }
      const cashEntryId = data.entries.find((e) => e.sourceKind === 'account' && e.sourceId === a.id && (st.id ? e.settlementId === st.id : true))?.id
      const draft: EventDraft = { ...res.draft, environment, confirmation: st.treasuryTx ? 'pending' : 'confirmed', payload: { ...res.draft.payload, accountId: a.id, cashEntryId: str(cashEntryId), txRef: str(st.treasuryTx), ...(st.id ? { settlementId: st.id } : {}) } }
      items.push({ ...base, status: 'ready', drafts: [draft] })
    }
  }
  return items
}

/** Aplica os lançamentos propostos (somente itens `ready`), com idempotência rigorosa. */
export function applyReconciliation(ledger: LedgerState, items: ReconItem[], ctx: Ctx): { ledger: LedgerState; posted: number; duplicates: number; rejected: number } {
  let next = ledger
  let posted = 0
  let duplicates = 0
  let rejected = 0
  for (const item of items) {
    if (item.status !== 'ready' || item.drafts.length === 0) {
      rejected += 1
      continue
    }
    for (const draft of item.drafts) {
      const r = postEvent(next, draft, ctx)
      next = r.ledger
      if (!r.ok) rejected += 1
      else if (r.duplicate) duplicates += 1
      else posted += 1
    }
  }
  return { ledger: next, posted, duplicates, rejected }
}
