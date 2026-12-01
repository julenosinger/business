import { ownDestination } from '../treasury-selectors'
import type { AppData, TreasuryOp } from '../types'
import { referencesHash } from './direct-receipt'
import { isDateClosed, postEvent, type Ctx } from './engine'
import { fromNumber, parseMinor } from './money'
import { settlementEvent } from './adapters'

// A recorded supplier settlement and its cash line already exist. Restore only the missing ledger effect.
export function finishSpendLedger(d: AppData, op: TreasuryOp, ctx: Ctx): AppData {
  const proof = op.receiptEvidence
  if (ownDestination(op,d.settings.treasuryDepositors?.mainnet ?? d.settings.treasuryRecipients?.mainnet)) return d
  if (op.kind !== 'spend' || !op.txHash || proof?.gatewayProof?.kind !== 'spend' || !op.settlementId ||
      proof.txHash.toLowerCase() !== op.txHash.toLowerCase() || proof.accountId !== op.accountId ||
      !op.recipient || proof.to.toLowerCase() !== op.recipient.toLowerCase() || !d.ledger.flags.adapters.payables) return d
  const a = d.accounts.find(a => a.id === op.accountId && a.environment === 'mainnet' && a.currency === 'USDC' && a.kind === 'payable' && a.source !== 'payroll')
  const settlement = a?.settlements?.find(s => s.id === op.settlementId && referencesHash(s.treasuryTx, op.txHash!))
  if (!a || !settlement || settlement.amount !== op.allocatedAmount || isDateClosed(d.ledger,settlement.date,'mainnet')) return d
  const amount = fromNumber(settlement.amount,'USDC')
  if (!amount || amount <= 0n || parseMinor(op.amount,'USDC') !== amount || proof.amountMinor !== amount.toString()) return d
  const lines = d.entries.filter(e => e.sourceKind === 'account' && e.type === 'out' && e.sourceId === a.id && e.environment === 'mainnet' &&
    e.settlementId === settlement.id && e.amount === settlement.amount)
  if (lines.length !== 1) return d
  const original = d.ledger.events.find(e => e.idempotencyKey === 'account:'+a.id+':settle:'+settlement.sequence && e.environment === 'mainnet')
  if (original?.status === 'posted') return d
  const order = a.source === 'purchase' && d.purchases.find(p => p.id === a.sourceId && p.environment === a.environment)
  // A later receipt can change the historical split between prepayment and payables.
  if (order && d.receipts.some(r => r.purchaseId === order.id && r.environment === a.environment && r.receivedAt >= (op.settledAt ?? op.date))) return d
  const res = settlementEvent(d.ledger,{accountId:a.id,kind:'payable',amount:settlement.amount,date:settlement.date,sequence:settlement.sequence,settleIn:'usdc_gateway'},'USDC')
  if (!res.ok) return d
  const posted = postEvent(d.ledger,{...res.draft,environment:'mainnet',confirmation:'confirmed',payload:{...res.draft.payload,
    cashEntryId:lines[0].id,settlementId:settlement.id,txRef:settlement.treasuryTx!,...(order && order.awaitsReceipt ? {purchaseId:order.id} : {})}},ctx)
  return posted.ok && !posted.duplicate ? {...d,ledger:posted.ledger} : d
}
