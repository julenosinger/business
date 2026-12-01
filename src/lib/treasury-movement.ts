import { activeJournal, journalNet } from './accounting/obligations'
import type { LedgerState } from './accounting/types'
import type { PaymentRequest, TreasuryOp } from './types'
import { gatewayChainIdOf } from './network'
import { businessDate } from './business-date'
import { parseMinor } from './accounting/money'
import { gatewayConfigFor } from './gateway-config'
import { isHexHash } from './accounting/verify'

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
import { movementKind } from './treasury-selectors'

export interface Movement {
  id: string
  kind: ReturnType<typeof movementKind> | 'receipt'
  date: string
  direction: 'in' | 'out'
  minor: bigint | null
  bookedFee?: { minor: bigint; date: string }
  confirmed: boolean
  evidence?: string
  operation?: TreasuryOp
  request?: PaymentRequest
}

const key = (chain: number, hash: string, index: number) => chain + ':' + hash.toLowerCase() + ':' + index
const validIndex = (index: number) => Number.isSafeInteger(index) && index >= 0

/** Each row is a Gateway principal movement. Accounting allocations never add a second flow. */
export function treasuryMovements(
  ops: TreasuryOp[],
  requests: PaymentRequest[],
  depositor?: string | null,
  ledger?: LedgerState,
  institutionalRecipient?: string | null,
): Movement[] {
  const cfg = gatewayConfigFor('mainnet')
  const rows: Movement[] = []
  for (const r of requests) {
    if (r.paymentRail !== 'gateway_direct' || r.status !== 'paid') continue
    if (depositor && !same(depositor, r.depositor)) continue
    const e = r.depositEvidence
    const minor = parseMinor(r.amount, 'USDC')
    const verified =
      !!e &&
      !!r.txHash &&
      isHexHash(r.txHash) &&
      same(e.txHash, r.txHash) &&
      r.chainId === cfg.chainId &&
      e.chainId === r.chainId &&
      same(e.depositor, r.depositor) &&
      same(e.contract, cfg.gatewayWallet) &&
      same(r.recipient, e.contract) &&
      same(e.token, cfg.usdcToken) &&
      isHexHash(e.blockHash) &&
      validIndex(e.logIndex) &&
      minor !== null &&
      minor > 0n &&
      e.receivedMinor === minor.toString()
    rows.push({
      id: 'request:' + r.id,
      request: r,
      kind: 'receipt',
      date: e?.creditedAt ?? r.paidAt ?? r.createdAt,
      minor,
      direction: 'in',
      confirmed: verified,
      evidence: verified ? key(e.chainId, e.txHash, e.logIndex) : undefined,
    })
  }
  for (const op of ops) {
    if (depositor && !same(depositor, op.wallet)) continue
    const e = op.receiptEvidence
    const proof = e?.gatewayProof
    const minor = parseMinor(op.amount, 'USDC')
    const deposit = op.kind === 'deposit'
    const verified =
      op.status === 'confirmed' &&
      [
        undefined,
        'owned_recipient',
        'allocation_recorded',
        'allocation_unposted',
        'already_settled',
        'beneficiary_mismatch',
        'fx_required',
        'obligation_missing',
        'unknown_currency',
        'excess_unallocated', 'funding_identity', 'payroll_accrual_missing',
      ].includes(op.reviewReason) &&
      !!e &&
      !!proof &&
      proof.kind === op.kind &&
      !!op.txHash &&
      isHexHash(op.txHash) &&
      same(e.txHash, op.txHash) &&
      e.chainId === gatewayChainIdOf(deposit ? op.chain : (op.destChain ?? op.chain)) &&
      same(proof.depositor, op.wallet) &&
      same(proof.contract, deposit ? cfg.gatewayWallet : cfg.gatewayMinter) &&
      same(e.to, deposit ? cfg.gatewayWallet : op.recipient) &&
      isHexHash(proof.blockHash) &&
      validIndex(proof.logIndex) &&
      minor !== null &&
      minor > 0n &&
      minor.toString() === e.amountMinor
    const fee = op.burnFee
    const feeRecord = fee && ledger?.fees.find(f => f.evidenceKind === 'gateway_burn' && f.status === 'confirmed' &&
      f.currency === 'USDC' && f.paidFrom === 'usdc_gateway' && f.source.recordId === fee.transferSpecHash &&
      f.relatedRef === fee.txHash && f.amountMinor === fee.feeMinor)
    const entry =
      fee && feeRecord && same(fee.payer, op.wallet) && same(fee.transferSpecHash, proof?.transferSpecHash) &&
      ledger?.events.find(
        (e) =>
          e.type === 'fee.confirmed' &&
          e.environment === 'mainnet' &&
          e.payload.feeRecord === feeRecord.id && e.payload.relatedRef === fee.txHash &&
          e.amountMinor === fee.feeMinor &&
          activeJournal(ledger, e),
      )
    const journal = entry && ledger && activeJournal(ledger, entry)
    const bookedFee =
      verified &&
      fee &&
      ledger &&
      journal &&
      /^\d+$/.test(fee.feeMinor) &&
      journalNet(ledger, journal, 'expense_fees') === BigInt(fee.feeMinor) &&
      journalNet(ledger, journal, 'usdc_gateway') === -BigInt(fee.feeMinor)
        ? { minor: BigInt(fee.feeMinor), date: fee.occurredAt }
        : undefined
    rows.push({
      bookedFee,
      id: 'op:' + op.id,
      operation: op,
      kind: movementKind(op, institutionalRecipient ?? depositor),
      date: proof?.confirmedAt ?? op.settledAt ?? op.date,
      direction: deposit ? 'in' : 'out',
      minor,
      confirmed: verified,
      evidence: verified ? key(e.chainId, e.txHash, proof.logIndex) : undefined,
    })
  }
  // A deposit can be represented both by the Treasury and a charge. Count the canonical event once.
  const byEvidence = new Map<string, Movement>()
  const history: Movement[] = []
  for (const row of rows) {
    const prev = row.evidence && byEvidence.get(row.evidence)
    if (prev) {
      if (
        prev.minor !== row.minor ||
        prev.direction !== row.direction ||
        (prev.request && row.request && prev.request.id !== row.request.id) ||
        (prev.operation?.accountId && row.operation?.accountId && prev.operation.accountId !== row.operation.accountId)
      )
        prev.confirmed = false
      continue
    }
    if (row.evidence) byEvidence.set(row.evidence, row)
    history.push(row)
  }
  return history.sort((a, b) => b.date.localeCompare(a.date))
}

