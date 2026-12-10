// This record contains only the returned SDK submission. It carries no settlement authority.
import type { AppData, TreasuryOp } from './types'
import { getNetwork, type NetworkId } from './network'
import { currentScope } from './ai-profile'
import { parseMinor } from './accounting/money'
import type { useCommittedStore } from './committed-store'

type Op = Pick<
  TreasuryOp,
  | 'kind'
  | 'chain'
  | 'destChain'
  | 'amount'
  | 'txHash'
  | 'wallet'
  | 'recipient'
  | 'accountId'
  | 'transferId'
  | 'recipientSupplierId'
  | 'reportedFees'
  | 'explorerUrl'
  | 'note'
>
export interface Submission {
  key: string
  at: string
  workspace: string
  network: NetworkId
  op: Op
  reservation?: string
}
type Store = ReturnType<typeof useCommittedStore>
const prefix = (d: AppData) =>
  'gbos:submitted:v1:' + encodeURIComponent(currentScope(d)) + ':' + getNetwork() + ':'
const memory = new Map<string, Submission>()
export const submissionChanged = 'gbos:submitted:changed'

function safeOperation(op: Op): Op {
  if (
    !op ||
    !['spend', 'deposit'].includes(op.kind) ||
    !op.chain ||
    (!/^0x[0-9a-f]{64}$/i.test(op.txHash ?? '') && !(typeof op.transferId === 'string' && op.transferId.trim())) ||
    typeof op.amount !== 'string' ||
    (parseMinor(op.amount, 'USDC') ?? 0n) <= 0n
  )
    throw Error('invalid_submission')
  const {
    kind,
    chain,
    destChain,
    amount,
    txHash,
    wallet,
    recipient,
    accountId,
    transferId,
    recipientSupplierId,
    reportedFees,
    note,
  } = op
  let explorerUrl: string | undefined
  if (op.explorerUrl && URL.canParse(op.explorerUrl) && new URL(op.explorerUrl).protocol === 'https:')
    explorerUrl = op.explorerUrl
  return {
    kind,
    chain,
    destChain,
    amount,
    txHash,
    wallet,
    recipient,
    accountId,
    transferId,
    recipientSupplierId,
    reportedFees,
    explorerUrl,
    note,
  }
}
export function pendingSubmissions(data: AppData) {
  const start = prefix(data)
  const rows = new Map(memory)
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith(start))) {
    const value = JSON.parse(localStorage.getItem(key)!) as Submission
    if (value.key !== key || value.workspace !== currentScope(data) || value.network !== getNetwork())
      throw Error('invalid_submission_scope')
    rows.set(key, { ...value, op: safeOperation(value.op) })
  }
  return Array.from(rows.values()).filter((s) => s.key.startsWith(start))
}
export async function rememberSubmission(store: Store, operation: Op, reservation?: string) {
  // Capture the response before awaiting the ERP. A failing financial commit leaves the
  // receipt available for a local retry. Never call the wallet from this module.
  const op = safeOperation(operation)
  const key =
    prefix(store.data) +
    encodeURIComponent(JSON.stringify([op.kind, op.chain, op.transferId ?? op.txHash, op.accountId]))
  const receipt: Submission = {
    key,
    at: new Date().toISOString(),
    workspace: currentScope(store.data),
    network: getNetwork(),
    op,
    reservation,
  }
  memory.set(key, receipt)
  try {
    localStorage.setItem(key, JSON.stringify(receipt))
  } catch {
    /* the receipt remains visible in this tab */
  }
  window.dispatchEvent(new Event(submissionChanged))
  await recordSubmission(store, receipt)
}
export async function recordSubmission(store: Store, receipt: Submission) {
  if (receipt.workspace !== currentScope(store.data) || receipt.network !== getNetwork())
    throw Error('submission_scope_changed')
  const op = safeOperation(receipt.op)
  const snapshot = await store.snapshot()
  if (currentScope(snapshot) !== receipt.workspace) throw Error('submission_scope_changed')
  if (
    op.accountId &&
    snapshot.accounts.find((a) => a.id === op.accountId)?.source === 'payroll' &&
    !receipt.reservation
  )
    throw Error('salary_submission_requires_review')
  if (receipt.reservation) {
    const recorded = await store.submitSalary(receipt.reservation, {
      txHash: op.txHash,
      explorerUrl: op.explorerUrl,
      transferId: op.transferId,
      reportedFees: op.reportedFees,
    })
    if (
      !recorded &&
      !(await store.snapshot()).treasuryOps.some(
        (o) =>
          o.id === receipt.reservation &&
          o.txHash === op.txHash &&
          o.payrollAuthorization?.orgId === store.data.ledger.orgId,
      )
    )
      throw Error('salary_submission_requires_review')
  } else {
    await store.addTreasuryOp({ ...op, status: 'pending' }, receipt.at)
  }
  localStorage.removeItem(receipt.key)
  memory.delete(receipt.key)
  window.dispatchEvent(new Event(submissionChanged))
}
