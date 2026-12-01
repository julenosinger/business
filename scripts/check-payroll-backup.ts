import type { AppData } from '../src/lib/types'
import type { Hex } from 'viem'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register()
const { parseBackup } = await import('../src/lib/backup')
const { movementPeriod, treasuryMovements } = await import('../src/lib/treasury-movement')
function readProof(path: string) {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      chainId: number
      finalizedThrough: string
      block: { number: string; timestamp: string; hash: Hex }
      receipt: {
        transactionHash: Hex
        from: Hex
        blockHash: Hex
        blockNumber: string
        gasUsed: string
        effectiveGasPrice: string
        status: string
        logs: { address: Hex; topics: Hex[]; data: Hex; logIndex: string; removed?: boolean }[]
      }
    },
    rec = raw.receipt
  return {
    chainId: raw.chainId,
    finalizedThrough: BigInt(raw.finalizedThrough),
    block: { ...raw.block, number: BigInt(raw.block.number), timestamp: BigInt(raw.block.timestamp) },
    receipt: {
      ...rec,
      blockNumber: BigInt(rec.blockNumber),
      status: rec.status === '0x1' ? 'success' : 'reverted',
      gasUsed: BigInt(rec.gasUsed),
      effectiveGasPrice: BigInt(rec.effectiveGasPrice),
      logs: rec.logs.map((l) => ({ ...l, logIndex: Number(BigInt(l.logIndex)) })),
    },
  }
}

const { gatewayBurnFee } = await import('../src/lib/accounting/gateway-burn-fee')
const { circleFeeComponents } = await import('../src/lib/gateway-fee-details')
const { verifyDeposit } = await import('../src/lib/gateway-deposit-proof')
const { trialBalance } = await import('../src/lib/accounting/engine')
const bytes = readFileSync(process.argv[2])
assert.equal(
  createHash('sha256').update(bytes).digest('hex'),
  'c677032be174084c96ecd0b49c7fd829431528420cf7d7e104c5179096c8bf95',
)
const parsed = parseBackup(bytes.toString())
if (!parsed.ok) throw Error(parsed.error)
const d = parsed.data
const original = JSON.parse(bytes.toString()) as { data: AppData; exportedAt: string }
const prefix = process.argv[3]
const deposit = d.requests.find((r) => r.paymentRail === 'gateway_direct' && r.status === 'paid')!
assert.equal(verifyDeposit(deposit, deposit.txHash!, readProof(prefix + '-deposit.json'))?.receivedMinor, '1000226')
const period = movementPeriod(
  treasuryMovements(d.treasuryOps, d.requests),
  30,
  new Date(original.exportedAt),
  d.settings.accountingTimeZone,
)
assert.deepEqual([period.inflow, period.outflow, period.operations], [1000226n, 500000n, 2])
const rows = []
for (const [i, op] of d.treasuryOps.entries()) {
  const account = d.accounts.find((a) => a.id === op.accountId)!
  const beneficiary = account.employeeId
    ? d.employees.find((e) => e.id === account.employeeId)?.wallet
    : d.contacts.find((c) => c.id === account.contactId)?.wallet
  assert(beneficiary && beneficiary.toLowerCase() === op.recipient?.toLowerCase())
  const reads = {
    mint: readProof(prefix + '-mint-' + i + '.json'),
    burn: readProof(prefix + '-burn-' + i + '.json'),
  }
  const proof = gatewayBurnFee(op, reads)
  assert(proof)
  const parts = circleFeeComponents(op, proof, JSON.parse(readFileSync(prefix + '-circle-' + i + '.json', 'utf8')))
  assert(parts)
  assert.equal(parts.base, 3500n)
  assert.equal(parts.transfer, 0n)
  assert.notEqual(proof.payer.toLowerCase(), deposit.depositor?.toLowerCase())
  rows.push({
    salary: !!account.employeeId,
    due: Math.round(account.amount * 1e6),
    principal: BigInt(proof.principalMinor),
    fee: parts.total,
    forwarding: parts.forwarding,
    mint: reads.mint.block.number,
    burn: reads.burn.block.number,
  })
}
assert.deepEqual(
  rows.map((r) => [r.due, r.principal, r.fee]),
  [
    [1000, 1000n, 18505n],
    [2000, 2000n, 18459n],
    [5000, 10000n, 18459n],
    [500000, 500000n, 18459n],
  ],
)
assert.equal(
  rows.reduce((n, r) => n + r.fee, 0n),
  73882n,
)
assert.equal(
  rows.filter((r) => r.salary).reduce((n, r) => n + r.fee, 0n),
  55423n,
)
const tb = trialBalance(d.ledger, { currency: 'USDC' })[0]
assert(tb.balanced)
for (const [code, value] of Object.entries({ '1200': 10000000n, '4000': 1000000n, '5000': 500000n, '2300': 226n }))
  assert.equal(tb.rows.find((r) => r.code === code)?.balance, value)
