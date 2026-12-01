import type { AppData } from '../types'
import { gatewayOperationProof } from '../gateway-operation-proof'
import { verifyDeposit, type DepositReceipt } from '../gateway-deposit-proof'
import { gatewayDirectDepositor } from '../gateway-direct'
import { businessDate } from '../business-date'
import { can } from './auth'
import { isDateClosed, registerFee, withAudit, type Ctx } from './engine'
import { referencesHash } from './direct-receipt'
import { Amount, gasTokenToUsdc } from '../../onchain-money'
import { requireChain } from '../../onchain-facts'

export type GasSource = { kind: 'request' | 'operation'; id: string }

export function arcGasPlan(d: AppData, source: GasSource, read: DepositReceipt) {
  if (read.chainId !== 5042) return
  const r = source.kind === 'request' && d.requests.find((r) => r.id === source.id)
  const op = source.kind === 'operation' && d.treasuryOps.find((o) => o.id === source.id)
  const hash = r ? r.txHash : op ? op.txHash : undefined
  if (!hash) return
  if (r ? !verifyDeposit(r, hash, read) : !op || gatewayOperationProof(op, read.chainId, read).state !== 'confirmed')
    return
  const { from, gasUsed, effectiveGasPrice } = read.receipt
  if (
    !from ||
    !/^0x[a-f0-9]{40}$/i.test(from) ||
    typeof gasUsed !== 'bigint' ||
    gasUsed <= 0n ||
    typeof effectiveGasPrice !== 'bigint' ||
    effectiveGasPrice < 0n
  )
    return
  const native = Amount.fromRaw(gasUsed * effectiveGasPrice, requireChain(read.chainId).nativeCurrency.decimals)
  const owner = gatewayDirectDepositor(d.settings, 'mainnet')
  const owned = !!owner && owner.toLowerCase() === from.toLowerCase()
  let minor: bigint | undefined
  try {
    minor = gasTokenToUsdc(read.chainId, native, 'exact').raw
  } catch {
    /* Keep native precision for review. */
  }
  const date = businessDate(new Date(Number(read.block.timestamp) * 1000), d.settings.accountingTimeZone)
  const booked = d.ledger.fees.some((f) => f.kind === 'network' && referencesHash(f.relatedRef, hash))
  return {
    hash: hash.toLowerCase(),
    payer: from,
    native: native.toString(),
    atomic: native.raw.toString(),
    minor,
    owned,
    date,
    booked,
    eligible: owned && minor !== undefined && minor > 0n && !booked && !isDateClosed(d.ledger, date, 'mainnet'),
  }
}

export function bookArcGas(d: AppData, source: GasSource, read: DepositReceipt, document: string, ctx: Ctx) {
  if (ctx.actor.kind !== 'user' || !can(ctx.actor.role, 'fee.record') || document.trim().length < 3) return d
  const p = arcGasPlan(d, source, read)
  if (!p?.eligible || p.minor === undefined) return d
  const result = registerFee(
    d.ledger,
    {
      kind: 'network',
      evidenceKind: 'arc_native_gas',
      environment: 'mainnet',
      source: { module: 'treasury', recordId: '5042:' + p.hash },
      relatedRef: p.hash,
      status: 'confirmed',
      currency: 'USDC',
      amountMinor: p.minor.toString(),
      paidFrom: 'usdc_wallet',
      accountingDate: p.date,
    },
    ctx,
  )
  if (!result.ok || !result.value.entryId || result.value.duplicate) return d
  return {
    ...d,
    ledger: withAudit(
      result.ledger,
      ctx,
      'fee.confirmed',
      source.id + ' · ' + p.payer + ' · ' + p.atomic + ' native units · ' + document,
      { entryId: result.value.entryId },
    ),
  }
}
