import { openingDraft } from './opening-stock'
import { businessDate } from '../business-date'
/**
 * Lançamento automático por DIFERENÇA DE ESTADO.
 *
 * O store aplica toda mudança em uma única atualização de estado; este módulo compara o estado anterior com o novo
 * e produz os eventos contábeis correspondentes, na MESMA transição (atômico dentro da memória). Assim as ações
 * existentes (vendas, compras, baixas, folha, tesouraria) continuam intactas e nada precisa ser reescrito.
 *
 * Princípios:
 * - Cada integração fica atrás de uma flag (`ledger.flags.adapters`) e só trata registros NOVOS ou alterados depois
 *   de ligada; nada retroativo e nenhum registro histórico é tocado.
 * - Idempotente: as chaves de evento são derivadas dos IDs dos registros.
 * - Competência separada de caixa: a venda/obrigação reconhece receita/despesa; a baixa só movimenta ativo/passivo.
 * - Baixa só é lançada se a obrigação correspondente estiver no razão (senão fica para revisão na conciliação).
 * - Baixa com link de tesouraria (USDC) nasce PENDENTE: nenhuma transação on-chain vira liquidação confirmada
 *   sem decisão humana (Centro de Conciliação).
 * - Nunca lança exceção: em caso de erro devolve o estado novo sem alteração no razão.
 */
import type { Account, AppData, CurrencyCode, Environment, PurchaseRef, Sale, TreasuryOp } from '../types'
import { fromNumber, parseMinor } from './money'
import { activeEntryForCashEntry, postEvent, reverseEntry, type Ctx } from './engine'
import { purchaseEvent, saleEvent, treasuryEvent } from './adapters'
import type { EventDraft, EventType, LedgerState, PayloadValue } from './types'

import { activeJournal, activeObligations } from './obligations'

export function hasActiveObligation(ledger: LedgerState, accountId: string): boolean {
  return activeObligations(ledger, accountId).length > 0
}

function activeObligationEntryId(ledger: LedgerState, accountId: string): string | undefined {
  return activeObligations(ledger, accountId)[0]?.entry.id
}

const revisionOf = (ledger: LedgerState, accountId: string): number => {
  let rev = -1
  const prefix = `account:${accountId}:created:r`
  for (const e of ledger.events) {
    if (e.idempotencyKey.startsWith(prefix)) {
      const n = Number(e.idempotencyKey.slice(prefix.length))
      if (Number.isInteger(n) && n > rev) rev = n
    }
  }
  return rev
}

function baseDraft(ledger: LedgerState, d: Omit<EventDraft, 'orgId' | 'occurredAt'>, at: string): EventDraft {
  return { orgId: ledger.orgId, occurredAt: at, ...d }
}

export interface AutoPostOptions {
  /** Data local (YYYY-MM-DD) usada como data contábil de eventos sem data própria. */
  today: string
  actorId: string
  actorKind?: 'user' | 'system'
  now: string
}

export function autoPost(prev: AppData, next: AppData, opts: AutoPostOptions): AppData {
  try {
    const flags = next.ledger.flags.adapters
    if (!flags.sales && !flags.purchases && !flags.payables && !flags.payroll && !flags.treasury && prev.moves === next.moves) return next
    const ledger = run(prev, next, opts)
    return ledger === next.ledger ? next : { ...next, ledger }
  } catch {
    return next
  }
}

