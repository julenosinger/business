import type { AppData, PaymentRequest } from '../types'
import { businessDate } from '../business-date'
import { isDateClosed, postEvent, type Ctx } from './engine'
import { parseMinor } from './money'
import { settlementEvent } from './adapters'
import { activeJournal, journalNet } from './obligations'

export const referencesHash = (ref: string | undefined, hash: string): boolean =>
  !!ref && (ref.toLowerCase() === hash.toLowerCase() || ref.toLowerCase().endsWith('/' + hash.toLowerCase()))

export function receiptAllocation(d: AppData, r: PaymentRequest) {
  const a = d.accounts.find((a) => a.id === r.accountId && a.kind === 'receivable' && a.environment === 'mainnet')
  const s = a?.settlements?.filter((s) => !!r.txHash && referencesHash(s.treasuryTx, r.txHash) && s.amount === r.fiatAmount)
  if (!a || s?.length !== 1) return
  const settlement = s[0]
  const cash = d.entries.filter((e) => e.environment === a.environment && e.type === 'in' && e.sourceKind === 'account' &&
    e.sourceId === a.id && e.settlementId === settlement.id && e.amount === settlement.amount)
  if (cash.length !== 1) return
  const key = `account:${a.id}:settle:${settlement.sequence}`
  const event = d.ledger.events.find((e) => e.idempotencyKey === key && e.environment === a.environment)
  return { a, settlement, cash: cash[0], event }
}

export function depositDifference(d: AppData, r: PaymentRequest): bigint | undefined {
  const evidence = r.depositEvidence
  if (!evidence || !/^\d+$/.test(evidence.receivedMinor)) return
  const a = d.accounts.find((a) => a.id === r.accountId)
  const commercial = a?.currency === 'USDC' ? parseMinor(String(r.fiatAmount), 'USDC') :
    r.quotedUsdcMinor && /^\d+$/.test(r.quotedUsdcMinor) ? BigInt(r.quotedUsdcMinor) : null
  if (commercial === null || commercial <= 0n) return
  return BigInt(evidence.receivedMinor) - commercial
}

export function receiptJournalMatches(d: AppData, r: PaymentRequest): boolean {
  const ev = receiptAllocation(d, r)?.event
  const j = ev && activeJournal(d.ledger, ev)
  const minor = parseMinor(String(r.fiatAmount), 'USDC')
  return !!j && minor !== null && j.currency === 'USDC' && j.links.accountId === r.accountId &&
    journalNet(d.ledger, j, 'receivable') === -minor && journalNet(d.ledger, j, 'usdc_gateway') === minor
}

export function finishReceiptLedger(d: AppData, r: PaymentRequest, ctx: Ctx): AppData {
  const allocation = receiptAllocation(d, r)
  if (!r.depositEvidence || !allocation || allocation.a.currency !== 'USDC' || !d.ledger.flags.adapters.payables) return d
  const { a, settlement, cash, event } = allocation
  const delta = depositDifference(d, r)
  if (delta === undefined || delta < 0n) return d
  let ledger = d.ledger
  // A posted or reversed entry remains immutable. Historical mismatches require review.
  if (!event || event.status === 'pending' || event.status === 'rejected') {
    if (isDateClosed(ledger, settlement.date, a.environment)) return d
    const generated = settlementEvent(ledger, { accountId: a.id, kind: 'receivable', date: settlement.date,
      amount: settlement.amount, sequence: settlement.sequence, settleIn: 'usdc_gateway' }, 'USDC')
    if (!generated.ok) return d
    const result = postEvent(ledger, { ...generated.draft, occurredAt: r.depositEvidence.creditedAt, environment: a.environment,
      payload: { ...generated.draft.payload, cashEntryId: cash.id, txRef: settlement.treasuryTx!, settlementId: settlement.id } }, ctx)
    if (!result.ok) return d
    ledger = result.ledger
  }
  if (delta > 0n && receiptJournalMatches({ ...d, ledger }, r)) {
    const key = `request:${r.id}:unallocated`
    const date = r.depositAccountingDate ?? businessDate(r.depositEvidence.creditedAt, d.settings.accountingTimeZone)
    if (!ledger.events.some((e) => e.idempotencyKey === key && e.status === 'posted') && !isDateClosed(ledger, date, 'mainnet')) {
      const extra = postEvent(ledger, { orgId: ledger.orgId, idempotencyKey: key, type: 'adjustment', currency: 'USDC',
        amountMinor: delta.toString(), environment: 'mainnet', accountingDate: date, occurredAt: r.depositEvidence.creditedAt,
        source: { module: 'adjustment', recordId: r.id }, confirmation: 'confirmed',
        payload: { debit: 'usdc_gateway', credit: 'unallocated_receipt', reason: 'Unallocated Gateway receipt', requestId: r.id,
          txRef: r.depositEvidence.txHash, creditedMinor: r.depositEvidence.receivedMinor } }, ctx)
      if (extra.ok) ledger = extra.ledger
    }
  }
  return ledger === d.ledger ? d : { ...d, ledger }
}

export function needsReceiptVerification(d: AppData, r: PaymentRequest): boolean {
  if (r.paymentRail !== 'gateway_direct' || r.status !== 'paid' || !r.txHash) return false
  if (!r.depositEvidence) return true
  const allocation = receiptAllocation(d, r)
  if (!allocation || allocation.a.currency !== 'USDC' || !d.ledger.flags.adapters.payables) return false
  return !isDateClosed(d.ledger, allocation.settlement.date, 'mainnet') &&
    ((!allocation.event || ['pending', 'rejected'].includes(allocation.event.status)) ||
    ((depositDifference(d, r) ?? 0n) > 0n && !d.ledger.events.some((e) => e.idempotencyKey === `request:${r.id}:unallocated` && e.status === 'posted')))
}
