import { advanceValid } from '../service-billing'
import { supplierFundingPlan } from './supplier-funding'
import { evidenceUsedElsewhere } from '../supplier-payment'
import { attributable,payrollNeedsProof } from '../payroll-payment'
import { ownDestination } from '../treasury-selectors'
import { differencePlan } from './operational-recovery'
import { businessDate } from '../business-date'
import { depositDifference, receiptJournalMatches, referencesHash } from './direct-receipt'
import { openingCandidates } from './opening-stock'
import { receiptCompletesShipment } from '../logistics'
import { accountOutstanding } from '../account-balances'
/**
 * Centro de Conciliação (somente leitura): compara razão x Livro-Caixa x contas a pagar/receber x tesouraria.
 *
 * Estados: matched (conferido) / pending (pendente) / mismatch (divergência) / review (requer revisão).
 * Regras de segurança:
 * - Nada aqui altera saldos nem gera pagamentos; as decisões humanas ficam em `ledger.reviews` (ver reviews.ts).
 * - Uma operação de tesouraria/USDC NUNCA é tratada como liquidada sem confirmação humana registrada.
 * - Registros anteriores ao razão (sem moeda registrada) aparecem como "requer revisão", sem conversão.
 */
import type { AppData, CurrencyCode } from '../types'
import { accountByCode } from './chart'
import { fromNumber, toDisplayNumber } from './money'
import { inventoryInReportingCurrency } from '../inventory-currency'
import { FEE_SUBTYPE } from './rules'
import { activeJournal, activeObligations, journalNet } from './obligations'
import { isReversed } from './engine'
import { EVENT_ITEM_PREFIX, latestReview } from './reviews'
import type { FinancialEvent, JournalEntry, ReviewRecord } from './types'

export type ReconState = 'matched' | 'pending' | 'mismatch' | 'review'
export type ReconGroup = 'cashbook' | 'sales' | 'purchases' | 'obligations' | 'treasury' | 'fees' | 'integrity'
export type ReconReason =
  | 'ok'
  | 'legacy_unledgered'
  | 'amount_mismatch'
  | 'duplicate_posting'
  | 'duplicate_candidate'
  | 'removed_record'
  | 'sale_canceled_unreversed'
  | 'supplier_funding_mismatch'
  | 'supplier_payment_unallocated'
  | 'supplier_evidence_reused'
  | 'economic_mismatch'
  | 'corrected'
  | 'inventory_difference'
  | 'opening_missing'
  | 'shipment_incomplete'
  | 'receipt_date_mismatch'
  | 'unallocated_receipt'
  | 'advance_remaining'
  | 'deposit_refund_review'
  | 'sale_cogs_review'
  | 'sale_missing'
  | 'purchase_missing'
  | 'obligation_missing'
  | 'settlement_missing'
  | 'pending_confirmation'
  | 'no_evidence'
  | 'needs_classification'
  | 'partial_payment'
  | 'outstanding_balance'
  | 'fee_estimated'
  | 'unbalanced'
  | 'event_rejected'

export interface ReconItem {
  key: string
  group: ReconGroup
  state: ReconState
  reason: ReconReason
  /** Rótulo do registro de origem (descrição); a interface traduz o motivo. */
  label: string
  date?: string
  amount?: number
  currency?: CurrencyCode
  refs: { receiptId?: string; shipmentId?: string; moveId?: string; requestId?: string; entryId?: string; accountId?: string; saleId?: string; purchaseId?: string; opId?: string; journalId?: string; eventKey?: string; txHash?: string; explorerUrl?: string }
  reviewed?: ReviewRecord
  resolved?: ReviewRecord
}

export interface ReconSummary {
  matched: number
  pending: number
  mismatch: number
  review: number
  resolved: number
  total: number
}

const eventFor = (events: FinancialEvent[], key: string): FinancialEvent | undefined => events.find((e) => e.idempotencyKey === key)

function reversesLines(original: JournalEntry, reversal: JournalEntry) {
  const keys = (j: JournalEntry, invert: boolean) => j.lines.map(l =>
    [l.accountCode, (l.side === 'debit') !== invert ? 'debit' : 'credit', l.amountMinor].join('|')).sort()
  return original.orgId === reversal.orgId && original.currency === reversal.currency &&
    original.environment === reversal.environment && reversal.reversalOf === original.id &&
    JSON.stringify(keys(original,false)) === JSON.stringify(keys(reversal,true))
}

