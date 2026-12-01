import { createPublicClient, decodeEventLog, http, pad, parseAbiItem, type Hex } from 'viem'
import { getChain, getUsdc } from '../../onchain-facts'
import { gatewayChainIdOf } from '../network'
import { gatewayConfigFor } from '../gateway-config'
import { gatewayDirectDepositor } from '../gateway-direct'
import { gatewayOperationProof, readDepositReceipt } from '../gateway-operation-proof'
import type { DepositReceipt } from '../gateway-deposit-proof'
import type { AppData, TreasuryOp } from '../types'
import { businessDate } from '../business-date'
import { isHexHash } from './verify'
import { isDateClosed, registerFee, withAudit, type Ctx } from './engine'
import { referencesHash } from './direct-receipt'

const burned = parseAbiItem(
  'event GatewayBurned(address indexed token,address indexed depositor,bytes32 indexed transferSpecHash,uint32 destinationDomain,bytes32 destinationRecipient,address signer,uint256 value,uint256 fee,uint256 fromAvailable,uint256 fromWithdrawing)',
)
const eq = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
export interface FeeReceipts {
  mint: DepositReceipt
  burn: DepositReceipt
}

export function gatewayBurnFee(op: TreasuryOp, { mint, burn }: FeeReceipts) {
  const source = getChain(gatewayChainIdOf(op.chain) ?? 0)
  const destination = getChain(gatewayChainIdOf(op.destChain ?? op.chain) ?? 0)
  if (
    !source ||
    !destination ||
    op.kind !== 'spend' ||
    source.isTestnet ||
    destination.isTestnet ||
    burn.chainId !== source.chainId
  )
    return
  const proof = gatewayOperationProof(op, destination.chainId, mint)
  const spec = proof.gatewayProof?.transferSpecHash
  const receipt = burn.receipt
  if (
    proof.state !== 'confirmed' ||
    !spec ||
    !op.wallet ||
    !op.recipient ||
    !isHexHash(receipt.transactionHash) ||
    receipt.status !== 'success' ||
    burn.block.number !== receipt.blockNumber ||
    burn.finalizedThrough < receipt.blockNumber ||
    !eq(receipt.blockHash, burn.block.hash ?? '')
  )
    return
  const contract = gatewayConfigFor('mainnet').gatewayWallet
  const matches = []
  for (const log of receipt.logs) {
    if (log.removed || log.logIndex === null || !eq(log.address, contract)) continue
    try {
      const { args } = decodeEventLog({ abi: [burned], data: log.data, topics: [...log.topics] as [Hex, ...Hex[]] })
      if (
        eq(args.transferSpecHash, spec) &&
        eq(args.token, getUsdc(source.chainId)?.address) &&
        eq(args.depositor, op.wallet) &&
        args.destinationDomain === destination.cctpDomain &&
        eq(args.destinationRecipient, pad(op.recipient as Hex)) &&
        args.value === proof.transfers?.[0]?.amountMinor &&
        args.fromAvailable + args.fromWithdrawing === args.value + args.fee
      ) {
        matches.push({
          chainId: source.chainId,
          txHash: receipt.transactionHash,
          blockHash: receipt.blockHash,
          logIndex: log.logIndex,
          transferSpecHash: spec,
          payer: args.depositor,
          feeMinor: args.fee.toString(),
          principalMinor: args.value.toString(),
          occurredAt: new Date(Number(burn.block.timestamp) * 1000).toISOString(),
        })
      }
    } catch {
      /* Additional GatewayWallet logs are not payment evidence. */
    }
  }
  return matches.length === 1 ? matches[0] : undefined
}

/** Search only the finalized source range. For other chains or older burns the user may provide a source receipt. */
export async function readFeeReceipts(op: TreasuryOp, sourceHash?: string): Promise<FeeReceipts> {
  const src = getChain(gatewayChainIdOf(op.chain) ?? 0),
    dst = gatewayChainIdOf(op.destChain ?? op.chain)
  if (!src || src.isTestnet || !dst || !op.txHash) throw Error('missing_route')
  const mint = await readDepositReceipt(dst, op.txHash)
  const spec = gatewayOperationProof(op, dst, mint).gatewayProof?.transferSpecHash
  if (!spec) throw Error('mint_unverified')
  let hash = sourceHash
  if (!hash) {
    if (src.chainId !== dst) throw Error('source_receipt_required')
    const client = createPublicClient({ transport: http(src.rpcUrls[0], { timeout: 10000, retryCount: 1 }) })
    const from = mint.receipt.blockNumber > 100n ? mint.receipt.blockNumber - 100n : 0n
    const end = from + 1999n < mint.finalizedThrough ? from + 1999n : mint.finalizedThrough
    const logs = await client.getLogs({
      address: gatewayConfigFor('mainnet').gatewayWallet,
      event: burned,
      args: { transferSpecHash: spec as Hex },
      fromBlock: from,
      toBlock: end,
    })
    if (logs.length !== 1 || !logs[0].transactionHash) throw Error('burn_unverified')
    hash = logs[0].transactionHash
  }
  return { mint, burn: await readDepositReceipt(src.chainId, hash) }
}

export function bookBurnFee(d: AppData, id: string, reads: FeeReceipts, ctx: Ctx) {
  const op = d.treasuryOps.find((o) => o.id === id)
  if (
    !op ||
    op.status !== 'confirmed' ||
    op.reviewReason === 'evidence_reused' ||
    !eq(op.wallet, gatewayDirectDepositor(d.settings, 'mainnet') ?? '')
  )
    return d
  const evidence = gatewayBurnFee(op, reads)
  if (
    !evidence ||
    op.burnFee ||
    d.treasuryOps.some(
      (o) => o.id !== id && (eq(o.txHash, op.txHash) || eq(o.burnFee?.transferSpecHash, evidence.transferSpecHash)),
    )
  )
    return d
  let ledger = d.ledger
  if (BigInt(evidence.feeMinor) > 0n) {
    const date = businessDate(evidence.occurredAt, d.settings.accountingTimeZone)
    if (
      isDateClosed(ledger, date, 'mainnet') ||
      ledger.fees.some(
        (f) =>
          f.kind !== 'network' &&
          (referencesHash(f.relatedRef, op.txHash!) || referencesHash(f.relatedRef, evidence.txHash)),
      )
    )
      return d
    const record = registerFee(
      ledger,
      {
        kind: 'gateway',
        evidenceKind: 'gateway_burn',
        environment: 'mainnet',
        paidFrom: 'usdc_gateway',
        status: 'confirmed',
        source: { module: 'treasury', recordId: evidence.transferSpecHash },
        relatedRef: evidence.txHash,
        currency: 'USDC',
        amountMinor: evidence.feeMinor,
        accountingDate: date,
      },
      ctx,
    )
    if (!record.ok || record.value.duplicate || !record.value.entryId) return d
    ledger = withAudit(
      record.ledger,
      ctx,
      'fee.confirmed',
      'GatewayBurned · ' + id + ' · ' + evidence.transferSpecHash,
      { entryId: record.value.entryId },
    )
  }
  return { ...d, ledger, treasuryOps: d.treasuryOps.map((o) => (o.id === id ? { ...o, burnFee: evidence } : o)) }
}