function run(prev: AppData, next: AppData, opts: AutoPostOptions): LedgerState {
  const flags = next.ledger.flags.adapters
  const ctx: Ctx = { now: opts.now, actor: { id: opts.actorId, kind: opts.actorKind ?? 'user' } }
  const currency = next.settings.currency
  let ledger = next.ledger

  const prevEntryIds = new Set(prev.entries.map((e) => e.id))
  const newEntries = next.entries.filter((e) => !prevEntryIds.has(e.id))
  const claimedEntries = new Set<string>()
  const claim = (match: (e: AppData['entries'][number]) => boolean): string | undefined => {
    const hit = newEntries.find((e) => !claimedEntries.has(e.id) && match(e))
    if (hit) claimedEntries.add(hit.id)
    return hit?.id
  }
  const post = (draft: EventDraft): void => {
    ledger = postEvent(ledger, draft, ctx).ledger
  }
  const str = (v: string | undefined): PayloadValue => v ?? null

  if (prev.moves !== next.moves) {
    const oldMoves = new Set(prev.moves.map((move) => move.id))
    const previousProducts = new Set(prev.products.map((product) => product.id))
    for (const move of next.moves) {
      if (move.openingOrigin !== 'opening' || !move.openingCurrency || !move.openingUnitCost || move.kind !== 'in' || oldMoves.has(move.id) || (previousProducts.has(move.productId) && (!move.openingDocument || prev.moves.some(m=>m.productId===move.productId && m.environment===move.environment) || prev.products.find(p=>p.id===move.productId)?.stock !== 0))) continue
      const product = next.products.find((p) => p.id === move.productId && p.environment === move.environment)
      if (!product || product.stock !== move.qty) continue
      const draft = openingDraft(next, move, move.openingUnitCost, move.openingCurrency, move.openingDocument ?? 'Product registration', opts.now)
      if (draft) post(draft)
    }
  }

  // ----- Vendas ---------------------------------------------------------------------------------------------------
  if (flags.sales) {
    const before = new Map(prev.sales.map((s) => [s.id, s]))
    for (const s of next.sales) {
      const old: Sale | undefined = before.get(s.id)
      if (!old) {
        // Vínculo determinístico (ID + ambiente): a entrada de caixa da venda carrega sourceKind/sourceId.
        const cashEntryId = !s.accountId ? claim((e) => e.sourceKind === 'sale' && e.sourceId === s.id && e.environment === s.environment && e.type === 'in' && e.amount === s.total) : undefined
        const res = saleEvent(ledger, { id: s.id, date: s.date, total: s.total, cogs: s.cogs, cogsStatus: s.cogsStatus, delivery:s.delivery, items: s.items, method: s.method, canceled: !!s.canceledAt, immediateReceipt: !!cashEntryId }, next.accounts.find((a) => a.id === s.accountId)?.currency ?? currency)
        if (res.ok) post({ ...res.draft, environment: s.environment, payload: { ...res.draft.payload, saleId: s.id, ...(s.workOrderId ? { workOrderId:s.workOrderId,customerId:str(s.customerId) } : {}), cashEntryId: str(cashEntryId), accountId: str(s.accountId) } })
      } else if (!old.canceledAt && s.canceledAt) {
        const ev = ledger.events.find((e) => e.type === 'sale.recorded' && e.source.recordId === s.id && e.environment === s.environment && activeJournal(ledger, e))
        const linked = prev.accounts.find((a) => a.id === s.accountId)
        const paidCredit = linked && (linked.status === 'paid' || (linked.settlements?.length ?? 0) > 0)
        // Venda a prazo já recebida e depois cancelada exige estorno do recebimento: fica para revisão manual.
        if (ev?.journalEntryId && !paidCredit) ledger = reverseEntry(ledger, ev.journalEntryId, 'Venda cancelada', ctx).ledger
      }
    }
  }

  // ----- Compras --------------------------------------------------------------------------------------------------
  if (flags.purchases) {
    const before = new Map(prev.purchases.map((p) => [p.id, p]))
    const linkedAcc = new Set(ledger.events.map((e) => e.payload.accountId).filter((x): x is string => typeof x === 'string'))
    for (const p of next.purchases) {
      const old: PurchaseRef | undefined = before.get(p.id)
      if (!old && p.awaitsReceipt && !p.stockPosted && p.environment === 'mainnet') {
        const account = next.accounts.find((a) => a.sourceId === p.id && a.source === 'purchase' && a.kind === 'payable' && a.environment === p.environment)
        const amount = account?.currency ? fromNumber(p.total, account.currency) : null
        const orders = ledger.purchaseOrders ?? []
        if (account?.currency && amount && amount > 0n && account.amount === p.total && !orders.some((o) => o.purchaseId === p.id)) {
          ledger = { ...ledger, purchaseOrders: [...orders, { purchaseId: p.id, accountId: account.id, orgId: ledger.orgId,
            currency: account.currency, environment: p.environment, amountMinor: amount.toString() }] }
        }
      }
      const receipts = next.receipts.filter((r) => r.purchaseId === p.id && r.stockMode === 'posted')
      if (!p.stockPosted || (old?.stockPosted && !receipts.length)) continue
      // Vínculo determinístico: a obrigação da compra carrega sourceId = purchaseId.
      const account = next.accounts.find((a) => a.source === 'purchase' && a.kind === 'payable' && a.sourceId === p.id && a.environment === p.environment && (receipts.length > 0 || !linkedAcc.has(a.id)))
      let cashEntryId: string | undefined
      if (!account) {
        cashEntryId = claim((e) => e.sourceKind === 'purchase' && e.sourceId === p.id && e.environment === p.environment)
      }
      if (!account && !cashEntryId) continue // não dá para saber como foi paga: revisão manual
      if (account) linkedAcc.add(account.id)
      const acctCurrency = account?.currency ?? currency
      const previousReceipts = new Set(prev.receipts.map((r) => r.id))
      const originalKey = `purchase:${p.id}:recorded`
      const original = ledger.events.find((e) => e.idempotencyKey === originalKey && e.environment === p.environment)
      const acquisitions = receipts.length
        ? receipts.filter((r) => !previousReceipts.has(r.id) && r.environment === p.environment && r.acquisitionValue !== undefined)
          .map((r) => ({ total: r.acquisitionValue!, date: r.accountingDate ?? businessDate(r.receivedAt, next.settings.accountingTimeZone), occurredAt: r.receivedAt, receiptId: r.id }))
        : [{ total: p.total, date: p.date, occurredAt: p.createdAt, receiptId: undefined }]
      if (receipts.length && (!account || (original && !original.payload.receiptId) || (old?.stockPosted && !old.receiptId))) continue
      for (const acquisition of acquisitions) {
        const res = purchaseEvent(ledger, { id: p.id, ...acquisition, paidNow: !account, stockPosted: true }, acctCurrency)
        if (!res.ok) continue
        const freight = p.inbound
        const share = acquisition.receiptId ? receipts.find(r=>r.id===acquisition.receiptId)?.freightMinor : freight?.cost
        const supplier = freight?.terms.provider==='supplier' && freight.terms.payment!=='existing'
        const sameFirst = original?.payload.receiptId === acquisition.receiptId
        const key = original && !sameFirst ? `purchase:${p.id}:receipt:${acquisition.receiptId}` : originalKey
        post({ ...res.draft, occurredAt: acquisition.occurredAt ?? opts.now, idempotencyKey: key, environment: p.environment, payload: {
          ...res.draft.payload, purchaseId: p.id,
          ...(freight ? {freightSource:freight.id,
            ...(supplier && freight.terms.treatment==='expense'?{operatingFreightMinor:share??null}:{}),
            ...(!supplier && freight.terms.treatment==='inventory'?{releaseFreightMinor:share??null}:{})}:{}), cashEntryId: str(cashEntryId), accountId: str(account?.id),
          ...(acquisition.receiptId ? { receiptId: acquisition.receiptId } : {}),
        } })
      }
    }
  }

  // ----- Obrigações (contas a pagar/receber) e baixas --------------------------------------------------------------
  const purchasesById = new Map(next.purchases.map((p) => [p.id, p]))
  const before = new Map(prev.accounts.map((a) => [a.id, a]))
  const after = new Map(next.accounts.map((a) => [a.id, a]))
  const minor = (value: number, cur: CurrencyCode = currency): string | null => {
    const m = fromNumber(value, cur)
    return m !== null && m > 0n ? m.toString() : null
  }
  // Explicit payroll covers legacy rows. Structured payroll also posts via the payables adapter.
  const enabledFor = (a: Account): boolean => (a.source === 'payroll' ? (flags.payroll || !!a.competence && flags.payables) : flags.payables)

  const postObligation = (a: Account, rev: number): void => {
    // A obrigação é registrada na MOEDA DA CONTA (nunca adivinhada como a moeda do app): o razão
    // registra a moeda real da obrigação, permitindo que a migração infira corretamente.
    const acctCurrency = a.currency ?? currency
    const amountMinor = a.source === 'payroll' ? parseMinor(String(a.amount), acctCurrency)?.toString() : minor(a.amount, acctCurrency)
    if (!amountMinor || BigInt(amountMinor)<=0n || !/^\d{4}-\d{2}-\d{2}$/.test(opts.today)) return
    if (a.source === 'manual' && flags.payables) {
      // A classified order cost is posted atomically with its own evidence.
      // Never regenerate it through a manual-account fallback on replay.
      if (a.serviceFee) return
      post(
        baseDraft(ledger, {
          idempotencyKey: `account:${a.id}:created:r${rev}`,
          type: a.kind === 'payable' ? 'payable.created' : 'receivable.created',
          source: { module: a.kind === 'payable' ? 'payables' : 'receivables', recordId: a.id },
          accountingDate: opts.today,
          currency: acctCurrency,
          amountMinor,
          payload: { accountId: a.id, ...(a.freightSource?{freightSource:a.freightSource,freightTransit:!!a.freightTransit}:{}), category: a.category, description: a.description.slice(0, 120), revision: rev },
          confirmation: 'confirmed',
          environment: a.environment,
        }, opts.now),
      )
    } else if (a.source === 'payroll' && enabledFor(a) && /^(?:\d{4})-(?:0[1-9]|1[0-2])$/.test(a.competence ?? a.description.slice(-7)) && rev === 0) {
      post(
        baseDraft(ledger, {
          idempotencyKey: `payroll:${a.id}:accrued`,
          type: 'payroll.accrued',
          source: { module: 'payroll', recordId: a.id },
          accountingDate: a.competence ? (opts.today.startsWith(a.competence+'-') ? opts.today : a.competence+'-01') : opts.today,
          currency: acctCurrency,
          amountMinor,
          payload: { accountId: a.id, month: a.competence ?? a.description.slice(-7) },
          confirmation: 'confirmed',
          environment: a.environment,
        }, opts.now),
      )
    }
  }

  for (const a of next.accounts) {
    const old = before.get(a.id)
    if (!old) {
      postObligation(a, 0)
      continue
    }
    if (old.status === 'open' && a.status === 'open' && a.source === 'manual' && flags.payables && (old.amount !== a.amount || old.category !== a.category || old.kind !== a.kind)) {
      const active = activeObligationEntryId(ledger, a.id)
      if (active) {
        const rev = revisionOf(ledger, a.id) + 1
        const reversed = reverseEntry(ledger, active, 'Conta editada', ctx)
        ledger = reversed.ledger
        if (reversed.ok) postObligation(a, rev)
      }
      continue
    }
    if (!enabledFor(a)) continue
    // Liquidações parciais e totais: cada NOVA liquidação vira um evento, com sequência única e idempotente.
    const prevSettlements = new Set((old.settlements ?? []).map((s) => s.id))
    const newSettlements = (a.settlements ?? []).filter((s) => !prevSettlements.has(s.id))
    const postSettlement = (amount: number, date: string, sequence: number, treasuryTx: string | undefined, settlementId?: string, verified?: boolean, rail?: 'usdc_wallet' | 'usdc_gateway'): void => {
      const purchase = a.source === 'purchase' && a.sourceId ? purchasesById.get(a.sourceId) : undefined
      const supplierOrder = purchase?.awaitsReceipt && purchase.environment === a.environment && flags.purchases
      if (!supplierOrder && !hasActiveObligation(ledger, a.id)) return
      // A baixa acompanha a moeda da conta (consistente com a obrigação lançada).
      const acctCurrency = a.currency ?? currency
      const amountMinor = minor(amount, acctCurrency)
      if (!amountMinor) return
      // Vínculo individual por liquidação (settlementId) quando disponível; legado cai no vínculo pela conta.
      const cashEntryId = settlementId
        ? claim((e) => e.sourceKind === 'account' && e.sourceId === a.id && e.settlementId === settlementId && e.environment === a.environment)
        : claim((e) => e.sourceKind === 'account' && e.sourceId === a.id && e.environment === a.environment)
      const viaTreasury = !!treasuryTx
      const type: EventType = a.source === 'payroll' ? 'payroll.paid' : a.kind === 'payable' ? 'payable.settled' : 'receivable.settled'
      post(
        baseDraft(ledger, {
          idempotencyKey: `account:${a.id}:settle:${sequence}`,
          type,
          source: { module: a.source === 'payroll' ? 'payroll' : a.kind === 'payable' ? 'payables' : 'receivables', recordId: a.id },
          accountingDate: date,
          currency: acctCurrency,
          amountMinor,
          // Pagamento via USDC/Gateway só vira liquidação CONFIRMADA quando já verificado (verified) ou quando for caixa.
          payload: { accountId: a.id, ...(a.serviceFee ? { serviceFee: a.serviceFee } : {}), settleIn: viaTreasury ? (rail ?? 'usdc_gateway') : 'cash', cashEntryId: str(cashEntryId), txRef: str(treasuryTx), ...(settlementId ? { settlementId } : {}), ...(supplierOrder ? { purchaseId: purchase.id } : {}) },
          confirmation: viaTreasury && (!verified || acctCurrency !== 'USDC') ? 'pending' : 'confirmed',
          environment: a.environment,
        }, opts.now),
      )
    }
    if (newSettlements.length > 0) {
      for (const s of newSettlements) postSettlement(s.amount, s.date, s.sequence, s.treasuryTx, s.id, s.verified, s.rail)
    } else if (old.status === 'open' && a.status === 'paid') {
      // Liquidação legada (sem lista de liquidações): baixa total no valor da conta.
      postSettlement(a.amount, a.paidAt ?? opts.today, 1, a.treasuryTx)
    }
  }
  for (const old of prev.accounts) {
    if (after.has(old.id) || old.status !== 'open' || old.source !== 'manual' || !flags.payables) continue
    const active = activeObligationEntryId(ledger, old.id)
    if (active) ledger = reverseEntry(ledger, active, 'Conta removida', ctx).ledger
  }

  // ----- Tesouraria (somente depósitos sem conta vinculada; sempre PENDENTES até revisão humana) ----------------------
  if (flags.treasury) {
    const prevOps = new Set(prev.treasuryOps.map((o) => o.id))
    for (const op of next.treasuryOps) {
      if (prevOps.has(op.id) || op.accountId || op.kind !== 'deposit') continue
      const res = treasuryEvent(ledger, { id: op.id, kind: 'deposit', amount: normalizeAmount(op), date: op.date, txHash: op.txHash ?? null, state: 'pending' })
      const chainEnv = (chain: string): Environment | undefined => (chain === 'Arc' ? 'mainnet' : chain === 'Arc_Testnet' ? 'testnet' : undefined)
      if (res.ok) post({ ...res.draft, environment: chainEnv(op.chain), payload: { ...res.draft.payload, opId: op.id, chain: op.chain } })
    }
  }
  return ledger
}

function normalizeAmount(op: TreasuryOp): string {
  const n = op.amount.trim().replace(',', '.')
  return /^\d+(\.\d{1,6})?$/.test(n) ? n : '0'
}

export { activeEntryForCashEntry }
