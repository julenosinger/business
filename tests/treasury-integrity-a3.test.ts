import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { depositFixture, institution, operator } from './gateway-proof-fixture'
import type { TreasuryOp, PaymentRequest } from '../src/lib/types'
GlobalRegistrator.register()
const { gatewayConfigFor } = await import('../src/lib/gateway-config')
const { movementPeriod, treasuryMovements } = await import('../src/lib/treasury-movement')
const { normalizeGatewayBalance } = await import('../src/lib/gateway')
const { movementKind } = await import('../src/lib/treasury-selectors')
const { verifyDeposit } = await import('../src/lib/gateway-deposit-proof')
const { newPaymentTag, chargeBreakdown } = await import('../src/lib/payment-tag')
const { arcGasPlan, bookArcGas } = await import('../src/lib/accounting/arc-fee')
const { emptyData } = await import('../src/lib/store')
const { closePeriod } = await import('../src/lib/accounting/engine')
const { recoverOperation } = await import('../src/lib/accounting/operational-recovery')
const cfg = gatewayConfigFor('mainnet'),
  day = '2026-12-01T13:16:04.000Z',
  date = new Date(day)
const ctx = { actor: { id: 'owner', role: 'owner' as const, kind: 'user' as const }, now: day }
const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0')
function receipt(): PaymentRequest {
  const r: PaymentRequest = {
    id: 'invoice',
    accountId: 'ar',
    description: 'sale',
    amount: '0.600421',
    fiatAmount: 0.6,
    quotedUsdcMinor: '600000',
    paymentTag: newPaymentTag(600000n, 600421n),
    createdAt: day,
    paymentRail: 'gateway_direct',
    fromBlock: '0',
    txHash: hash(1),
    paidAt: day,
    chainId: 5042,
    chainKey: 'Arc',
    depositor: institution,
    recipient: cfg.gatewayWallet,
    status: 'paid',
  }
  r.depositEvidence = verifyDeposit(r, r.txHash!, depositFixture(r.txHash!, institution, operator, r.amount, date))
  return r
}
function spend(n: number, recipient = operator): TreasuryOp {
  const amount = '0.' + n
  return {
    id: 'op' + n,
    note: 'invoice',
    date: day,
    chain: 'Arc',
    destChain: 'Arc',
    recipient,
    wallet: institution,
    kind: 'spend',
    accountId: 'ap' + n,
    amount,
    txHash: hash(n + 5),
    status: 'confirmed',
    receiptEvidence: {
      chainId: 5042,
      to: recipient,
      txHash: hash(n + 5),
      accountId: 'ap' + n,
      blockNumber: '12',
      amountMinor: String(n * 100000),
      gatewayProof: {
        kind: 'spend',
        contract: cfg.gatewayMinter,
        depositor: institution,
        logIndex: 4,
        blockHash: hash(10),
      },
    },
  }
}
test('two same-chain mints and one verified commercial deposit share the same principal totals', () => {
  const rows = treasuryMovements([spend(2, institution), spend(1, institution)], [receipt()], institution)
  expect(rows.map((r) => r.kind).sort()).toEqual(['linked_withdrawal', 'linked_withdrawal', 'receipt'])
  for (const period of [7, 30, 90] as const) {
    const s = movementPeriod(rows, period, date, 'America/Sao_Paulo')
    expect([s.inflow, s.outflow, s.net, s.operations]).toEqual([600421n, 300000n, 300421n, 3])
    expect(s.buckets.reduce((sum, b) => sum + b.inflow - b.outflow, 0n)).toBe(s.net)
  }
})
test('distinguishes independent payments, external sends, owned withdrawals and cross-chain routing', () => {
  const independent = spend(1)
  expect(movementKind(independent)).toBe('payment')
  expect(movementKind({ ...independent, accountId: undefined })).toBe('send')
  const own = { ...spend(1, institution), accountId: undefined }
  expect(movementKind(own)).toBe('withdrawal')
  expect(movementKind({ ...own, destChain: 'Base' })).toBe('cross_chain')
  expect(movementKind({ ...independent, destChain: 'Base' })).toBe('payment')
})
test('pending, failed, missing proof, reused and wrong-scope events never inflate totals', () => {
  const op = spend(1),
    req = receipt()
  for (const changed of [
    { status: 'pending' },
    { status: 'failed' },
    { receiptEvidence: undefined },
    { reviewReason: 'evidence_reused' },
    { receiptEvidence: { ...op.receiptEvidence, amountMinor: '2' } },
    { wallet: operator },
  ]) {
    const s = movementPeriod(treasuryMovements([{ ...op, ...changed } as TreasuryOp], [], institution), 30, date)
    expect(s.operations).toBe(0)
  }
  expect(treasuryMovements([], [{ ...req, depositEvidence: undefined }])[0].confirmed).toBe(false)
  expect(movementPeriod(treasuryMovements([], [req, { ...req, id: 'second-claim' }]), 30, date).operations).toBe(0)
})
test('same Gateway deposit from two modules is one canonical event', () => {
  const req = receipt(),
    e = req.depositEvidence!
  const op: TreasuryOp = {
    ...spend(1),
    kind: 'deposit',
    amount: req.amount,
    wallet: institution,
    txHash: req.txHash,
    accountId: undefined,
    receiptEvidence: {
      chainId: 5042,
      to: cfg.gatewayWallet,
      txHash: e.txHash,
      blockNumber: e.blockNumber,
      amountMinor: e.receivedMinor,
      gatewayProof: {
        kind: 'deposit',
        contract: e.contract,
        depositor: e.depositor,
        logIndex: e.logIndex,
        blockHash: e.blockHash,
      },
    },
  }
  for (const ops of [[], [op], [op, op]]) {
    const s = movementPeriod(treasuryMovements(ops, [req]), 7, date)
    expect([s.inflow, s.operations]).toEqual([600421n, 1])
  }
})
test('business-day period boundaries cross months in the configured time zone', () => {
  const row = treasuryMovements([spend(1)], [])[0]
  const now = new Date('2027-01-01T02:50:00Z')
  for (const days of [7, 30, 90] as const) {
    const edge = new Date(Date.UTC(2027, 0, 1, 2, 50) - (days - 1) * 86400000)
    const rows = [{ ...row, date: edge.toISOString() }]
    expect(movementPeriod(rows, days, now, 'America/Sao_Paulo').operations).toBe(1)
    rows[0] = { ...row, date: new Date(edge.getTime() - 86400000).toISOString() }
    expect(movementPeriod(rows, days, now, 'America/Sao_Paulo').operations).toBe(0)
  }
})
test('Circle balance rejects inconsistent or malformed responses and preserves missing pending data', () => {
  const balance = {
    token: 'USDC' as const,
    totalConfirmedBalance: '2.117550',
    breakdown: [
      {
        depositor: institution,
        totalConfirmed: '2.117550',
        breakdown: [{ chain: 'Arc' as const, confirmedBalance: '2.117550' }],
      },
    ],
  }
  const norm = (b: unknown, a = institution) =>
    normalizeGatewayBalance(b as Parameters<typeof normalizeGatewayBalance>[0], a)
  expect(norm(balance).unified).toBeNull()
  expect(norm({ ...balance, totalPendingBalance: '0.000001' }).unified).toBe('2.117551')
  for (const bad of [
    { ...balance, totalConfirmedBalance: 'invalid' },
    { ...balance, breakdown: [] },
    { ...balance, totalPendingBalance: '-1' },
  ])
    expect(() => norm(bad)).toThrow()
  expect(() => norm(balance, operator)).toThrow()
})
test('payment tag provenance, historical candidates and undocumented overpayments remain distinct', () => {
  const r = receipt()
  expect(chargeBreakdown(r)).toMatchObject({ tag: 421n, received: 600421n, unidentified: 0n })
  expect(chargeBreakdown({ ...r, paymentTag: undefined })).toMatchObject({
    tag: null,
    historicalCandidate: 421n,
    unidentified: 421n,
  })
  expect(
    chargeBreakdown({ ...r, depositEvidence: { ...r.depositEvidence!, receivedMinor: '600430' } }).unidentified,
  ).toBe(9n)
  expect(() => newPaymentTag(1n, 5000n)).toThrow()
})
test('authorized future tag policies are scoped, auditable and revocable', () => {
  const d = emptyData(),
    action = { kind: 'tag_policy' as const, enable: true, document: 'Customer refund terms v2' }
  expect(recoverOperation(d, action, { ...ctx, actor: { ...ctx.actor, role: 'auditor' } })).toBe(d)
  const updated = recoverOperation(d, action, ctx)
  expect(updated.ledger.paymentTagPolicy).toMatchObject({
    orgId: d.ledger.orgId,
    credit: 'customer_refund',
    document: action.document,
  })
  expect(recoverOperation(updated, action, ctx)).toBe(updated)
  const revoked = recoverOperation(updated, { ...action, enable: false }, ctx)
  expect(revoked.ledger.paymentTagPolicy).toBeUndefined()
  expect(revoked.ledger.journal).toEqual(d.ledger.journal)
})
test('Arc gas requires verified principal, exact native precision, institutional payer and documented bearer', () => {
  const d = emptyData(),
    r = receipt(),
    source = { kind: 'request' as const, id: r.id }
  d.requests = [r]
  d.settings.treasuryDepositors = { mainnet: institution }
  const read = depositFixture(r.txHash!, institution, operator, r.amount, date)
  read.receipt = { ...read.receipt, from: institution, gasUsed: 100n, effectiveGasPrice: 10000000000n }
  expect(arcGasPlan(d, source, read)?.minor).toBe(1n)
  expect(bookArcGas(d, source, read, '', ctx)).toBe(d)
  const booked = bookArcGas(d, source, read, 'Documented company expense', ctx)
  expect(booked.ledger.fees).toHaveLength(1)
  expect(booked.ledger.journal[0].lines.map((l) => l.amountMinor)).toEqual(['1', '1'])
  expect(bookArcGas(booked, source, read, 'duplicate', ctx)).toBe(booked)
  const closed = closePeriod(d.ledger, '2026-12', 'mainnet', ctx)
  expect(bookArcGas({ ...d, ledger: closed.ledger }, source, read, 'closed period', ctx).ledger.journal).toHaveLength(0)
  read.receipt.from = operator
  expect(arcGasPlan(d, source, read)?.eligible).toBe(false)
  read.receipt.from = institution
  read.receipt.gasUsed = 101n
  expect(arcGasPlan(d, source, read)?.minor).toBeUndefined()
  read.receipt.status = 'reverted'
  expect(arcGasPlan(d, source, read)).toBeUndefined()
})

