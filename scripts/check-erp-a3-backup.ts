import type {AppData} from '../src/lib/types'
import type {Hex} from 'viem'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register()
const { parseBackup } = await import('../src/lib/backup')
const { movementPeriod, treasuryMovements } = await import('../src/lib/treasury-movement')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { chargeBreakdown } = await import('../src/lib/payment-tag')
const { trialBalance } = await import('../src/lib/accounting/engine')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { stockValue } = await import('../src/lib/selectors')
const { arcGasPlan } = await import('../src/lib/accounting/arc-fee')
const bytes = readFileSync(process.argv[2])
const checksum = createHash('sha256').update(bytes).digest('hex')
assert.equal(checksum, 'd64c953a1456bbcd3652bf44a5a22917574fb9c31d1d5358eca3827b933374d2')
const parsed = parseBackup(bytes.toString())
if (!parsed.ok) throw Error(parsed.error)
const d = parsed.data
const exported = JSON.parse(bytes.toString()) as {data:AppData;exportedAt:string}
const original=exported.data
assert.deepEqual(d.ledger.journal, original.ledger.journal)
assert.equal(d.ledger.journal.length, 8)
for (let pass = 0; pass < 2; pass++) {
  const rows = treasuryMovements(d.treasuryOps, d.requests, d.settings.treasuryRecipients?.mainnet)
  const t = movementPeriod(rows, 30, new Date(exported.exportedAt), d.settings.accountingTimeZone)
  assert.deepEqual([t.inflow, t.outflow, t.net, t.operations], [600421n, 300000n, 300421n, 3])
  assert.equal(rows.filter((row) => row.kind === 'linked_withdrawal').length, 2)
  assert.equal(chargeBreakdown(d.requests[0]).historicalCandidate, 421n)
  const tb = trialBalance(d.ledger, { currency: 'USDC' })[0]
  assert(tb.balanced)
  for (const [code, expected] of Object.entries({
    '1200': 10000000n,
    '3900': 10000000n,
    '4000': 600000n,
    '5000': 300000n,
    '1020': 300421n,
    '1010': 0n,
    '1100': 0n,
    '1300': 0n,
    '2000': 0n,
    '2300': 421n,
  })) {
    assert.equal(tb.rows.find((r) => r.code === code)?.balance ?? 0n, expected, code)
  }
  assert.equal(stockValue(d), 10)
  assert.equal(
    d.products.reduce((n, p) => n + p.stock, 0),
    100,
  )
  assert.deepEqual(d.shipments.map((s) => [s.id, s.status, s.receiptId]).sort(), [
    ['SHP-0001', 'delivered', 'GR-0001'],
    ['SHP-0002', 'delivered', 'GR-0002'],
  ])
  const items = buildReconciliation(d)
  for (const op of d.treasuryOps) assert(items.some((i) => i.refs.opId === op.id && i.state === 'review'))
  assert(items.some((i) => i.key === 'difference:' + d.requests[0].id && !i.resolved))
  assert.deepEqual(d.ledger.journal, original.ledger.journal)
  assert.deepEqual(d.accounts, original.accounts)
}
console.log(
  'Backup SHA-256',
  checksum,
  '· original 8 journal entries preserved · inventory 100 / 10.000000 USDC · revenue 0.60, COGS 0.30, gross 50% · Gateway +0.600421 / −0.300000 = +0.300421 · 3 operations · AP/AR/advances 0 · two beneficiaries under review · suspense 421 µUSDC',
)
function readProof(path: string) {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as {
    chainId:number; finalizedThrough:string; block:{number:string;timestamp:string;hash:Hex};
    receipt:{transactionHash:Hex;from:Hex;blockHash:Hex;blockNumber:string;gasUsed:string;effectiveGasPrice:string;status:string;
      logs:{address:Hex;topics:Hex[];data:Hex;logIndex:string;removed?:boolean}[]}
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
const paths = process.argv.slice(3)
for (const [i, path] of paths.slice(0, 3).entries()) {
  const read = readProof(path)
  const source =
    i === 0
      ? { kind: 'request' as const, id: d.requests[0].id }
      : { kind: 'operation' as const, id: d.treasuryOps[i - 1].id }
  const gas = arcGasPlan(d, source, read)
  assert(gas)
  assert.equal(gas.eligible, false)
  console.log(
    source.kind,
    read.block.number.toString(),
    gas.native,
    'native USDC gas',
    'institutional payer:',
    gas.owned,
    'eligible expense:',
    gas.eligible,
  )
}

if (paths.length >= 5) {
  const { circleFeeComponents } = await import('../src/lib/gateway-fee-details')
  const { bookBurnFee, gatewayBurnFee } = await import('../src/lib/accounting/gateway-burn-fee')
  const { closePeriod } = await import('../src/lib/accounting/engine')
  const ctx = {
    now: '2026-12-01T14:00:00Z',
    actor: { id: 'isolated-auditor', kind: 'user' as const, role: 'owner' as const },
  }
  let corrected = d
  for (let n = 0; n < 2; n++) {
    const op = d.treasuryOps[n],
      reads = { mint: readProof(paths[n + 1]), burn: readProof(paths[n + 3]) }
    const proof = gatewayBurnFee(op, reads)
    assert(proof)
    assert.equal(proof.feeMinor, '18459')
    if (paths[5 + n]) {
      const body: unknown = JSON.parse(readFileSync(paths[5 + n], 'utf8'))
      assert.deepEqual(circleFeeComponents(op, proof, body), {
        base: 3500n,
        transfer: 0n,
        forwarding: 14959n,
        total: 18459n,
      })
    }
    assert.equal(gatewayBurnFee(op, { ...reads, burn: readProof(paths[4 - n]) }), undefined)
    const closed = closePeriod(d.ledger, '2026-12', 'mainnet', ctx)
    assert.equal(bookBurnFee({ ...d, ledger: closed.ledger }, op.id, reads, ctx).ledger.journal.length, 8)
    corrected = bookBurnFee(corrected, op.id, reads, ctx)
    assert.equal(bookBurnFee(corrected, op.id, reads, ctx), corrected)
  }
  assert.deepEqual(corrected.ledger.journal.slice(0, 8), original.ledger.journal)
  assert.deepEqual(corrected.accounts, d.accounts)
  assert.deepEqual(corrected.entries, d.entries)
  const totals = movementPeriod(
    treasuryMovements(
      corrected.treasuryOps,
      corrected.requests,
      corrected.settings.treasuryRecipients?.mainnet,
      corrected.ledger,
    ),
    30,
    new Date(ctx.now),
    corrected.settings.accountingTimeZone,
  )
  assert.deepEqual([totals.operations, totals.fees, totals.afterFees], [3, 36918n, 263503n])
  const tb = trialBalance(corrected.ledger, { currency: 'USDC' })[0]
  assert(tb.balanced)
  const k = treasuryReportKpis(corrected, 'mainnet', { from: '2026-12-01', to: '2026-12-31', label: 'December' })
  assert.deepEqual([k.grossProfit, k.opex, k.profit, k.outflow], [0.3, 0.036918, 0.263082, 0.3])
  assert.equal(tb.rows.find((r) => r.code === '5130')?.balance, 36918n)
  assert.equal(tb.rows.find((r) => r.code === '1020')?.balance, 263503n)
  console.log(
    'Isolated posting: original 8 + 2 GatewayBurned fees; replays add zero. Expense 0.036918, net income before other charges 0.263082, Gateway change +0.263503 USDC.',
  )
}