assert.equal(d.shipments[0].status, 'delivered')
assert.equal(d.shipments[0].receiptId, 'GR-0001')
assert.deepEqual(d.ledger.journal, original.data.ledger.journal)
assert.equal(d.ledger.journal.length, 6)
console.table(rows)
console.log(
  'Verified 4 separate Gateway burns/mints and finalized Circle responses, distinct inbound/outbound depositors, 6 original entries, inventory 10 USDC and payment tag 226 µUSDC.',
)

// Exercise authorized repair in a disposable copy. This is a hypothetical company-ownership
// document, not a finding that the organization owns the historical outbound depositor.
const { recoverPayroll } = await import('../src/lib/accounting/payroll-recovery')
const { bookBurnFee } = await import('../src/lib/accounting/gateway-burn-fee')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { gatewayOperationProof } = await import('../src/lib/gateway-operation-proof')
const { closePeriod } = await import('../src/lib/accounting/engine')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { payrollNeedsProof } = await import('../src/lib/payroll-payment')
const ctx = {
  now: original.exportedAt,
  actor: { id: 'isolated-scenario', role: 'owner' as const, kind: 'user' as const },
}
const december = { from: '2026-12-01', to: '2026-12-31', label: 'December' }
let next = structuredClone(d)
const document = 'Fixture only: company-funded debit and original settlement matched'
for (const [i, op] of d.treasuryOps.entries()) {
  const reads = {
    mint: readProof(prefix + '-mint-' + i + '.json'),
    burn: readProof(prefix + '-burn-' + i + '.json'),
  }
  const verification = gatewayOperationProof(op, 5042, reads.mint)
  const transfer = verification.transfers![0]
  next = {
    ...next,
    treasuryOps: next.treasuryOps.map((o) =>
      o.id !== op.id
        ? o
        : {
            ...o,
            status: 'confirmed',
            receiptEvidence: {
              chainId: 5042,
              txHash: op.txHash!,
              blockNumber: verification.blockNumber!.toString(),
              gatewayProof: verification.gatewayProof,
              accountId: op.accountId,
              to: transfer.to,
              amountMinor: transfer.amountMinor.toString(),
            },
          },
    ),
  }
  assert.equal(bookBurnFee(next, op.id, reads, ctx), next)
  next = recoverPayroll(next, { kind: 'funding_document', id: op.id, document }, ctx)
  if (i < 3) {
    const a = next.accounts.find((a) => a.id === op.accountId)!
    assert(payrollNeedsProof(next, a))
    const accrual = { kind: 'salary_accrual' as const, id: a.id, document }
    const closed = { ...next, ledger: closePeriod(next.ledger, '2026-12', 'mainnet', ctx).ledger }
    assert.equal(recoverPayroll(closed, accrual, ctx), closed)
    next = recoverPayroll(next, accrual, ctx)
    assert.equal(recoverPayroll(next, accrual, ctx), next)
    const action = { kind: 'salary_link' as const, id: op.id, reads, document }
    const wrong = { ...action, reads: { ...reads, burn: readProof(prefix + '-burn-' + ((i + 1) % 4) + '.json') } }
    assert.equal(recoverPayroll(next, wrong, ctx), next)
    next = recoverPayroll(next, action, ctx)
    assert.equal(recoverPayroll(next, action, ctx), next)
    assert(!payrollNeedsProof(next, a))
  }
  next = bookBurnFee(next, op.id, reads, ctx)
  assert.equal(bookBurnFee(next, op.id, reads, ctx), next)
}
assert.deepEqual(next.ledger.journal.slice(0, 6), d.ledger.journal)
assert.equal(next.ledger.journal.length, 16)
assert.deepEqual(next.accounts, d.accounts)
assert.deepEqual(next.entries, d.entries)
assert.deepEqual(next.products, d.products)
const final = trialBalance(next.ledger, { currency: 'USDC' })[0]
assert(final.balanced)
for (const [code, expected] of Object.entries({
  '5110': 8000n,
  '2100': 0n,
  '5130': 73882n,
  '2300': 226n,
  '1200': 10000000n,
}))
  assert.equal(final.rows.find((r) => r.code === code)?.balance, expected)
const metrics = treasuryReportKpis(next, 'mainnet', december)
assert.deepEqual([metrics.revenue, metrics.cogs, metrics.grossProfit, metrics.profit], [1, 0.5, 0.5, 0.418118])
assert.equal(next.treasuryOps[2].unallocatedAmount, 0.005)
assert(buildReconciliation(next).some((r) => r.refs.opId === next.treasuryOps[2].id && r.state === 'review'))
const flows = movementPeriod(
  treasuryMovements(next.treasuryOps, next.requests, undefined, next.ledger),
  30,
  new Date(ctx.now),
)
assert.deepEqual(
  [flows.inflow, flows.outflow, flows.fees, flows.operations, flows.afterFees],
  [1000226n, 513000n, 73882n, 5, 413344n],
)
console.log(
  'Disposable authorized scenario: 6 original + 3 salary accruals + 3 links + 4 fees; replay adds zero. Gross 0.50, conditional result 0.418118, unallocated 0.005, analytical Gateway change +0.413344 USDC.',
)
