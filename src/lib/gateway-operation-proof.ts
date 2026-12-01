import { createPublicClient, decodeEventLog, http, pad, parseAbiItem, zeroAddress, type Hex } from 'viem'
import { getChain, getProtocolContractByName, getUsdc } from '../onchain-facts'
import { deposited, type DepositReceipt } from './gateway-deposit-proof'
import { decodeUsdcTransfers, isHexHash, type Verification } from './accounting/verify'
import { parseMinor } from './accounting/money'
import { gatewayChainIdOf } from './network'
import type { TreasuryOp } from './types'

const used = parseAbiItem('event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)')
const eq = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

export async function readDepositReceipt(chainId: number, hash: string): Promise<DepositReceipt> {
  const chain = getChain(chainId)
  if (!chain || chain.isTestnet || !isHexHash(hash)) throw Error('invalid_chain_or_hash')
  const client = createPublicClient({ transport: http(chain.rpcUrls[0], { timeout: 10000, retryCount: 1 }) })
  const [network, final, receipt] = await Promise.all([client.getChainId(), client.getBlock({blockTag: 'finalized'}), client.getTransactionReceipt({ hash })])
  const block = await client.getBlock({ blockNumber: receipt.blockNumber })
  if (final.number === null) throw Error('finality_unavailable')
  return { chainId: network, finalizedThrough: final.number, block, receipt }
}

export function gatewayOperationProof(op: TreasuryOp, chainId: number, read: DepositReceipt): Verification {
  const txHash = op.txHash ?? ''
  const pending = (reason: string): Verification => ({ state: 'pending', chainId, txHash, reason })
  if (op.kind !== 'spend' && op.kind !== 'deposit') return pending('unsupported_operation')
  const {receipt, block} = read
  const source = getChain(gatewayChainIdOf(op.chain) ?? 0)
  const destination = getChain(gatewayChainIdOf(op.kind === 'spend' ? op.destChain ?? op.chain : op.chain) ?? 0)
  const token = getUsdc(chainId)?.address
  const contract = getProtocolContractByName(op.kind === 'spend' ? 'GatewayMinter' : 'GatewayWallet', 'mainnet')?.address
  const amount = parseMinor(op.amount, 'USDC')
  if (!source || source.isTestnet || !destination || destination.isTestnet || destination.chainId !== chainId || !token || !contract ||
      !amount || amount <= 0n || !op.wallet || !/^0x[a-fA-F0-9]{40}$/.test(op.wallet) || read.chainId !== chainId ||
      !isHexHash(txHash) || !eq(receipt.transactionHash, txHash) || receipt.blockNumber > read.finalizedThrough ||
      block.number !== receipt.blockNumber || !eq(block.hash ?? undefined, receipt.blockHash)) return pending('identity_or_finality')
  if (receipt.status === 'reverted') return { state: 'failed', chainId, txHash, blockNumber: receipt.blockNumber }
  if (receipt.status !== 'success') return pending('receipt_status')
  const logs = receipt.logs.filter(l => !l.removed && l.logIndex !== null)
  const hits = decodeUsdcTransfers(logs, token).filter(t => t.amountMinor === amount &&
    (op.kind === 'spend' ? eq(t.from, zeroAddress) && eq(t.to, op.recipient) : eq(t.from, op.wallet) && eq(t.to, contract)))
  if (hits.length !== 1) return pending('missing_or_ambiguous_transfer')
  const events = logs.filter(log => {
    if (!eq(log.address, contract)) return false
    const raw = { data: log.data, topics: [...log.topics] as [Hex, ...Hex[]] }
    try {
      if (op.kind === 'deposit') {
        const { args } = decodeEventLog({ abi: [deposited], ...raw })
        return eq(args.token, token) && eq(args.depositor, op.wallet) && eq(args.sender, op.wallet) && args.value === amount
      }
      const { args } = decodeEventLog({ abi: [used], ...raw })
      return eq(args.token, token) && eq(args.recipient, op.recipient) && args.value === amount &&
        args.sourceDomain === source.cctpDomain && eq(args.sourceDepositor, pad(op.wallet as Hex))
    } catch { return false }
  })
  if (events.length !== 1) return pending('gateway_event_unproven')
  return { state: 'confirmed', chainId, txHash, blockNumber: receipt.blockNumber, transfers: hits,
    gatewayProof: { confirmedAt:new Date(Number(block.timestamp)*1000).toISOString(), ...(op.kind === 'spend' ? {transferSpecHash:events[0].topics[3]} : {}), kind: op.kind, contract, depositor: op.wallet, logIndex: events[0].logIndex!, blockHash: receipt.blockHash } }
}