export function movementPeriod(rows: Movement[], days: 7 | 30 | 90, now: Date, zone?: string) {
  const day = 86_400_000
  const end = Date.parse(businessDate(now, zone))
  const start = end - (days - 1) * day
  const count = days === 7 ? 7 : days === 30 ? 15 : 13
  const buckets = Array.from({ length: count }, (_, i) => ({
    start: start + Math.ceil((i * days) / count) * day,
    inflow: 0n,
    outflow: 0n,
  }))
  const total = movementRange(rows, start, end, now, zone, (row, date, minor) => {
    const bucket = buckets[Math.floor((((date - start) / day) * count) / days)]
    if (row.direction === 'in') bucket.inflow += minor
    else bucket.outflow += minor
  })
  return { ...total, buckets }
}

export function movementRange(rows: Movement[], start: number, end: number, now: Date, zone?: string,
  visit?: (row: Movement, date: number, minor: bigint) => void) {
  let inflow = 0n,
    outflow = 0n,
    fees = 0n,
    operations = 0, recorded = 0, pendingOperations = 0, pendingPrincipal = 0n
  for (const row of rows) {
    if (row.confirmed && row.bookedFee) {
      const feeDay = Date.parse(businessDate(row.bookedFee.date, zone))
      if (feeDay >= start && feeDay <= end && Date.parse(row.bookedFee.date) <= now.getTime())
        fees += row.bookedFee.minor
    }
    const stamp = Date.parse(row.date)
    if (!Number.isFinite(stamp) || stamp > now.getTime()) continue
    const date = Date.parse(businessDate(row.date, zone))
    if (date < start || date > end) continue
    recorded++
    if (!row.confirmed || row.minor === null) {
      if (row.operation?.status === 'pending' || row.operation?.status === 'requires_review') {
        pendingOperations++
        if (row.operation.txHash && row.minor !== null) pendingPrincipal += row.minor
      }
      continue
    }
    visit?.(row, date, row.minor)
    if (row.direction === 'in') {
      inflow += row.minor
    } else {
      outflow += row.minor
    }
    operations++
  }
  return {
    start,
    end,
    recorded, pendingOperations, pendingPrincipal,
    inflow,
    outflow,
    net: inflow - outflow,
    fees,
    afterFees: inflow - outflow - fees,
    operations,
  }
}
