import type { AccountSubtype, LedgerState } from './accounting/types'
import type { WorkOrder, AppData } from './types'
import type { CostDraft, ServiceCost } from './service-costs'

// Keep the ERP's existing financial categories. In particular, the chart groups
// bank and processing charges in expense_fees. Never parse a merchant's description.
export const serviceFees = {
  administrative: { category: 'Outras despesas', account: 'expense_operating' },
  processing: { category: 'Taxas de transação', account: 'expense_fees' },
  banking: { category: 'Taxas bancárias', account: 'expense_fees' },
  tax: { category: 'Impostos e tributos', account: 'expense_tax' },
  network: { category: 'Taxas de rede (gas)', account: 'expense_network' },
  other: { category: 'Outras despesas', account: 'expense_operating' },
} as const satisfies Record<string, { category: string; account: AccountSubtype }>

export type ServiceFee = keyof typeof serviceFees
export const isServiceFee = (v: unknown): v is ServiceFee =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(serviceFees, v)

export function validFeeFields(x: CostDraft) {
  return (
    (x.serviceFee === undefined || (x.category === 'fee' && x.source === 'expense' && isServiceFee(x.serviceFee))) &&
    (x.directTax === undefined || (x.directTax === true && x.serviceFee === 'tax' && x.actual))
  )
}

// Evidence is merchant-declared, not an on-chain verification or a tax determination.
export function documentedFee(kind: unknown, reference: unknown, directTax: unknown) {
  if (!isServiceFee(kind) || typeof reference !== 'string' || !reference.trim() || reference.length > 160) return false
  if (kind === 'tax') return directTax === true && !reference.trim().startsWith('OS-EXP-')
  if (directTax !== undefined) return false
  return kind !== 'network' || (/^0x[0-9a-f]{64}$/i.test(reference) && !/^0x0+$/i.test(reference))
}

export type FeeDecision = {
  serviceFee: ServiceFee
  directTax?: true
  evidence: string
  reason: string
}
export type FeeCorrection = FeeDecision & {
  originalCategory: string
  originalJournal: string
  originalEvent: string
  fromCode: string
  toCode: string
  eventId?: string
  journalId?: string
}

export function correctionFor(o: WorkOrder, id: string) {
  return o.costing?.audit.find((h) => h.action === 'classify' && h.id === id)?.correction
}

export function effectiveFee(o: WorkOrder, r: ServiceCost) {
  return r.serviceFee ?? correctionFor(o, r.id)?.serviceFee
}

export function recordedNetworkFee(ledger: LedgerState, ref: string, environment?: string) {
  const matches = (v: unknown) =>
    typeof v === 'string' && (v.toLowerCase() === ref || v.toLowerCase().endsWith('/' + ref))
  return ledger.events.some(
    (e) =>
      e.orgId === ledger.orgId &&
      (!e.environment || !environment || e.environment === environment) &&
      e.status === 'posted' &&
      (e.payload.feeKind === 'network' || e.payload.serviceFee === 'network') &&
      [e.payload.txRef, e.payload.txHash, e.payload.relatedRef, e.payload.reference].some(matches) &&
      !ledger.journal.some((j) => j.orgId === ledger.orgId && j.reversalOf && j.reversalOf === e.journalEntryId),
  )
}
export function networkAlreadyRecorded(d: AppData, o: WorkOrder, ref: string) {
  return recordedNetworkFee(d.ledger, ref.toLowerCase(), o.environment)
}
