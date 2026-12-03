import type { Account, AppData, TreasuryOp } from './types'
import { referencesHash } from './accounting/direct-receipt'
import { gatewayChainEnv } from './network'
import { sameAddress } from './payroll-payment'
import { treasuryOpEnv } from './treasury-selectors'

export function supplierRecipients(d: AppData, accountId: string | undefined, wallet: string, chain: string) {
  const a = d.accounts.find((account) => account.id === accountId)
  if (
    !a ||
    a.source !== 'purchase' ||
    a.kind !== 'payable' ||
    a.contactId ||
    a.environment !== 'mainnet' ||
    !d.purchases.some((p) => p.id === a.sourceId && !p.supplierId && p.environment === a.environment) ||
    gatewayChainEnv(chain) !== 'live' ||
    !/^0x[\da-f]{40}$/i.test(wallet.trim())
  )
    return []
  return d.contacts.filter(
    (c) =>
      c.kind === 'supplier' &&
      c.active !== false &&
      c.environment === a.environment &&
      sameAddress(c.wallet, wallet.trim()),
  )
}

export function supplierPaymentPending(d: AppData, a: Account) {
  return (
    a.kind === 'payable' &&
    a.source === 'purchase' &&
    a.environment === 'mainnet' &&
    d.treasuryOps.some(
      (o) =>
        o.accountId === a.id &&
        o.kind === 'spend' &&
        treasuryOpEnv(o) === 'live' &&
        o.status !== 'failed' &&
        !(
          o.status === 'confirmed' &&
          o.settlementId &&
          (o.accountingStatus === 'settled' || o.accountingStatus === 'partially_settled')
        ),
    )
  )
}

export function evidenceUsedElsewhere(d: AppData, op: TreasuryOp) {
  return (
    d.treasuryOps.filter((o) => o.id === op.id).length > 1 ||
    d.treasuryOps.some(
      (o) =>
        o.id !== op.id &&
        (sameAddress(o.txHash, op.txHash) ||
          sameAddress(o.transferId, op.transferId) ||
          sameAddress(
            o.receiptEvidence?.gatewayProof?.transferSpecHash,
            op.receiptEvidence?.gatewayProof?.transferSpecHash,
          )),
    ) ||
    d.requests.some((r) => sameAddress(r.txHash, op.txHash)) ||
    d.accounts.some(
      (a) =>
        a.id !== op.accountId && a.settlements?.some((s) => !!op.txHash && referencesHash(s.treasuryTx, op.txHash)),
    )
  )
}
