import { decodeEventLog, parseAbiItem, type Hex } from 'viem'
import type { PaymentRequest } from './types'
import { parseMinor } from './accounting/money'
import { gatewayConfigFor } from './gateway-config'

export const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
// GatewayWallet ABI in the installed Circle App Kit.
export const deposited = parseAbiItem('event Deposited(address indexed token, address indexed depositor, address indexed sender, uint256 value)')

export interface DepositReceipt {
  chainId: number
  finalizedThrough: bigint
  block: { number: bigint | null; hash: Hex | null; timestamp: bigint }
  receipt: {
    from?: string; gasUsed?: bigint; effectiveGasPrice?: bigint
    transactionHash: Hex; status: string; blockNumber: bigint; blockHash: Hex
    logs: readonly { address: string; topics: readonly Hex[]; data: Hex; logIndex: number | null; removed?: boolean }[]
  }
}

export interface DepositEvidence {
  chainId: number
  txHash: string
  blockNumber: string
  blockHash: string
  logIndex: number
  creditedAt: string
  token: string
  depositor: string
  sender: string
  contract: string
  receivedMinor: string
}

export function verifyDeposit(r: Pick<PaymentRequest, 'amount' | 'recipient' | 'chainId' | 'fromBlock' | 'paymentRail' | 'depositor' | 'createdAt'>, hash: string, read?: DepositReceipt): DepositEvidence | undefined {
  const cfg = gatewayConfigFor('mainnet')
  const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
  if (!read || read.chainId !== cfg.chainId || r.chainId !== cfg.chainId || !eq(r.recipient, cfg.gatewayWallet) ||
      !/^\d+$/.test(r.fromBlock) || r.paymentRail !== 'gateway_direct') return
  const { receipt, block } = read
  const raw = parseMinor(r.amount, 'USDC')
  if (!raw || raw <= 0n || receipt.status !== 'success' || !eq(hash, receipt.transactionHash) ||
      block.number !== receipt.blockNumber || !eq(block.hash, receipt.blockHash) || receipt.blockNumber < BigInt(r.fromBlock) ||
      receipt.blockNumber > read.finalizedThrough) return
  const credited = new Date(Number(block.timestamp) * 1000)
  if (!Number.isFinite(credited.getTime()) || !Number.isFinite(Date.parse(r.createdAt)) ||
      credited.getTime() + 999 < Date.parse(r.createdAt)) return
  const candidates: DepositEvidence[] = []
  const senders: string[] = []
  for (const l of receipt.logs) {
    if (l.removed || l.logIndex === null || !l.topics.length) continue
    const log = { topics: [...l.topics] as [Hex, ...Hex[]], data: l.data }
    try {
      if (eq(l.address, cfg.gatewayWallet)) {
        const { args } = decodeEventLog({ abi: [deposited], ...log })
        if (eq(args.token, cfg.usdcToken) && eq(args.depositor, r.depositor) && args.value === raw) {
          candidates.push({ chainId: read.chainId, txHash: hash.toLowerCase(), blockNumber: receipt.blockNumber.toString(),
            blockHash: receipt.blockHash, logIndex: l.logIndex, creditedAt: credited.toISOString(), token: args.token,
            depositor: args.depositor, sender: args.sender, contract: cfg.gatewayWallet, receivedMinor: raw.toString() })
        }
      } else if (eq(l.address, cfg.usdcToken)) {
        const { args } = decodeEventLog({ abi: [transfer], ...log })
        if (eq(args.to, cfg.gatewayWallet) && args.value === raw) senders.push(args.from)
      }
    } catch { /* Other contract events do not prove this deposit. */ }
  }
  const candidate = candidates[0]
  return candidate && candidates.length === 1 && senders.filter((sender) => eq(sender, candidate.sender)).length === 1 ? candidate : undefined
}
