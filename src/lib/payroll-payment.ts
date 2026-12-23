import { referencesHash } from './accounting/direct-receipt'
import { activeJournal } from './accounting/obligations'
import type { Account, AppData, TreasuryOp } from './types'
import { gatewayChainEnv } from './network'
import { accountOutstandingMinor } from './account-balances'
import { EXPONENT, formatDecimal, parseMinor, parseRate, toDisplayNumber } from './accounting/money'
import { findFxRate } from './accounting/reviews'
import { businessDate } from './business-date'
import { gatewayDirectDepositor } from './gateway-direct'

export const sameAddress = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase()
export const payrollMonth = (a: Account) =>
  a.competence ?? a.description.match(/(?:^|\s)(\d{4}-(?:0[1-9]|1[012]))$/)?.[1]

export function salaryLimit(d: AppData, a: Account, at: string): bigint | null {
  if (
    !a.currency ||
    [a.amount, ...(a.settlements ?? []).map((s) => s.amount)].some((v) => {
      const n = parseMinor(String(v), a.currency!)
      return n === null || n < 0n || !Number.isSafeInteger(Number(n)) || toDisplayNumber(n, a.currency!) !== v
    })
  )
    return null
  const left = accountOutstandingMinor(a)
  if (!a.currency || left === null || left <= 0n) return null
  if (a.currency === 'USDC') return left
  const fx = findFxRate(d.ledger, 'USDC', a.currency, businessDate(at, d.settings.accountingTimeZone))
  const rate = fx && parseRate(fx.rate)
  return rate && rate.num > 0n
    ? (left * rate.den * 1000000n) / (rate.num * 10n ** BigInt(EXPONENT[a.currency]))
    : null
}

export function paymentPrefill(d: AppData, a: Account, at = new Date().toISOString()) {
  if (a.source !== 'payroll' && a.currency !== 'USDC') return undefined
  const limit = salaryLimit(d, a, at)
  return limit === null ? '' : formatDecimal(limit, 'USDC')
}

export function salaryInFlight(d: AppData, id: string) {
  return d.treasuryOps.some(
    (o) =>
      o.accountId === id &&
      o.kind === 'spend' &&
      o.status !== 'failed' &&
      !(
        o.status === 'confirmed' &&
        o.settlementId &&
        o.receiptEvidence?.gatewayProof &&
        o.accountingStatus === 'partially_settled'
      ),
  )
}

export function gatewaySalary(d: AppData, a: Account) {
  if (a.source !== 'payroll') return false
  const beneficiary =
    a.payrollBeneficiary ??
    d.employees.find((e) => e.id === a.employeeId && e.environment === a.environment)?.wallet
  return !!a.paymentNetwork || salaryInFlight(d, a.id) || (a.currency === 'USDC' && !!beneficiary)
}

export function payrollNeedsProof(d: AppData, a: Account) {
  if (a.source !== 'payroll' || a.status !== 'paid') return false
  const ops = d.treasuryOps.filter((o) => o.accountId === a.id && o.kind === 'spend')
  if (!ops.length && !gatewaySalary(d, a) && !a.treasuryTx) return false
  if (!a.settlements?.length) return true
  return a.settlements.some(
    (s) =>
      !ops.some(
        (o) =>
          o.status === 'confirmed' &&
          o.reviewReason !== 'evidence_reused' &&
          o.settlementId === s.id &&
          o.receiptEvidence?.gatewayProof?.kind === 'spend' &&
          sameAddress(o.txHash, o.receiptEvidence.txHash) &&
          ((s.verified && referencesHash(s.treasuryTx, o.txHash!)) ||
            o.payrollRecovery?.originalSettlementId === s.id) &&
          d.ledger.events.some(
            (ev) =>
              ev.type === 'payroll.paid' &&
              ev.payload.accountId === a.id &&
              ev.payload.settlementId === s.id &&
              activeJournal(d.ledger, ev),
          ),
      ),
  )
}

export function salaryAuthorization(
  d: AppData,
  accountId: string,
  op: Pick<TreasuryOp, 'amount' | 'wallet' | 'recipient' | 'chain' | 'destChain'>,
  at: string,
) {
  const a = d.accounts.find(
    (a) => a.id === accountId && a.source === 'payroll' && a.environment === 'mainnet' && a.kind === 'payable',
  )
  if (
    !a ||
    d.accounts.some(
      (other) =>
        other.id !== a.id &&
        other.source === 'payroll' &&
        other.environment === a.environment &&
        other.employeeId === a.employeeId &&
        payrollMonth(other) === payrollMonth(a) &&
        !other.canceledAt,
    ) ||
    !a.employeeId ||
    !payrollMonth(a) ||
    a.status !== 'open' ||
    a.canceledAt ||
    salaryInFlight(d, accountId)
  )
    return
  const employee = d.employees.find((e) => e.id === a.employeeId && e.environment === a.environment)
  if (!employee) return
  const wallet = a.payrollBeneficiary ?? employee?.wallet
  const amount = parseMinor(op.amount, 'USDC'),
    limit = salaryLimit(d, a, at)
  if (
    !/^0x[0-9a-f]{40}$/i.test(op.wallet ?? '') ||
    !/^0x[0-9a-f]{40}$/i.test(op.recipient ?? '') ||
    !d.ledger.orgId.trim() ||
    (a.paymentNetwork && a.paymentNetwork !== a.environment) ||
    gatewayChainEnv(op.chain) !== 'live' ||
    gatewayChainEnv(op.destChain ?? '') !== 'live' ||
    !sameAddress(op.wallet, gatewayDirectDepositor(d.settings, 'mainnet'))
  )
    return
  if (
    !amount ||
    amount <= 0n ||
    !limit ||
    amount > limit ||
    !op.wallet ||
    !sameAddress(wallet, op.recipient) ||
    sameAddress(op.recipient, op.wallet) ||
    sameAddress(op.recipient, gatewayDirectDepositor(d.settings, 'mainnet'))
  )
    return
  return {
    orgId: d.ledger.orgId,
    employeeId: a.employeeId,
    month: payrollMonth(a)!,
    amountMinor: amount.toString(),
    beneficiary: wallet,
  }
}

export function attributable(d: AppData, op: TreasuryOp) {
  return (
    sameAddress(op.wallet, gatewayDirectDepositor(d.settings, 'mainnet')) ||
    (!!op.fundingDocument &&
      op.fundingDocument.orgId === d.ledger.orgId &&
      sameAddress(op.wallet, op.fundingDocument.depositor) &&
      !!op.txHash &&
      op.fundingDocument.txHash.toLowerCase() === op.txHash.toLowerCase() &&
      !!op.fundingDocument.reference.trim())
  )
}
