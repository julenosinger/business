import type { AppData, TreasuryOp } from '../types'
import { businessDate } from '../business-date'
import { gatewayOperationProof } from '../gateway-operation-proof'
import type { DepositReceipt } from '../gateway-deposit-proof'
import { gatewayChainIdOf } from '../network'
import { gatewayConfigFor } from '../gateway-config'
import { attributable, sameAddress } from '../payroll-payment'
import { ownDestination } from '../treasury-selectors'
import { evidenceUsedElsewhere } from '../supplier-payment'
import { can } from './auth'
import { referencesHash } from './direct-receipt'
import { parseMinor } from './money'
import { activeJournal, activeObligations, journalNet } from './obligations'
import { isDateClosed, postEvent, withAudit, type Ctx } from './engine'

export function supplierFundingPlan(d: AppData, op: TreasuryOp) {
  const acc = d.accounts.find((a) => a.id === op.accountId && a.source === 'purchase' && a.kind === 'payable')
  const purchase = d.purchases.find((p) => p.id === acc?.sourceId && p.environment === 'mainnet')
  const value = parseMinor(op.amount, 'USDC')
  const receipt = op.receiptEvidence
  const proof = receipt?.gatewayProof
  if (
    op.supplierSeparatePayment ||
    !acc ||
    !purchase ||
    acc.environment !== 'mainnet' ||
    acc.currency !== 'USDC' ||
    acc.status !== 'paid' ||
    acc.canceledAt ||
    op.kind !== 'spend' ||
    op.status !== 'confirmed' ||
    !value ||
    value <= 0n ||
    !op.txHash ||
    (!op.supplierFundingCorrection &&
      (op.settlementId ||
        op.allocatedAmount ||
        op.accountingStatus !== 'requires_review' ||
        op.reviewReason !== 'already_settled' ||
        parseMinor(String(op.unallocatedAmount ?? 0), 'USDC') !== value)) ||
    !receipt ||
    !proof ||
    proof.kind !== 'spend' ||
    !proof.transferSpecHash ||
    receipt.accountId !== acc.id ||
    receipt.chainId !== gatewayChainIdOf(op.destChain ?? op.chain) ||
    !sameAddress(receipt.txHash, op.txHash) ||
    !sameAddress(receipt.to, op.recipient) ||
    receipt.amountMinor !== value.toString() ||
    !sameAddress(proof.contract, gatewayConfigFor('mainnet').gatewayMinter) ||
    !sameAddress(proof.depositor, op.wallet) ||
    d.accounts.filter((a) => a.id === acc.id).length !== 1 ||
    d.purchases.filter((p) => p.id === purchase.id).length !== 1 ||
    !attributable(d, op) ||
    ownDestination(op, d.settings.treasuryDepositors?.mainnet ?? d.settings.treasuryRecipients?.mainnet) ||
    evidenceUsedElsewhere(d, op) ||
    d.treasuryOps.some((o) => o.accountId === acc.id && o.id !== op.id && o.kind === 'spend' && o.status !== 'failed')
  )
    return
  if (
    acc.contactId &&
    !d.contacts.some(
      (c) => c.id === acc.contactId && c.environment === acc.environment && sameAddress(c.wallet, op.recipient),
    )
  )
    return
  const [s] = acc.settlements ?? []
  if (
    !s ||
    acc.settlements?.length !== 1 ||
    s.rail ||
    s.verified ||
    s.treasuryTx ||
    acc.treasuryTx ||
    parseMinor(String(s.amount), 'USDC') !== value ||
    parseMinor(String(acc.amount), 'USDC') !== value
  )
    return
  const rows = d.entries.filter((e) => e.settlementId === s.id)
  if (
    rows.length !== 1 ||
    rows[0].sourceKind !== 'account' ||
    rows[0].sourceId !== acc.id ||
    rows[0].type !== 'out' ||
    rows[0].environment !== 'mainnet' ||
    parseMinor(String(rows[0].amount), 'USDC') !== value
  )
    return
  const origins = activeObligations(d.ledger, acc.id)
  if (
    !origins.length ||
    origins.some(
      (o) =>
        o.subtype !== 'payable' ||
        o.event.source.recordId !== purchase.id ||
        o.event.currency !== 'USDC' ||
        o.event.environment !== 'mainnet',
    ) ||
    origins.reduce((n, o) => n + o.amount, 0n) !== value
  )
    return
  const settlements = d.ledger.events.filter(
    (e) => e.type === 'payable.settled' && e.payload.accountId === acc.id && activeJournal(d.ledger, e),
  )
  const event = settlements[0]
  if (
    settlements.length !== 1 ||
    event.source.recordId !== acc.id ||
    (event.payload.purchaseId != null && event.payload.purchaseId !== purchase.id) ||
    event.payload.settleIn !== 'cash' ||
    event.payload.txRef ||
    event.payload.settlementId !== s.id ||
    event.payload.cashEntryId !== rows[0].id ||
    event.amountMinor !== value.toString() ||
    event.currency !== 'USDC' ||
    event.environment !== 'mainnet'
  )
    return
  const original = activeJournal(d.ledger, event)!
  if (
    original.links.accountId !== acc.id ||
    original.lines.length !== 2 ||
    journalNet(d.ledger, original, 'payable') !== value ||
    journalNet(d.ledger, original, 'cash') !== -value
  )
    return
  const key = 'supplier:funding:' + s.id + ':' + original.id
  const alreadyFunded = d.ledger.events.some((e) => {
    if (e.idempotencyKey === key || e.type === 'fee.confirmed' || e.environment !== 'mainnet') return false
    if (
      e.payload.opId !== op.id &&
      ![e.payload.txRef, e.payload.txHash].some((v) => typeof v === 'string' && referencesHash(v, op.txHash!))
    )
      return false
    const journal = activeJournal(d.ledger, e)
    return !!journal && journalNet(d.ledger, journal, 'usdc_gateway') !== 0n
  })
  if (alreadyFunded) return
  const corrections = d.ledger.events.filter(
    (e) => e.idempotencyKey === key || e.payload.correctsEntryId === original.id,
  )
  const correction = corrections[0]
  const journal = correction && activeJournal(d.ledger, correction)
  const resolved =
    !!journal &&
    corrections.length === 1 &&
    correction.idempotencyKey === key &&
    correction.payload.opId === op.id &&
    correction.payload.accountId === acc.id &&
    sameAddress(String(correction.payload.txRef), op.txHash) &&
    journal.currency === 'USDC' &&
    journal.environment === 'mainnet' &&
    journal.lines.length === 2 &&
    journalNet(d.ledger, journal, 'cash') === value &&
    journalNet(d.ledger, journal, 'usdc_gateway') === -value &&
    op.supplierFundingCorrection === journal.id &&
    op.accountingStatus === 'settled' &&
    op.settlementId === s.id &&
    op.allocatedAmount === s.amount &&
    !op.unallocatedAmount
  return {
    original,
    settlement: s,
    key,
    corrected: corrections.length > 0,
    resolved,
    value,
    closed: [original.accountingDate, businessDate(proof.confirmedAt, d.settings.accountingTimeZone)].some((date) =>
      isDateClosed(d.ledger, date, 'mainnet'),
    ),
  }
}

