import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from 'viem'
import { gatewayConfigFor } from '../src/lib/gateway-config'
import { deposited, transfer, type DepositReceipt } from '../src/lib/gateway-deposit-proof'
import { parseMinor } from '../src/lib/accounting/money'

export function depositFixture(hash: string, depositor: string, sender: string, amount: string, timestamp = new Date()): DepositReceipt {
  const cfg = gatewayConfigFor('mainnet')
  const blockHash = ('0x' + '77'.repeat(32)) as Hex
  const value = parseMinor(amount, 'USDC')!
  const data = encodeAbiParameters([{ type: 'uint256' }], [value])
  const topics = (x: readonly unknown[]) => x as Hex[]
  return { chainId: cfg.chainId, finalizedThrough: 900n, block: { hash: blockHash, number: 900n, timestamp: BigInt(Math.floor(timestamp.getTime() / 1000)) },
    receipt: { transactionHash: hash as Hex, blockNumber: 900n, blockHash, status: 'success', logs: [
      { address: cfg.usdcToken, data, logIndex: 0, topics: topics(encodeEventTopics({ abi: [transfer], args: { from: sender as Address, to: cfg.gatewayWallet } })) },
      { address: cfg.gatewayWallet, data, logIndex: 1, topics: topics(encodeEventTopics({ abi: [deposited], args: { token: cfg.usdcToken, depositor: depositor as Address, sender: sender as Address } })) },
    ] } }
}

import type { Store } from '../src/lib/store'
import type { Account } from '../src/lib/types'
export const institution = '0x000000000000000000000000000000000000dEaD'
export const operator = '0x1111111111111111111111111111111111111111'

/** Emulate the two read-only verification boundaries. No provider or wallet is used. */
export function settleVerified(s: Store, account: Account, hash: string, tagged = String(account.amount)) {
  const ref = 'https://explorer.example/tx/' + hash
  if (account.kind === 'receivable') {
    s.updateSettings({ treasuryDepositors: { mainnet: institution } })
    const id = s.addRequest({ accountId: account.id, description: 'Regression', fiatAmount: account.amount, chainKey: 'Arc', chainId: 5042,
      amount: tagged, recipient: gatewayConfigFor('mainnet').gatewayWallet, depositor: institution, fromBlock: '1', paymentRail: 'gateway_direct' })
    return s.receiveGatewayDirect(id, hash, operator, ref, depositFixture(hash, institution, operator, tagged))
  }
  const supplier = '0x' + '5'.repeat(40)
  const op = { id: 'spend-' + hash, kind: 'spend' as const, amount: String(account.amount), accountId: account.id,
    wallet: institution, recipient: supplier, txHash: hash, explorerUrl: ref, chain: 'Arc', destChain: 'Arc', date: new Date().toISOString(), status: 'confirmed' as const, note: '',
    receiptEvidence: { chainId: 5042, txHash: hash, to: supplier, amountMinor: parseMinor(String(account.amount), 'USDC')!.toString(), blockNumber: '900', accountId: account.id } }
  s.importData({ ...s.data, treasuryOps: [op, ...s.data.treasuryOps] })
  return s.reconcileAccounting(op.id)
}