test('matched finalized mint and source burn post only the institutional Gateway fee', async () => {
  const { encodeAbiParameters, encodeEventTopics, pad, parseAbiItem, zeroAddress } = await import('viem')
  const { getChain } = await import('../src/onchain-facts')
  const { gatewayBurnFee, bookBurnFee } = await import('../src/lib/accounting/gateway-burn-fee')
  const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
  const transfer = parseAbiItem('event Transfer(address indexed from,address indexed to,uint256 value)')
  const mintEvent = parseAbiItem(
    'event AttestationUsed(address indexed token,address indexed recipient,bytes32 indexed transferSpecHash,uint32 sourceDomain,bytes32 sourceDepositor,bytes32 sourceSigner,uint256 value)',
  )
  const burnEvent = parseAbiItem(
    'event GatewayBurned(address indexed token,address indexed depositor,bytes32 indexed transferSpecHash,uint32 destinationDomain,bytes32 destinationRecipient,address signer,uint256 value,uint256 fee,uint256 fromAvailable,uint256 fromWithdrawing)',
  )
  const spec = hash(3) as `0x${string}`,
    recipient = operator as `0x${string}`,
    src = institution as `0x${string}`
  const domain = getChain(5042)!.cctpDomain!
  const value = 100000n,
    fee = 18459n,
    op = spend(1)
  const m = depositFixture(op.txHash!, src, recipient, '0.1', date),
    b = depositFixture(hash(9), src, recipient, '0.1', date)
  m.receipt.logs = [
    {
      address: cfg.usdcToken,
      logIndex: 2,
      topics: encodeEventTopics({ abi: [transfer], args: { from: zeroAddress, to: recipient } }) as `0x${string}`[],
      data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    },
    {
      address: cfg.gatewayMinter,
      logIndex: 4,
      topics: encodeEventTopics({
        abi: [mintEvent],
        args: { token: cfg.usdcToken, recipient, transferSpecHash: spec },
      }) as `0x${string}`[],
      data: encodeAbiParameters(
        [{ type: 'uint32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
        [domain, pad(src), pad(src), value],
      ),
    },
  ]
  b.receipt.logs = [
    {
      address: cfg.gatewayWallet,
      logIndex: 0,
      topics: encodeEventTopics({
        abi: [burnEvent],
        args: { token: cfg.usdcToken, depositor: src, transferSpecHash: spec },
      }) as `0x${string}`[],
      data: encodeAbiParameters(
        [
          { type: 'uint32' },
          { type: 'bytes32' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [domain, pad(recipient), src, value, fee, value + fee, 0n],
      ),
    },
  ]
  const reads = { mint: m, burn: b },
    d = emptyData()
  d.treasuryOps = [op]
  d.settings.treasuryDepositors = { mainnet: src }
  d.settings.currency = 'USDC'
  expect(gatewayBurnFee(op, reads)?.feeMinor).toBe('18459')
  const booked = bookBurnFee(d, op.id, reads, ctx)
  expect(booked.ledger.fees).toHaveLength(1)
  expect(bookBurnFee(booked, op.id, reads, ctx)).toBe(booked)
  const period = { from: '2026-12-01', to: '2026-12-31', label: 'December' }
  expect(treasuryReportKpis(booked, 'mainnet', period)).toMatchObject({ opex: 0.018459, profit: -0.018459, outflow: 0 })
  expect(treasuryReportKpis(booked, 'testnet', period).opex).toBe(0)
  expect(
    treasuryReportKpis({ ...booked, settings: { ...booked.settings, currency: 'BRL' } }, 'mainnet', period)
      .unconvertedUsdc,
  ).toBe(0.018459)
  expect(gatewayBurnFee({ ...op, amount: '0.2' }, reads)).toBeUndefined()
  expect(gatewayBurnFee(op, { ...reads, burn: { ...b, finalizedThrough: 0n } })).toBeUndefined()
  expect(
    bookBurnFee({ ...d, settings: { ...d.settings, treasuryDepositors: { mainnet: recipient } } }, op.id, reads, ctx)
      .ledger.fees,
  ).toHaveLength(0)
})

test('finalized Circle components match the mint, exact burn, source and destination', async () => {
  const { circleFeeComponents } = await import('../src/lib/gateway-fee-details')
  const op = spend(1),
    spec = hash(2)
  const proof = { chainId: 5042, transferSpecHash: spec, feeMinor: '18459' } as NonNullable<TreasuryOp['burnFee']>
  const line = { domain: 26, transferSpecHash: spec, baseFee: '0.0035', transferFee: '0' }
  const fees = { token: 'USDC', total: '0.018459', forwardingFee: '0.014959', perIntent: [line] }
  const body = { destinationDomain: 26, status: 'finalized', transactionHash: op.txHash, fees }
  expect(circleFeeComponents(op, proof, body)).toEqual({ base: 3500n, transfer: 0n, forwarding: 14959n, total: 18459n })
  for (const wrong of [
    { status: 'pending' },
    { transactionHash: hash(7) },
    { destinationDomain: 2 },
    { fees: { ...fees, total: '0.02' } },
    { fees: { ...fees, perIntent: [{ ...line, transferSpecHash: hash(99) }] } },
    { fees: { ...fees, forwardingFee: '0.014958' } },
  ]) {
    expect(circleFeeComponents(op, proof, { ...body, ...wrong })).toBeUndefined()
  }
})
