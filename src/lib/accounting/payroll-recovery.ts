import type { AppData } from '../types'
import { payrollMonth, sameAddress, attributable } from '../payroll-payment'
import { businessDate } from '../business-date'
import { gatewayOperationProof } from '../gateway-operation-proof'
import { gatewayBurnFee, type FeeReceipts } from './gateway-burn-fee'
import { can } from './auth'
import { activeObligations, activeJournal } from './obligations'
import { isDateClosed, postEvent, withAudit, type Ctx } from './engine'
import { fromNumber, parseMinor, toDisplayNumber } from './money'

export type PayrollAction =
  | { kind: 'salary_accrual' | 'funding_document' | 'salary_not_submitted'; id: string; document: string }
  | { kind: 'salary_link'; id: string; document: string; reads: FeeReceipts }

export function recoverPayroll(d: AppData, action: PayrollAction, ctx: Ctx): AppData {
  const document = action.document.trim()
  if (ctx.actor.kind !== 'user' || !can(ctx.actor.role, 'entry.post') || document.length < 3) return d
  const op = d.treasuryOps.find((o) => o.id === action.id && o.kind === 'spend')
  if (action.kind === 'funding_document') {
    if (
      !op?.wallet ||
      !op.txHash ||
      !op.receiptEvidence?.gatewayProof ||
      !sameAddress(op.receiptEvidence.gatewayProof.depositor, op.wallet) ||
      op.status !== 'confirmed' ||
      op.reviewReason === 'evidence_reused' ||
      attributable(d, op)
    )
      return d
    const fundingDocument = { orgId: d.ledger.orgId, depositor: op.wallet, txHash: op.txHash, reference: document }
    return {
      ...d,
      ledger: withAudit(d.ledger, ctx, 'review.recorded', op.id + ' · ' + document),
      treasuryOps: d.treasuryOps.map((o) => (o.id === op.id ? { ...o, fundingDocument } : o)),
    }
  }
  if (action.kind === 'salary_not_submitted') {
    if (
      !op?.payrollAuthorization ||
      op.payrollAuthorization.orgId !== d.ledger.orgId ||
      op.txHash ||
      op.transferId ||
      op.receiptEvidence ||
      op.status === 'failed'
    )
      return d
    return {
      ...d,
      ledger: withAudit(d.ledger, ctx, 'review.recorded', op.id + ' · ' + document),
      treasuryOps: d.treasuryOps.map((o) =>
        o.id === op.id ? { ...o, status: 'failed', reviewReason: 'documented_non_submission' } : o,
      ),
    }
  }
  const id = action.kind === 'salary_accrual' ? action.id : op?.accountId
  const a = d.accounts.find(
    (x) =>
      x.id === id && x.environment === 'mainnet' && x.kind === 'payable' && x.source === 'payroll' && !x.canceledAt,
  )
  if (!a?.employeeId || !a.currency) return d
  const employee = d.employees.find((e) => e.id === a.employeeId && e.environment === a.environment)
  const month = payrollMonth(a),
    principal = parseMinor(String(a.amount), a.currency)
  if (
    !employee ||
    !month ||
    !principal ||
    principal <= 0n ||
    d.accounts.some(
      (x) =>
        x.id !== id &&
        x.employeeId === a.employeeId &&
        x.environment === a.environment &&
        x.source === 'payroll' &&
        !x.canceledAt &&
        payrollMonth(x) === month,
    )
  )
    return d
  const base = {
    orgId: d.ledger.orgId,
    environment: 'mainnet' as const,
    currency: a.currency,
    source: { module: 'payroll' as const, recordId: a.id },
    confirmation: 'confirmed' as const,
  }
  const payload = { accountId: a.id, employeeId: employee.id, month, document }
  if (action.kind === 'salary_accrual') {
    const date = month + '-01'
    if (
      isDateClosed(d.ledger, date, 'mainnet') ||
      d.ledger.events.some(
        (e) => e.payload.accountId === a.id && ['payroll.accrued', 'payable.created'].includes(e.type),
      )
    )
      return d
    const result = postEvent(
      d.ledger,
      {
        ...base,
        type: 'payroll.accrued',
        idempotencyKey: 'payroll:' + id + ':accrued',
        accountingDate: date,
        occurredAt: ctx.now,
        amountMinor: principal.toString(),
        payload,
      },
      ctx,
    )
    return result.ok && result.entryId && !result.duplicate ? { ...d, ledger: result.ledger } : d
  }
  if (
    action.kind !== 'salary_link' ||
    !op ||
    op.payrollRecovery ||
    !op.txHash ||
    !op.recipient ||
    op.settlementId ||
    !attributable(d, op) ||
    a.status !== 'paid' ||
    a.currency !== 'USDC' ||
    a.settlements?.length !== 1 ||
    !sameAddress(a.payrollBeneficiary ?? employee.wallet, op.recipient) ||
    sameAddress(op.recipient, op.wallet)
  )
    return d
  const origin = activeObligations(d.ledger, a.id)
  if (origin.length !== 1 || origin[0].subtype !== 'payroll_payable' || origin[0].amount !== principal) return d
  const burn = gatewayBurnFee(op, action.reads)
  if (
    !burn ||
    BigInt(burn.principalMinor) < principal ||
    d.treasuryOps.some(
      (o) =>
        o.id !== op.id &&
        (sameAddress(o.txHash, op.txHash) ||
          sameAddress(o.receiptEvidence?.gatewayProof?.transferSpecHash, burn.transferSpecHash)),
    ) ||
    d.requests.some((r) => sameAddress(r.txHash, op.txHash))
  )
    return d
  const s = a.settlements[0]
  const cash = d.entries.filter(
    (e) => e.sourceId === a.id && e.settlementId === s.id && e.environment === a.environment,
  )
  if (
    s.verified ||
    s.treasuryTx ||
    s.rail ||
    fromNumber(s.amount, a.currency) !== principal ||
    cash.length !== 1 ||
    cash[0].type !== 'out' ||
    cash[0].sourceKind !== 'account' ||
    cash[0].category !== a.category ||
    cash[0].amount !== s.amount ||
    d.ledger.events.some(
      (e) =>
        (e.payload.cashEntryId === cash[0].id ||
          e.source.recordId === cash[0].id ||
          e.payload.settlementId === s.id) &&
        activeJournal(d.ledger, e),
    )
  )
    return d
  const at = new Date(Number(action.reads.mint.block.timestamp) * 1000).toISOString(),
    date = businessDate(at, d.settings.accountingTimeZone)
  if (isDateClosed(d.ledger, date, 'mainnet')) return d
  const result = postEvent(
    d.ledger,
    {
      ...base,
      type: 'payroll.paid',
      accountingDate: date,
      occurredAt: at,
      idempotencyKey: 'account:' + id + ':settle:' + s.sequence,
      amountMinor: principal.toString(),
      payload: {
        ...payload,
        settleIn: 'usdc_gateway',
        settlementId: s.id,
        cashEntryId: cash[0].id,
        txRef: op.txHash,
      },
    },
    ctx,
  )
  if (!result.ok || result.duplicate || !result.entryId) return d
  const proven = gatewayOperationProof(op, action.reads.mint.chainId, action.reads.mint)
  const excess = BigInt(burn.principalMinor) - principal
  const receiptEvidence = {
    chainId: proven.chainId,
    blockNumber: proven.blockNumber!.toString(),
    to: op.recipient,
    txHash: op.txHash,
    accountId: id,
    amountMinor: burn.principalMinor,
    gatewayProof: proven.gatewayProof,
  }
  return {
    ...d,
    ledger: result.ledger,
    treasuryOps: d.treasuryOps.map((o) =>
      o.id !== op.id
        ? o
        : {
            ...o,
            receiptEvidence,
            status: 'confirmed',
            settledAt: at,
            settlementId: s.id,
            allocatedAmount: s.amount,
            unallocatedAmount: toDisplayNumber(excess, 'USDC'),
            reviewReason: excess ? 'excess_unallocated' : undefined,
            accountingStatus: excess ? 'requires_review' : 'settled',
            payrollRecovery: { originalSettlementId: s.id, document, actor: ctx.actor.id, at: ctx.now },
          },
    ),
  }
}