export function recoverSupplierFunding(
  d: AppData,
  id: string,
  read: DepositReceipt,
  singlePayment: boolean,
  document: string,
  ctx: Ctx,
): AppData {
  const op = d.treasuryOps.find((o) => o.id === id)
  if (
    !op ||
    !singlePayment ||
    ctx.actor.kind !== 'user' ||
    !can(ctx.actor.role, 'entry.post') ||
    document.trim().length < 3 ||
    document.length > 1000
  )
    return d
  const plan = supplierFundingPlan(d, op)
  if (!plan || plan.closed || plan.corrected || op.supplierFundingCorrection) return d
  const stored = op.receiptEvidence!
  const verified = gatewayOperationProof(op, stored.chainId, read)
  if (
    verified.state !== 'confirmed' ||
    !verified.gatewayProof ||
    verified.blockNumber?.toString() !== stored.blockNumber ||
    verified.gatewayProof.logIndex !== stored.gatewayProof!.logIndex ||
    !sameAddress(verified.gatewayProof.blockHash, stored.gatewayProof!.blockHash) ||
    verified.gatewayProof.confirmedAt !== stored.gatewayProof!.confirmedAt ||
    !sameAddress(verified.gatewayProof.transferSpecHash, stored.gatewayProof!.transferSpecHash)
  )
    return d
  const date = businessDate(ctx.now, d.settings.accountingTimeZone)
  if (isDateClosed(d.ledger, date, 'mainnet')) return d
  const result = postEvent(
    d.ledger,
    {
      orgId: d.ledger.orgId,
      environment: 'mainnet',
      currency: 'USDC',
      type: 'adjustment',
      confirmation: 'confirmed',
      accountingDate: date,
      occurredAt: ctx.now,
      idempotencyKey: plan.key,
      source: { module: 'adjustment', recordId: op.id },
      amountMinor: plan.value.toString(),
      payload: {
        debit: 'cash',
        credit: 'usdc_gateway',
        reason: document.trim(),
        singlePayment: true,
        correctsEntryId: plan.original.id,
        opId: id,
        accountId: op.accountId!,
        txRef: op.txHash!,
        originalSettlementId: plan.settlement.id,
        blockNumber: stored.blockNumber,
      },
    },
    ctx,
  )
  if (!result.ok || result.duplicate || !result.entryId) return d
  const next: AppData = {
    ...d,
    ledger: result.ledger,
    treasuryOps: d.treasuryOps.map((o) =>
      o.id !== id
        ? o
        : {
            ...o,
            supplierFundingCorrection: result.entryId!,
            accountingStatus: 'settled',
            settlementId: plan.settlement.id,
            allocatedAmount: plan.settlement.amount,
            unallocatedAmount: 0,
            reviewReason: undefined,
          },
    ),
  }
  return supplierFundingPlan(
    next,
    next.treasuryOps.find((o) => o.id === id)!,
  )?.resolved
    ? next
    : d
}

export function documentSeparatePayment(d: AppData, id: string, document: string, ctx: Ctx): AppData {
  const op = d.treasuryOps.find((o) => o.id === id)
  if (
    !op ||
    op.supplierSeparatePayment ||
    op.supplierFundingCorrection ||
    !supplierFundingPlan(d, op) ||
    !document.trim() ||
    document.trim().length < 3 ||
    document.length > 1000 ||
    ctx.actor.kind !== 'user' ||
    !can(ctx.actor.role, 'reconciliation.review')
  )
    return d
  const separate = { orgId: d.ledger.orgId, document: document.trim(), actor: ctx.actor.id, at: ctx.now }
  return {
    ...d,
    ledger: withAudit(
      d.ledger,
      ctx,
      'record.classified',
      'Separate supplier payment · ' + op.id + ' · ' + separate.document,
    ),
    treasuryOps: d.treasuryOps.map((o) => (o.id === id ? { ...o, supplierSeparatePayment: separate } : o)),
  }
}