export function buildReconciliation(data: AppData, openings = openingCandidates(data)): ReconItem[] {
  const ledger = data.ledger
  const flags = ledger.flags.adapters
  const items: ReconItem[] = []
  const add = (it: Omit<ReconItem, 'resolved'>): void => {
    const review = latestReview(ledger, it.key)
    const material = it.state === 'mismatch' || it.state === 'pending' || it.group === 'integrity' || it.group === 'fees' || it.group === 'treasury' || it.reason === 'sale_cogs_review' || it.reason === 'no_evidence' || it.reason === 'unallocated_receipt' || it.reason === 'settlement_missing'
    const decision = review?.decision === 'dismissed' ? (material ? { reviewed: review } : { resolved: review }) : {}
    items.push({ ...it, ...decision })
  }

  // ----- Livro-Caixa x razão ----------------------------------------------------------------------------------------
  const byCash = new Map<string, JournalEntry[]>()
  for (const j of ledger.journal) {
    const id = j.links.cashEntryId
    if (id) byCash.set(id, [...(byCash.get(id) ?? []), j])
  }
  const cashIds = new Set(data.entries.map((e) => e.id))
  const cashNet = (js: JournalEntry[]): bigint => {
    let net = 0n
    for (const j of js) {
      for (const l of j.lines) {
        if (['cash', 'usdc_gateway', 'usdc_wallet'].includes(accountByCode(ledger, l.accountCode)?.subtype ?? '')) net += l.side === 'debit' ? BigInt(l.amountMinor) : -BigInt(l.amountMinor)
      }
    }
    return net
  }
  // Refunds carry the sale ID. The reversal retains the original journal's cash-entry link.
  const refunded = new Map<string,JournalEntry>()
  for (const sale of data.sales.filter(s => s.canceledAt)) {
    const cash = data.entries.filter(e => e.sourceKind === 'sale' && e.sourceId === sale.id && e.environment === sale.environment)
    const incoming = cash.find(e => e.type === 'in' && e.date === sale.date)
    const outgoing = cash.find(e => e.type === 'out' && e.date === sale.canceledAt)
    if (cash.length !== 2 || !incoming || !outgoing || incoming.amount !== sale.total || outgoing.amount !== sale.total) continue
    const journals = ledger.journal.filter(j => j.orgId === ledger.orgId && j.environment === sale.environment && j.links.saleId === sale.id)
    const original = journals.find(j => !j.reversalOf && j.links.cashEntryId === incoming.id)
    const reversal = journals.find(j => j.reversalOf && j.accountingDate === outgoing.date)
    if (journals.length !== 2 || !original || !reversal || !reversesLines(original,reversal) ||
        cashNet([original]) !== fromNumber(incoming.amount,original.currency) ||
        byCash.get(incoming.id)?.length !== 2 || byCash.has(outgoing.id)) continue
    refunded.set(incoming.id,original)
    refunded.set(outgoing.id,reversal)
  }
  // Registros de caixa já associados a um evento pendente (ex.: baixa via USDC aguardando confirmação).
  const awaiting = new Set(ledger.events.filter((ev) => ev.status === 'pending' && typeof ev.payload.cashEntryId === 'string').map((ev) => ev.payload.cashEntryId as string))
  for (const e of data.entries) {
    const base = { key: `cashbook:${e.id}`, group: 'cashbook' as const, label: e.description || e.category, date: e.date, amount: e.amount, refs: { entryId: e.id } }
    const correction = refunded.get(e.id)
    if (correction) {
      add({ ...base, state:'matched', reason:'corrected', currency:correction.currency, refs:{...base.refs,journalId:correction.id} })
      continue
    }
    const js = byCash.get(e.id)
    if (!js) {
      if (awaiting.has(e.id)) add({ ...base, state: 'pending', reason: 'pending_confirmation' })
      else add({ ...base, state: 'review', reason: 'legacy_unledgered' })
      continue
    }
    const currency = js[0]?.currency ?? 'USDC'
    const active = js.filter((j) => !j.reversalOf && !isReversed(ledger, j.id))
    const minor = fromNumber(e.amount, currency)
    const expected = minor === null ? 0n : e.type === 'in' ? minor : -minor
    const refs = { ...base.refs, journalId: active[0]?.id ?? js[0]?.id }
    if (active.length > 1) add({ ...base, currency, refs, state: 'mismatch', reason: 'duplicate_posting' })
    else if (cashNet(js) !== expected) add({ ...base, currency, refs, state: 'mismatch', reason: 'amount_mismatch' })
    else add({ ...base, currency, refs, state: 'matched', reason: 'ok' })
  }
  for (const [cashId, js] of byCash) {
    if (cashIds.has(cashId)) continue
    if (cashNet(js) !== 0n) add({ key: `cashbook:${cashId}:orphan`, group: 'cashbook', state: 'mismatch', reason: 'removed_record', label: cashId, refs: { entryId: cashId, journalId: js[0]?.id }, currency: js[0]?.currency })
  }
  // A canceled order leaves its deposit as a liability until a separately authorized refund.
  for (const order of data.workOrders ?? []) {
    for (const receipt of order.advances ?? []) {
      const base = { key: 'deposit:' + receipt.id, group: 'obligations' as const, label: 'OS ' + order.id + ' · ' + receipt.reference,
        date: receipt.date, currency: order.currency, refs: { saleId: order.saleId } }
      const links = data.accounts.filter(a=>a.environment===order.environment && a.settlements?.some(s=>s.advanceId===receipt.id))
      if (!advanceValid(data, order, receipt) || (order.saleId
        ? links.length!==1 || links[0].sourceId!==order.saleId || links[0].contactId!==order.customerId
        : links.length!==0)) add({...base,state:'mismatch',reason:'economic_mismatch'})
      else if (order.status==='canceled') add({...base,state:'review',reason:'deposit_refund_review'})
    }
  }
  // Candidatos a duplicidade no próprio Livro-Caixa (mesma data, tipo, valor, categoria e descrição).
  const seen = new Map<string, string>()
  for (const e of data.entries) {
    const sig = `${e.date}|${e.type}|${e.amount}|${e.category}|${e.description}`
    const first = seen.get(sig)
    if (first === undefined) seen.set(sig, e.id)
    else add({ key: `dup:${e.id}`, group: 'cashbook', state: 'review', reason: 'duplicate_candidate', label: e.description || e.category, date: e.date, amount: e.amount, refs: { entryId: e.id } })
  }

  // ----- Vendas ------------------------------------------------------------------------------------------------------
  if (flags.sales) {
    for (const s of data.sales) {
      const original = eventFor(ledger.events, `sale:${s.id}:recorded`)
      const candidates = ledger.events.filter((e) => e.type === 'sale.recorded' && e.source.recordId === s.id && activeJournal(ledger, e))
      const ev = candidates[0] ?? original
      const base = { key: `sale:${s.id}`, group: 'sales' as const, label: s.customerName, date: s.date, amount: s.total, refs: { saleId: s.id } }
      if (s.cogsStatus === 'pending_review' && !s.canceledAt) {
        add({ ...base, key: base.key + ':cogs', state: 'review', reason: 'sale_cogs_review', amount: undefined })
      }
      if (!ev) {
        add({ ...base, state: 'review', reason: 'sale_missing' })
        continue
      }
      const refs = { ...base.refs, journalId: ev.journalEntryId }
      const currency = ev.currency
      const entry = activeJournal(ledger, ev)
      const amount = fromNumber(s.total, currency)
      const cost = fromNumber(s.cogs, currency)
      const supplement = s.cogsRecoveryId && ledger.events.find(e => e.journalEntryId === s.cogsRecoveryId && e.idempotencyKey === 'sale:'+s.id+':documented-cogs' && e.currency === currency && e.environment === s.environment)
      const supplementalEntry = supplement && activeJournal(ledger,supplement)
      const documented = supplementalEntry ? journalNet(ledger,supplementalEntry,'cogs') : 0n
      const offset = supplementalEntry ? journalNet(ledger,supplementalEntry,'inventory') : 0n
      const shipping = BigInt(s.delivery?.charge??'0')
      const serviceMinor = ev.payload.serviceMinor
      const services = serviceMinor === undefined ? 0n : typeof serviceMinor === 'string' && /^\d+$/.test(serviceMinor) ? BigInt(serviceMinor) : null
      const account = data.accounts.find((a) => a.id === s.accountId)
      const onAccount = !!s.accountId || s.method === 'usdc' || s.method === 'prazo'
      const cash = data.entries.find((e) => e.id === entry?.links.cashEntryId && e.sourceId === s.id && e.sourceKind === 'sale' && e.amount === s.total && e.type === 'in')
      if (candidates.length > 1) add({ ...base, currency, refs, state: 'mismatch', reason: 'duplicate_posting' })
      else if (s.canceledAt && entry) add({ ...base, currency, refs, state: 'review', reason: 'sale_canceled_unreversed' })
      else if (s.canceledAt && original?.journalEntryId && isReversed(ledger, original.journalEntryId)) add({ ...base, currency, refs, state: 'matched', reason: 'corrected' })
      else if (!entry) add({ ...base, currency, refs, state: 'review', reason: 'event_rejected' })
      else if (amount === null || cost === null || services === null || services+shipping > amount ||
        (s.delivery&&(ev.payload.freightSource!==s.delivery.id||ev.payload.shippingMinor!==s.delivery.charge||s.delivery.org!==ledger.orgId)) ||
        ev.amountMinor !== amount.toString() || ev.environment !== s.environment ||
        (onAccount ? !account || account.kind !== 'receivable' || account.amount !== s.total || (account.currency && account.currency !== currency) || entry.links.accountId !== account.id : !cash) ||
        journalNet(ledger, entry, onAccount ? 'receivable' : 'cash') !== amount || journalNet(ledger, entry, 'revenue_sales') !== services + shipping - amount || journalNet(ledger,entry,'revenue_other')!==-shipping || journalNet(ledger, entry, 'revenue_services') !== -services ||
        documented === null || offset === null || (s.cogsRecoveryId && !supplementalEntry) || journalNet(ledger, entry, 'cogs') !== cost - documented || journalNet(ledger, entry, 'inventory') !== -cost - offset) {
        add({ ...base, currency, refs, state: 'mismatch', reason: 'economic_mismatch' })
      } else if (!s.cogsStatus) add({ ...base, currency, refs, state: 'matched', reason: ev.payload.correctsEntryId ? 'corrected' : 'ok' })
    }
  }

  // ----- Compras -----------------------------------------------------------------------------------------------------
  for (const p of data.purchases) {
    const base = { key: `purchase:${p.id}`, group: 'purchases' as const, label: p.supplierName, date: p.date, amount: p.total, refs: { purchaseId: p.id } }
    const ev = eventFor(ledger.events, `purchase:${p.id}:recorded`)
    if (!p.stockPosted) add({ ...base, state: 'pending', reason: 'pending_confirmation' }) // aguarda o recebimento da mercadoria
    else if (!ev) add({ ...base, state: 'review', reason: 'purchase_missing' })
    else if (ev.status !== 'posted') add({ ...base, currency: ev.currency, state: 'review', reason: 'event_rejected', refs: base.refs })
    else {
      const records = ledger.events.filter((e) => e.type === 'purchase.recorded' && e.source.recordId === p.id && e.environment === p.environment)
      const activeRecords = records.filter(e => !records.some(other => other.payload.correctsEntryId === e.journalEntryId &&
        e.journalEntryId && isReversed(ledger, e.journalEntryId) && activeJournal(ledger, other)))
      const receipts = data.receipts.filter((r) => r.purchaseId === p.id && r.stockMode === 'posted')
      const expected = receipts.length ? receipts.reduce((n, r) => n + (r.acquisitionValue ?? NaN), 0) : p.total
      const account = data.accounts.find((a) => a.sourceId === p.id && a.source === 'purchase')
      let value = 0n
      const valid = activeRecords.length > 0 && activeRecords.every((r) => {
        const entry = activeJournal(ledger, r)
        if (!entry || entry.currency !== ev.currency || (account?.currency && account.currency !== entry.currency)) return false
        const inventory = journalNet(ledger, entry, 'inventory')
        const payable = journalNet(ledger, entry, 'payable')
        const advance = journalNet(ledger, entry, 'supplier_advance')
        const cash = journalNet(ledger, entry, 'cash')
        const f=p.inbound
        const part=f ? (r.payload.receiptId?receipts.find(v=>v.id===r.payload.receiptId)?.freightMinor:f.cost):'0'
        if(part===undefined||inventory===null||payable===null||advance===null||cash===null)return false
        const supplier=f?.terms.provider==='supplier'&&f.terms.payment!=='existing'
        const exp=supplier&&f?.terms.treatment==='expense'?BigInt(part):0n
        const transit=!supplier&&f?.terms.treatment==='inventory'?BigInt(part):0n
        const invoice=inventory+exp-transit
        if((f&&(f.org!==ledger.orgId||r.payload.freightSource!==f.id||journalNet(ledger,entry,'expense_freight')!==exp||journalNet(ledger,entry,'freight_transit')!==-transit))||
          invoice.toString()!==r.amountMinor||
          (account?entry.links.accountId!==account.id||payable+advance!==-invoice:!entry.links.cashEntryId||cash!==-invoice))return false
        value+=invoice
        return true
      })
      const matches = valid && (p.inbound&&receipts.length
        ?receipts.every(v=>v.acquisitionValue!==undefined&&fromNumber(v.acquisitionValue,ev.currency)!==null)&&
          value===receipts.reduce((n,v)=>n+fromNumber(v.acquisitionValue!,ev.currency)!,0n)
        :value === fromNumber(expected, ev.currency))
      if (p.awaitsReceipt && (p.receivedQty ?? 0) >= p.items.reduce((sum, i) => sum + i.qty, 0) && account) {
        const remaining = ledger.events.filter((e) => e.payload.accountId === account.id && e.environment === p.environment && e.currency === ev.currency)
          .reduce((sum, e) => { const j = activeJournal(ledger, e); return sum + (j ? journalNet(ledger, j, 'supplier_advance') ?? 0n : 0n) }, 0n)
        if (remaining !== 0n) {
          add({ ...base, currency: ev.currency, state: 'mismatch', reason: 'advance_remaining' })
          continue
        }
      }
      add({ ...base, currency: ev.currency, state: matches ? 'matched' : Number.isFinite(expected) ? 'mismatch' : 'review',
        reason: matches ? 'ok' : 'economic_mismatch', refs: { ...base.refs, journalId: ev.journalEntryId } })
    }
  }

  // ----- Contas a pagar/receber ----------------------------------------------------------------------------------------
  for (const a of data.accounts) {
    const enabled = a.source === 'payroll' ? (flags.payroll || flags.payables || data.treasuryOps.some(o=>o.accountId===a.id)) : flags.payables
    if (!enabled) continue
    const outstanding = accountOutstanding(a)
    const linkedOps = data.treasuryOps.filter(o => o.accountId === a.id && o.txHash)
    const linkedOp = linkedOps.length === 1 ? linkedOps[0] : undefined
    const base = { key: `account:${a.id}`, group: 'obligations' as const, label: a.description, date: a.paidAt ?? a.dueDate, amount: outstanding, refs: { accountId: a.id, opId: linkedOp?.id, txHash: linkedOp?.txHash } }
    const unproven = data.requests.some((r) => r.accountId === a.id && r.paymentRail === 'gateway_direct' && r.status === 'paid' &&
      (!r.depositEvidence || !r.txHash || !referencesHash(r.depositEvidence.txHash, r.txHash)))
    if (unproven) {
      add({ ...base, state: 'pending', reason: 'no_evidence' })
      continue
    }
    if (a.source === 'purchase' && linkedOps.some(o => o.reviewReason === 'already_settled' ||
      (o.supplierFundingCorrection && !supplierFundingPlan(data,o)?.resolved))) {
      add({...base,state:'mismatch',reason:'supplier_payment_unallocated'})
      continue
    }
    const origins = activeObligations(ledger, a.id).filter((o) => o.subtype === (a.source === 'payroll' ? 'payroll_payable' : a.kind) &&
      (!a.currency || o.event.currency === a.currency) && (!a.environment || o.event.environment === a.environment) &&
      (!a.sourceId || o.event.source.recordId === a.sourceId))
    const currency = a.currency ?? origins[0]?.event.currency
    const order = a.source === 'purchase' && data.purchases.find((p) => p.id === a.sourceId && p.awaitsReceipt)
    const constituted = origins.reduce((sum, o) => sum + BigInt(o.event.amountMinor), 0n)
    if (!origins.length || !currency) {
      add({ ...base, state: order && !order.stockPosted ? 'pending' : 'review', reason: order && !order.stockPosted ? 'pending_confirmation' : 'obligation_missing' })
      continue
    }
    if (order && constituted < (fromNumber(a.amount, currency) ?? 0n)) {
      add({ ...base, currency, state: 'pending', reason: 'partial_payment' })
      continue
    }
    if (constituted !== fromNumber(a.amount, currency)) {
      add({ ...base, currency, state: 'mismatch', reason: 'amount_mismatch' })
      continue
    }
    if ((a.source==='payroll' && linkedOps.some(o=>o.unallocatedAmount)) || payrollNeedsProof(data,a)) {
      add({...base,state:'review',reason:'economic_mismatch'}); continue
    }
    const settlements = a.settlements ?? []
    const evidence = a.treasuryTx ? { explorerUrl: a.treasuryTx } : {}
    if (settlements.length === 0) {
      if (a.status === 'open') {
        add({ ...base, ...(currency ? { currency } : {}), state: 'matched', reason: 'ok' })
        continue
      }
      // Liquidação legada (sem lista de liquidações): mantém a verificação antiga da sequência 1.
      const settle = eventFor(ledger.events, `account:${a.id}:settle:1`)
      if (!settle) add({ ...base, ...(currency ? { currency } : {}), state: 'review', reason: 'settlement_missing' })
      else if (settle.status === 'pending') add({ ...base, key: `${EVENT_ITEM_PREFIX}${settle.idempotencyKey}`, ...(currency ? { currency } : {}), refs: { ...base.refs, eventKey: settle.idempotencyKey, ...evidence }, state: 'pending', reason: 'pending_confirmation' })
      else if (settle.status === 'posted') {
        const entry = activeJournal(ledger, settle)
        const value = fromNumber(a.amount, currency)
        const proved = linkedOps.some(o => !ownDestination(o,data.settings.treasuryDepositors?.mainnet ?? data.settings.treasuryRecipients?.mainnet) && o.status === 'confirmed' && o.receiptEvidence?.gatewayProof && o.reviewReason !== 'evidence_reused' && referencesHash(a.treasuryTx,o.txHash!)) || data.requests.some(r => r.accountId === a.id && r.depositEvidence && receiptJournalMatches(data,r))
        const valid = entry && entry.currency === currency && entry.links.accountId === a.id && value !== null &&
          journalNet(ledger, entry, a.treasuryTx ? 'usdc_gateway' : 'cash') === (a.kind === 'receivable' ? value : -value) &&
          (!a.treasuryTx || proved)
        add({ ...base, currency, refs: { ...base.refs, journalId: settle.journalEntryId, ...evidence },
          state: valid ? 'matched' : 'review', reason: valid ? 'ok' : 'economic_mismatch' })
      }
      else add({ ...base, ...(currency ? { currency } : {}), state: 'review', reason: 'event_rejected' })
      continue
    }
    // Liquidações (parciais ou totais): cada uma deve ter um evento correspondente.
    let invalid = false
    let missing = 0
    let pending = 0
    const firstPending = settlements.map((s) => eventFor(ledger.events, `account:${a.id}:settle:${s.sequence}`)).find((e) => e?.status === 'pending')
    for (const s of settlements) {
      const ev = eventFor(ledger.events, `account:${a.id}:settle:${s.sequence}`)
      if (!ev) missing += 1
      else if (ev.status === 'pending') pending += 1
      else {
        const entry = activeJournal(ledger, ev)
        const amount = fromNumber(s.amount, currency)
        if(s.advanceId){
          const original=ledger.events.find(e=>e.type==='customer.advance'&&e.payload.advanceId===s.advanceId&&e.environment===a.environment&&e.currency===currency)
          const initial=original&&activeJournal(ledger,original)
          if(a.kind!=='receivable'||!entry||!original||!initial||amount===null||entry.links.accountId!==a.id||
            ev.payload.advanceId!==s.advanceId||ev.payload.workOrderId!==original.payload.workOrderId||
            ev.payload.customerId!==a.contactId||original.payload.customerId!==a.contactId||original.amountMinor!==String(amount)||
            journalNet(ledger,initial,'customer_advance')!==-amount||journalNet(ledger,entry,'customer_advance')!==amount||
            journalNet(ledger,entry,'receivable')!==-amount||journalNet(ledger,entry,'cash')!==0n)invalid=true
          continue
        }
        const recovered = linkedOps.find(o=>o.payrollRecovery?.originalSettlementId===s.id && o.settlementId===s.id && o.status==='confirmed' &&
          o.receiptEvidence?.gatewayProof && o.txHash && ev.payload.txRef===o.txHash)
        const rail = recovered ? 'usdc_gateway' : s.rail ?? (s.treasuryTx ? 'usdc_gateway' : 'cash')
        const expected = amount === null ? null : a.kind === 'receivable' ? amount : -amount
        const proved = linkedOps.some(o => !ownDestination(o,data.settings.treasuryDepositors?.mainnet ?? data.settings.treasuryRecipients?.mainnet) && o.status === 'confirmed' && o.receiptEvidence?.gatewayProof && o.reviewReason !== 'evidence_reused' && referencesHash(s.treasuryTx,o.txHash!))
        if (!entry || entry.currency !== currency || entry.links.accountId !== a.id || ev.amountMinor !== amount?.toString() ||
            journalNet(ledger, entry, rail) !== expected ||
            (s.treasuryTx && !proved && !data.requests.some((r) => r.accountId === a.id && r.depositEvidence && referencesHash(s.treasuryTx, r.depositEvidence.txHash) && receiptJournalMatches(data, r)))) invalid = true
      }
    }
    if (invalid) add({ ...base, currency, state: 'mismatch', reason: 'economic_mismatch' })
    else if (missing > 0) add({ ...base, ...(currency ? { currency } : {}), state: 'review', reason: 'settlement_missing' })
    else if (pending > 0 && firstPending) add({ ...base, key: `${EVENT_ITEM_PREFIX}${firstPending.idempotencyKey}`, ...(currency ? { currency } : {}), refs: { ...base.refs, eventKey: firstPending.idempotencyKey, ...evidence }, state: 'pending', reason: 'pending_confirmation' })
    else if (a.status === 'open') add({ ...base, ...(currency ? { currency } : {}), state: 'pending', reason: 'partial_payment' })
    else add({ ...base, ...(currency ? { currency } : {}), state: 'matched', reason: 'ok' })
  }

  // ----- Tesouraria (Circle Gateway) -----------------------------------------------------------------------------------
  for (const op of data.treasuryOps) {
    const refs = { opId: op.id, ...(op.txHash ? { txHash: op.txHash } : {}), ...(op.explorerUrl ? { explorerUrl: op.explorerUrl } : {}) }
    const base = { key: `treasury:${op.id}`, group: 'treasury' as const, label: op.note || op.kind, date: op.date, amount: Number(op.amount) || 0, currency: 'USDC' as const, refs }
    if (op.kind==='spend' && op.status==='confirmed' && op.receiptEvidence?.gatewayProof && !op.burnFee)
      add({...base,key:'burn-fee:'+op.id, group:'fees',state:'pending',reason:'no_evidence',label:'GatewayBurned · '+(op.note || op.id)})
    if(op.kind==='spend' && op.status==='confirmed' && op.receiptEvidence?.gatewayProof && !attributable(data,op))
      add({...base,key:'funding:'+op.id,state:'review',reason:'economic_mismatch'})
    if (op.accountId && ownDestination(op,data.settings.treasuryDepositors?.mainnet ?? data.settings.treasuryRecipients?.mainnet)) {
      add({ ...base, state:'review', reason:'economic_mismatch' })
      continue
    }
    if (op.accountId && op.txHash && (!op.receiptEvidence?.gatewayProof || op.reviewReason === 'evidence_reused')) {
      add({ ...base, state: 'review', reason: 'no_evidence' })
    }
    if (op.accountId && data.accounts.some(a=>a.id === op.accountId && a.source === 'purchase') &&
        (op.reviewReason === 'already_settled' || op.reviewReason === 'evidence_reused' || op.supplierFundingCorrection)) {
      const plan = supplierFundingPlan(data,op)
      const reused = evidenceUsedElsewhere(data,op)
      add({...base,key:'allocation:'+op.id,refs:{...refs,accountId:op.accountId,journalId:plan?.original.id},
        state:plan?.resolved ? 'matched' : 'mismatch',reason:plan?.resolved ? 'corrected' : reused ? 'supplier_evidence_reused' :
          plan ? 'supplier_funding_mismatch' : 'supplier_payment_unallocated'})
      continue
    }
    if (op.accountId && (op.unallocatedAmount || op.reviewReason==='funding_identity' || op.payrollAuthorization && !op.txHash)) {
      add({...base,key:'allocation:'+op.id,state:'review',reason:op.txHash ? 'economic_mismatch':'no_evidence'})
    }
    if (op.accountId) continue // acompanhado pela baixa da conta (item de obrigações)
    const withdrawal = ownDestination(op,data.settings.treasuryDepositors?.mainnet ?? data.settings.treasuryRecipients?.mainnet)
    if (op.kind !== 'deposit' && !withdrawal) {
      add({ ...base, state: 'review', reason: 'needs_classification' })
      continue
    }
    if (!flags.treasury) {
      add({ ...base, state: 'review', reason: 'legacy_unledgered' })
      continue
    }
    if (!op.txHash) {
      add({ ...base, state: 'review', reason: 'no_evidence' })
      continue
    }
    const ev = ledger.events.find((e) => e.payload.opId === op.id)
    if (!ev) add({ ...base, state: 'review', reason: 'legacy_unledgered' })
    else if (ev.status === 'pending') add({ ...base, key: `${EVENT_ITEM_PREFIX}${ev.idempotencyKey}`, refs: { ...refs, eventKey: ev.idempotencyKey }, state: 'pending', reason: 'pending_confirmation' })
    else if (ev.status === 'posted') {
      const entry = activeJournal(ledger, ev)
      const amount = fromNumber(Number(op.amount), 'USDC')
      const valid = entry && amount !== null && amount > 0n && entry.currency === 'USDC' && ev.payload.txHash === op.txHash &&
        journalNet(ledger, entry, 'usdc_gateway') === (withdrawal ? -amount : amount) && journalNet(ledger, entry, 'usdc_wallet') === (withdrawal ? amount : -amount) &&
        (op.status === 'confirmed' && !!op.receiptEvidence?.gatewayProof && op.reviewReason !== 'evidence_reused')
      add({ ...base, refs: { ...refs, journalId: ev.journalEntryId }, state: valid ? 'matched' : 'review', reason: valid ? 'ok' : 'economic_mismatch' })
    }
    else add({ ...base, state: 'review', reason: 'event_rejected' })
  }

  // ----- Taxas ---------------------------------------------------------------------------------------------------------
  for (const f of ledger.fees) {
    const key = `fee:${f.dedupeKey}`
    const amount = Number(f.amountMinor) / 10 ** (f.currency === 'USDC' ? 6 : 2)
    const common = { key, group: 'fees' as const, label: `${f.kind} · ${f.source.module}`, date: businessDate(f.confirmedAt ?? f.createdAt, data.settings.accountingTimeZone), amount, currency: f.currency, refs: { ...(f.relatedRef ? { txHash: f.relatedRef } : {}) } }
    if (f.status === 'estimated') { add({ ...common, state: 'pending', reason: 'fee_estimated' }); continue }
    const postings = ledger.events.filter(e => e.orgId === ledger.orgId && e.environment === f.environment &&
      e.type === 'fee.confirmed' && e.payload.feeRecord === f.id && e.currency === f.currency && e.amountMinor === f.amountMinor)
    const entry = postings.length === 1 && activeJournal(ledger, postings[0])
    const booked = entry && /^\d+$/.test(f.amountMinor) && BigInt(f.amountMinor) > 0n &&
      journalNet(ledger, entry, FEE_SUBTYPE[f.kind]) === BigInt(f.amountMinor) &&
      journalNet(ledger, entry, f.paidFrom) === -BigInt(f.amountMinor)
    const burn = data.treasuryOps.find(o => o.burnFee && o.burnFee.txHash === f.relatedRef &&
      o.burnFee.feeMinor === f.amountMinor && o.burnFee.transferSpecHash === f.source.recordId &&
      o.receiptEvidence?.gatewayProof?.transferSpecHash === o.burnFee.transferSpecHash &&
      o.burnFee.payer.toLowerCase() === o.wallet?.toLowerCase() && attributable(data,o))
    const evidenced = f.evidenceKind === 'gateway_burn' ? !!burn : !!f.relatedRef?.trim()
    add({ ...common, refs:{...common.refs,...(entry ? {journalId:entry.id} : {})}, state: booked && evidenced ? 'matched' : 'review',
      reason: !evidenced ? 'no_evidence' : booked ? 'ok' : 'economic_mismatch' })
  }

  for (const m of openings) {
    add({ key: 'opening:' + m.id, label: data.products.find((p) => p.id === m.productId)?.name ?? m.id,
      date: m.date, group: 'integrity', state: 'review', reason: 'opening_missing', refs: { moveId: m.id } })
  }
  for (const s of data.shipments) {
    if (s.direction !== 'inbound' || s.returnId || !s.receiptId || s.orderRef?.kind !== 'purchase') continue
    const complete = receiptCompletesShipment(data, s)
    if (s.status === 'ready' || (s.status === 'delivered' && !complete)) add({ key: 'shipment:' + s.id, label: s.id + ' · ' + s.receiptId,
      state: complete || s.status === 'delivered' ? 'mismatch' : 'pending', reason: 'shipment_incomplete', group: 'purchases', refs: { shipmentId: s.id, receiptId: s.receiptId, purchaseId: s.orderRef.id } })
  }
  for (const r of data.receipts) {
    const dates = new Set(data.moves.filter((m) => m.environment === r.environment && m.note === r.id + ' · ' + r.shipmentId).map((m) => m.date))
    const date = r.accountingDate ?? (dates.size === 1 ? [...dates][0] : undefined)
    const e = ledger.events.find((ev) => ev.type === 'purchase.recorded' && ev.payload.receiptId === r.id && ev.environment === r.environment && activeJournal(ledger, ev))
    if (date && e && date !== e.accountingDate) add({ key: 'receipt-date:' + r.id, group: 'purchases', state: 'mismatch',
      reason: 'receipt_date_mismatch', date, label: r.id + ' · ' + e.accountingDate, refs: { receiptId: r.id, journalId: e.journalEntryId, purchaseId: r.purchaseId } })
  }
  for (const r of data.requests) {
    if (r.paymentRail !== 'gateway_direct' || r.status !== 'paid') continue
    const base = { group: 'treasury' as const, label: r.description, currency: 'USDC' as const, refs: { requestId: r.id, accountId: r.accountId, txHash: r.txHash } }
    if (!r.depositEvidence || !receiptJournalMatches(data, r)) add({ ...base, key: 'credit:' + r.id,
      state: r.depositEvidence ? 'review' : 'pending', reason: r.depositEvidence ? 'settlement_missing' : 'no_evidence' })
    const delta = depositDifference(data, r)
    if (r.depositEvidence && delta !== 0n && !differencePlan(data, r.id)?.resolved) add({ ...base, key: 'difference:' + r.id, state: 'review',
      amount: delta !== undefined ? Number(delta) / 1e6 : undefined, reason: 'unallocated_receipt' })
  }

  // Historical product costs have no currency snapshot. Compare only a single ledger currency.
  const stockEntries = ledger.journal.filter((j) => j.orgId === ledger.orgId && j.environment === 'mainnet' &&
    j.lines.some((l) => accountByCode(ledger, l.accountCode)?.subtype === 'inventory'))
  const currencies = new Set(stockEntries.map((j) => j.currency))
  const products = data.products.filter((p) => p.environment === 'mainnet')
  if (products.length) {
    const cur = data.settings.currency
    const value = fromNumber(inventoryInReportingCurrency(data, products), cur)
    const accounted = stockEntries.reduce((n, j) => n + (journalNet(ledger, j, 'inventory') ?? 0n), 0n)
    const comparable = value !== null && (currencies.size === 0 || (currencies.size === 1 && currencies.has(cur)))
    if (!comparable || value !== accounted) {
      add({ key: 'inventory:mainnet', group: 'integrity', state: 'review', reason: 'inventory_difference',
        label: '1200', amount: comparable ? toDisplayNumber(value - accounted, cur) : undefined, currency: cur,
        refs: openings.length === 1 ? {moveId:openings[0].id} : {} })
    }
  }

  // ----- Integridade -----------------------------------------------------------------------------------------------------
  for (const j of ledger.journal) {
    if (j.orgId !== ledger.orgId) continue
    if (j.reversalOf) {
      const original = ledger.journal.find(o => o.id === j.reversalOf && !o.reversalOf)
      if (!original || !reversesLines(original,j) || ledger.journal.filter(o => o.orgId === ledger.orgId && o.reversalOf === j.reversalOf).length !== 1)
        add({key:'reversal:'+j.id,group:'integrity',state:'mismatch',reason:'economic_mismatch',label:j.memo,date:j.accountingDate,currency:j.currency,refs:{journalId:j.id}})
    }
    let d = 0n
    let c = 0n
    for (const l of j.lines) {
      if (l.side === 'debit') d += BigInt(l.amountMinor)
      else c += BigInt(l.amountMinor)
    }
    if (d !== c) add({ key: `je:${j.id}`, group: 'integrity', state: 'mismatch', reason: 'unbalanced', label: j.memo, date: j.accountingDate, currency: j.currency, refs: { journalId: j.id } })
  }
  for (const e of ledger.events) {
    if ((e.status === 'rejected' || e.status === 'failed') && !items.some((i) => i.refs.eventKey === e.idempotencyKey)) {
      add({ key: `rej:${e.idempotencyKey}`, group: 'integrity', state: 'review', reason: 'event_rejected', label: `${e.type} · ${e.error ?? ''}`, date: e.accountingDate, currency: e.currency, refs: { eventKey: e.idempotencyKey } })
    }
  }
  return items
}

export function summarize(items: ReconItem[]): ReconSummary {
  const s: ReconSummary = { matched: 0, pending: 0, mismatch: 0, review: 0, resolved: 0, total: items.length }
  for (const it of items) {
    if (it.resolved) s.resolved += 1
    else s[it.state] += 1
  }
  return s
}
