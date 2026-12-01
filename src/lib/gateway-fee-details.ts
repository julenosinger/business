import type { TreasuryOp } from './types'
import { gatewayConfigFor } from './gateway-config'
import { gatewayChainIdOf } from './network'
import { getChain } from '../onchain-facts'
import { parseMinor } from './accounting/money'

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const units = (v: unknown) => (typeof v === 'string' ? parseMinor(v, 'USDC') : null)
export function circleFeeComponents(op: TreasuryOp, proof: NonNullable<TreasuryOp['burnFee']>, body: unknown) {
  if (
    !record(body) ||
    body.status !== 'finalized' ||
    typeof body.transactionHash !== 'string' ||
    body.transactionHash.toLowerCase() !== op.txHash?.toLowerCase() ||
    body.destinationDomain !== getChain(gatewayChainIdOf(op.destChain ?? op.chain) ?? 0)?.cctpDomain ||
    !record(body.fees)
  )
    return
  const { token, total, perIntent, forwardingFee } = body.fees
  if (token !== 'USDC' || !Array.isArray(perIntent) || perIntent.length !== 1) return
  const line: unknown = perIntent[0]
  if (
    !record(line) ||
    line.domain !== getChain(proof.chainId)?.cctpDomain ||
    typeof line.transferSpecHash !== 'string' ||
    line.transferSpecHash.toLowerCase() !== proof.transferSpecHash.toLowerCase()
  )
    return
  const base = units(line.baseFee),
    transfer = units(line.transferFee),
    forwarding = units(forwardingFee),
    sum = units(total)
  if (
    base === null ||
    transfer === null ||
    forwarding === null ||
    sum === null ||
    base < 0n ||
    transfer < 0n ||
    forwarding < 0n ||
    base + transfer + forwarding !== sum ||
    sum.toString() !== proof.feeMinor
  )
    return
  return { base, transfer, forwarding, total: sum }
}
export async function getCircleFeeComponents(op: TreasuryOp, proof: NonNullable<TreasuryOp['burnFee']>) {
  if (!op.transferId || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(op.transferId))
    throw Error('missing_transfer_id')
  const response = await fetch(gatewayConfigFor('mainnet').apiBase + 'transfer/' + op.transferId, {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('gateway_unavailable')
  const parts = circleFeeComponents(op, proof, await response.json())
  if (!parts) throw Error('fee_breakdown_unverified')
  return parts
}
