import { afterEach, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { encodeAbiParameters, encodeEventTopics, pad, parseAbiItem, zeroAddress, type Hex } from 'viem'
import type { Store } from '../src/lib/store'
import type { AppData, TreasuryOp } from '../src/lib/types'
import { depositFixture, institution } from './gateway-proof-fixture'
GlobalRegistrator.register()
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { gatewayOperationProof } = await import('../src/lib/gateway-operation-proof')
const { gatewayConfigFor } = await import('../src/lib/gateway-config')
const { getChain } = await import('../src/onchain-facts')
const { supplierPaymentPending, supplierRecipients } = await import('../src/lib/supplier-payment')
const { recoverSupplierFunding, supplierFundingPlan, documentSeparatePayment } =
  await import('../src/lib/accounting/supplier-funding')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { closePeriod } = await import('../src/lib/accounting/engine')
const destination = ('0x' + '2'.repeat(40)) as Hex
const hash = ('0x' + '3'.repeat(64)) as Hex
const cfg = gatewayConfigFor('mainnet')
const cleanup: Array<() => void> = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
  localStorage.clear()
})
function mount() {
  const root = createRoot(document.createElement('div'))
  let store: Store
  function Capture() {
    store = useStore()
    return null
  }
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  cleanup.push(() => React.act(() => root.unmount()))
  return { get: () => store, write: (fn: (s: Store) => void) => React.act(() => fn(store)) }
}
function createPurchase() {
  const api = mount()
  api.write((s) => s.updateSettings({ currency: 'USDC', treasuryDepositors: { mainnet: institution } }))
  api.write((s) =>
    s.addProduct({
      name: 'Fixture goods',
      sku: 'HOTFIX',
      category: 'Fixtures',
      unit: 'u',
      stock: 0,
      minStock: 0,
      price: 0.11,
      cost: 0.07,
    }),
  )
  api.write((s) =>
    s.recordPurchase({
      paidNow: false,
      dueDate: '2027-01-01',
      items: [{ productId: s.data.products[0].id, qty: 3, cost: 0.07 }],
    }),
  )
  return { api, a: api.get().data.accounts[0] }
}
function makeSpend(accountId: string) {
  const value = 210000n
  const read = depositFixture(hash, institution, destination, '0.21')
  const transfer = parseAbiItem('event Transfer(address indexed from,address indexed to,uint256 value)')
  const mint = parseAbiItem(
    'event AttestationUsed(address indexed token,address indexed recipient,bytes32 indexed transferSpecHash,uint32 sourceDomain,bytes32 sourceDepositor,bytes32 sourceSigner,uint256 value)',
  )
  read.receipt.logs = [
    {
      address: cfg.usdcToken,
      logIndex: 0,
      topics: encodeEventTopics({ abi: [transfer], args: { from: zeroAddress, to: destination } }) as Hex[],
      data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    },
    {
      address: cfg.gatewayMinter,
      logIndex: 1,
      topics: encodeEventTopics({
        abi: [mint],
        args: { token: cfg.usdcToken, recipient: destination, transferSpecHash: ('0x' + 'a'.repeat(64)) as Hex },
      }) as Hex[],
      data: encodeAbiParameters(
        [{ type: 'uint32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
        [getChain(5042)!.cctpDomain!, pad(institution), pad(institution), value],
      ),
    },
  ]
  const op: TreasuryOp = {
    id: 'fixture-spend',
    date: new Date().toISOString(),
    chain: 'Arc',
    destChain: 'Arc',
    wallet: institution,
    recipient: destination,
    kind: 'spend',
    accountId,
    amount: '0.21',
    txHash: hash,
    status: 'confirmed',
    note: 'Fixture purchase',
  }
  const v = gatewayOperationProof(op, 5042, read)
  expect(v.state).toBe('confirmed')
  op.receiptEvidence = {
    accountId,
    amountMinor: String(value),
    chainId: 5042,
    blockNumber: '900',
    to: destination,
    txHash: hash,
    gatewayProof: v.gatewayProof,
  }
  return { op, read }
}
function historical() {
  const { api, a } = createPurchase()
  api.write((s) => s.settleAccount(a.id))
  const { op, read } = makeSpend(a.id)
  api.write((s) => s.importData({ ...s.data, treasuryOps: [op] }))
  api.write((s) => s.reconcileAccounting(op.id))
  const d = api.get().data
  const ctx = {
    now: new Date().toISOString(),
    actor: { kind: 'user' as const, id: 'fixture-owner', role: 'owner' as const },
  }
  expect(d.treasuryOps[0].reviewReason).toBe('already_settled')
  return { api, a, op: d.treasuryOps[0], read, d, ctx }
}
test('ad hoc wallet lookup considers active suppliers in this business and destination environment', () => {
  const { api, a } = createPurchase()
  for (const name of ['Fixture North', 'Fixture South'])
    api.write((s) => s.addContact({ kind: 'supplier', name, doc: '', email: '', phone: '', wallet: destination }))
  const d = api.get().data
  const candidates = supplierRecipients(d, a.id, destination, 'Arc')
  expect(candidates.map((c) => c.name).sort()).toEqual(['Fixture North', 'Fixture South'])
  expect(supplierRecipients(d, a.id, institution, 'Arc')).toHaveLength(0)
  expect(supplierRecipients(d, a.id, destination, 'unknown')).toHaveLength(0)
  expect(
    supplierRecipients({ ...d, contacts: d.contacts.map((c) => ({ ...c, active: false })) }, a.id, destination, 'Arc'),
  ).toHaveLength(0)
  expect(d.purchases[0].supplierId).toBeUndefined()
})
test('pending supplier transfer protects full and partial manual cash; verified Gateway settles once', async () => {
  const { api, a } = createPurchase(),
    { op } = makeSpend(a.id)
  api.write((s) => s.importData({ ...s.data, treasuryOps: [{ ...op, status: 'pending', receiptEvidence: undefined }] }))
  expect(supplierPaymentPending(api.get().data, a)).toBe(true)
  api.write((s) => {
    s.settleAccount(a.id)
    s.settleAccountPartial(a.id, 0.07)
  })
  await React.act(async () => {
    expect(await api.get().recordPurchaseCash(a.id)).toBe(false)
  })
  expect(api.get().data.accounts[0].status).toBe('open')
  api.write((s) => s.importData({ ...s.data, treasuryOps: [op] }))
  api.write((s) => s.reconcileAccounting(op.id))
  api.write((s) => s.reconcileAccounting(op.id))
  expect(api.get().data.accounts[0].settlements).toHaveLength(1)
  const entries = api.get().data.ledger.journal.filter((j) => j.lines.some((l) => l.accountCode === '1020'))
  expect(entries).toHaveLength(1)
  expect(entries[0].lines.map((l) => [l.accountCode, l.side, l.amountMinor])).toEqual([
    ['1020', 'credit', '210000'],
    ['2000', 'debit', '210000'],
  ])
})
test('only single-payment authorization and a matching final receipt can reclassify a cash settlement', () => {
  const { d, op, read, ctx } = historical()
  expect(supplierFundingPlan(d, op)?.original.lines.map((l) => l.accountCode)).toEqual(['1000', '2000'])
  const rec = (source: AppData, single = true, doc = 'Fixture operator evidence') =>
    recoverSupplierFunding(source, op.id, read, single, doc, ctx)
  const separate = documentSeparatePayment(d, op.id, 'Separate cash voucher', ctx)
  expect(separate.treasuryOps[0].unallocatedAmount).toBe(0.21)
  expect(separate.ledger.journal).toBe(d.ledger.journal)
  expect(rec(separate)).toBe(separate)
  expect(rec(d, false)).toBe(d)
  expect(rec(d, true, '')).toBe(d)
  expect(recoverSupplierFunding(d, op.id, { ...read, finalizedThrough: 0n }, true, 'document', ctx)).toBe(d)
  const closed = { ...d, ledger: closePeriod(d.ledger, ctx.now.slice(0, 7), 'mainnet', ctx).ledger }
  expect(rec(closed)).toBe(closed)
  const next = rec(d)
  expect(next.ledger.journal).toHaveLength(d.ledger.journal.length + 1)
  expect(next.ledger.journal.at(-1)!.lines.map((l) => [l.accountCode, l.side, l.amountMinor])).toEqual([
    ['1000', 'debit', '210000'],
    ['1020', 'credit', '210000'],
  ])
  expect(next.ledger.journal.slice(0, -1)).toEqual(d.ledger.journal)
  expect(next.entries).toBe(d.entries)
  expect(next.accounts).toBe(d.accounts)
  expect(next.moves).toBe(d.moves)
  expect(next.ledger.fees).toEqual(d.ledger.fees)
  const restored = JSON.parse(JSON.stringify(next))
  expect(rec(restored)).toBe(restored)
  expect(buildReconciliation(restored).find((i) => i.key === 'allocation:' + op.id)?.reason).toBe('corrected')
  expect(buildReconciliation(d).find((i) => i.key === 'account:' + op.accountId)?.state).toBe('mismatch')
})
test('reused proof, a second independent spend, wrong business or changed accounting evidence stay under review', () => {
  const { d, op, read, ctx } = historical()
  for (const second of [
    { ...op, id: 'copy' },
    { ...op, id: 'other', txHash: '0x' + '9'.repeat(64), receiptEvidence: undefined },
  ]) {
    const source = { ...d, treasuryOps: [op, second] }
    expect(supplierFundingPlan(source, op)).toBeUndefined()
    expect(recoverSupplierFunding(source, op.id, read, true, 'review', ctx)).toBe(source)
  }
  expect(supplierFundingPlan({ ...d, ledger: { ...d.ledger, orgId: 'another' } }, op)).toBeUndefined()
  expect(supplierFundingPlan({ ...d, entries: [] }, op)).toBeUndefined()
})
test('concurrent recovery commits once, refresh retains original cash history and optional recipient link', async () => {
  const { api, a, op, read, d } = historical()
  api.write((s) =>
    s.addContact({ kind: 'supplier', name: 'Fixture recipient', doc: '', phone: '', email: '', wallet: destination }),
  )
  const id = api.get().data.contacts[0].id
  await React.act(async () => {
    expect(await api.get().chooseSupplierRecipient(op.id, id)).toBe(true)
  })
  expect(api.get().data.purchases[0].supplierId).toBeUndefined()
  expect(api.get().data.accounts[0].contactId).toBeUndefined()
  await React.act(async () => {
    expect(await api.get().chooseSupplierRecipient(op.id, undefined)).toBe(true)
  })
  const peer = mount()
  await React.act(async () => {
    const results = await Promise.all(
      [api.get(), peer.get()].map((s) => s.correctSupplierFunding(op.id, read, true, 'Operator record')),
    )
    expect(results.sort()).toEqual([false, true])
  })
  const restored = mount().get().data
  expect(restored.ledger.journal).toHaveLength(d.ledger.journal.length + 1)
  expect(restored.accounts.find((x) => x.id === a.id)?.settlements).toHaveLength(1)
  expect(supplierFundingPlan(restored, restored.treasuryOps[0])?.resolved).toBe(true)
})
