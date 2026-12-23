import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData, ReceiptInput } from '../src/lib/types'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { parseBackup } = await import('../src/lib/backup')
const { advanceTotal, billing, division, balances, validSchedule, potentialSales } =
  await import('../src/lib/service-billing')
const { today, addDays } = await import('../src/lib/format')
const { journalNet } = await import('../src/lib/accounting/obligations')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { parseMinor } = await import('../src/lib/accounting/money')

function harness(data: AppData = emptyData()) {
  setNetwork('mainnet')
  const ref = { current: data }
  const store = () =>
    storeCommands(
      ref.current,
      ref,
      (n) => {
        ref.current = n
      },
      async () => undefined,
      () => {},
    )
  return { store, d: () => ref.current }
}
function prepare(price = 150) {
  const h = harness()
  const { store, d } = h
  const r = store().addContact({ kind: 'customer', name: 'Client QA', doc: '', wallet: '', phone: '', email: '' })
  if (!r.ok) throw Error()
  expect(store().saveService({ name: 'Repair QA', active: true, price })).toBe(true)
  const items = [{ serviceId: d().services[0].id, name: 'Repair QA', price, qty: 1 }]
  expect(store().saveWorkOrder({ customerId: r.id, description: 'repair', items })).toBe(true)
  const id = d().workOrders[0].id
  const bill = {
    workOrderId: id,
    customerId: r.id,
    items,
    method: 'prazo' as const,
    dueDate: addDays(today(), 30),
    intentId: 'work-order:' + id,
  }
  function complete() {
    if (d().workOrders[0].status === 'draft') expect(store().moveWorkOrder(id, 'approved')).toBe(true)
    expect(store().moveWorkOrder(id, 'in_progress')).toBe(true)
    expect(store().moveWorkOrder(id, 'completed')).toBe(true)
  }
  return { ...h, id, bill, complete }
}
const receipt = (value: string, reference = 'ABC'): ReceiptInput => ({
  amountMinor: String(parseMinor(value, 'USDC')),
  method: 'pix',
  reference,
  date: today(),
  notes: 'QA',
})
const net = (d: AppData, kind: Parameters<typeof journalNet>[2]) =>
  d.ledger.journal.reduce((v, e) => v + journalNet(d.ledger, e, kind)!, 0n)
test('50 deposit / 150 credit / 60 partial / 40 final: one service revenue, one cash effect per receipt', () => {
  const { d, store, id, complete, bill } = prepare()
  const request = { id, expected: '150000000', approve: true, receipt: receipt('50') }
  expect(store().recordOrderAdvance(request)).toBe(true)
  expect(store().recordOrderAdvance(request)).toBe(false)
  expect(net(d(), 'cash')).toBe(50000000n)
  expect(net(d(), 'revenue_services')).toBe(0n)
  expect(net(d(), 'customer_advance')).toBe(-50000000n)
  expect(d().accounts).toHaveLength(0)
  complete()
  const input = { ...bill, terms: { expectedAdvance: '50000000', installments: division(100000000n, 2, bill.dueDate) } }
  expect(store().recordSale(input).ok).toBe(true)
  expect(store().recordSale(input).ok).toBe(false)
  expect(net(d(), 'receivable')).toBe(100000000n)
  expect(net(d(), 'cash')).toBe(50000000n)
  expect(net(d(), 'customer_advance')).toBe(0n)
  expect(billing(d(), d().workOrders[0]).state).toBe('partial')
  expect(d().entries).toHaveLength(1)
  const account = d().accounts[0]
  const part = { id: account.id, expected: '100000000', receipt: receipt('60', 'DEF') }
  expect(store().receiveAdministrative({ ...part, receipt: receipt('100.000001', 'D') })).toBe(false)
  expect(store().receiveAdministrative({ ...part, receipt: receipt('1', ' abc ') })).toBe(false)
  expect(store().receiveAdministrative(part)).toBe(true)
  expect(store().receiveAdministrative(part)).toBe(false)
  expect(net(d(), 'receivable')).toBe(40000000n)
  expect(balances(d().accounts[0]).map((x) => x.balance)).toEqual([0n, 40000000n])
  expect(d().accounts[0].dueDate).toBe(input.terms.installments[1].dueDate)
  const parsed = parseBackup(JSON.stringify(d()))
  if (!parsed.ok) throw Error('backup')
  const again = harness(hydrateStore(JSON.stringify(parsed.data)))
  expect(again.d().ledger.journal).toEqual(d().ledger.journal)
  expect(again.store().receiveAdministrative({ ...part, expected: '40000000', receipt: receipt('10', 'DEF') })).toBe(
    false,
  )
  const final = { id: account.id, expected: '40000000', receipt: receipt('40', 'GHI') }
  expect(again.store().receiveAdministrative(final)).toBe(true)
  expect(again.store().receiveAdministrative(final)).toBe(false)
  const x = again.d()
  expect(billing(x, x.workOrders[0]).state).toBe('paid')
  expect(net(x, 'revenue_services')).toBe(-150000000n)
  expect(net(x, 'cash')).toBe(150000000n)
  expect(net(x, 'receivable')).toBe(0n)
  expect(x.entries).toHaveLength(3)
  expect(x.accounts[0].settlements).toHaveLength(3)
  expect(x.ledger.events.filter((e) => e.type === 'sale.recorded')).toHaveLength(1)
  expect(
    buildReconciliation(x)
      .filter((i) => i.state === 'mismatch' || i.state === 'review')
      .map((i) => [i.group, i.reason]),
  ).toEqual([])
  again.store().cancelSale(x.sales[0].id)
  expect(again.d()).toBe(x)
})
test('deposit from POS at checkout and irregular installments, stale edits and aborted writes', () => {
  const { store, d, bill, complete } = prepare()
  complete()
  const initial = d()
  const terms = {
    expectedAdvance: '0',
    receipt: receipt('50'),
    installments: [
      { amountMinor: '60000000', dueDate: bill.dueDate },
      { amountMinor: '40000000', dueDate: addDays(bill.dueDate, 12) },
    ],
  }
  for (const wrong of [
    { ...terms, expectedAdvance: '1' },
    { ...terms, receipt: receipt('150.000001') },
    { ...terms, installments: terms.installments.slice(1) },
    { ...terms, installments: [...terms.installments].reverse() },
  ]) {
    expect(store().recordSale({ ...bill, terms: wrong }).ok).toBe(false)
    expect(d()).toBe(initial)
  }
  expect(store().recordSale({ ...bill, terms }).ok).toBe(true)
  expect(net(d(), 'receivable')).toBe(100000000n)
  expect(net(d(), 'cash')).toBe(50000000n)
  expect(d().accounts[0].installments).toEqual(terms.installments)
  expect(d().accounts[0].settlements?.[0].administrative).toEqual(terms.receipt)
})
test('documented standalone sale reconciliation, no inferred customer, no new sale or journal', () => {
  const { d, store, bill, complete, id } = prepare()
  expect(store().recordSale({ items: bill.items, method: 'pix' }).ok).toBe(true)
  complete()
  const before = d(),
    s = before.sales[0]
  expect(potentialSales(before, before.workOrders[0])).toHaveLength(1)
  expect(billing(before, before.workOrders[0]).state).toBe('unbilled')
  expect(store().recordSale(bill).ok).toBe(false)
  expect(store().reconcileWorkOrder({ orderId: id, saleId: s.id, decision: 'linked', evidence: '' })).toBe(false)
  expect(
    store().reconcileWorkOrder({ orderId: id, saleId: s.id, decision: 'linked', evidence: 'document review QA' }),
  ).toBe(true)
  expect(d().sales).toEqual(before.sales)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().sales[0].customerId).toBeUndefined()
  expect(d().workOrders[0].saleId).toBe(s.id)
  expect(billing(d(), d().workOrders[0]).state).toBe('paid')
  expect(store().recordSale(bill).ok).toBe(false)
})
test('advance cancellation retains the liability until reviewed and can reopen without a refund', () => {
  const { store, d, id, complete, bill } = prepare()
  expect(store().moveWorkOrder(id, 'approved')).toBe(true)
  const input = { id, expected: '150000000', receipt: receipt('150') }
  expect(store().recordOrderAdvance({ ...input, receipt: receipt('150.000001') })).toBe(false)
  expect(store().recordOrderAdvance(input)).toBe(true)
  expect(store().moveWorkOrder(id, 'canceled', 'review')).toBe(true)
  expect(store().recordSale(bill).ok).toBe(false)
  expect(buildReconciliation(d()).some((i) => i.reason === 'deposit_refund_review')).toBe(true)
  expect(net(d(), 'customer_advance')).toBe(-150000000n)
  expect(store().moveWorkOrder(id, 'approved', 'return')).toBe(true)
  complete()
  expect(advanceTotal(d().workOrders[0])).toBe(150000000n)
  expect(store().recordSale({ ...bill, terms: { expectedAdvance: '150000000', installments: [] } }).ok).toBe(true)
  expect(d().accounts[0].status).toBe('paid')
  expect(net(d(), 'receivable')).toBe(0n)
  expect(d().entries).toHaveLength(1)
})
test('six-decimal schedules conserve totals and allocate remainder without negative balances', () => {
  for (const v of [
    '0.01',
    '0.02',
    '0.03',
    '0.07',
    '0.30',
    '0.80',
    '1.20',
    '17',
    '20',
    '30',
    '40',
    '50',
    '100',
    '150',
    '0.000003',
  ]) {
    const minor = parseMinor(v, 'USDC')!
    const rows = division(minor, 3, '2027-01-31')
    expect(rows.map((x) => x.dueDate)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
    expect(validSchedule(rows, minor)).toBe(true)
    expect(rows.reduce((s, r) => s + BigInt(r.amountMinor), 0n)).toBe(minor)
  }
})

const { tracePurchase, entryPurchase } = await import('../src/lib/purchase-trace')
const { monthPeriod, kpis } = await import('../src/lib/selectors')
function purchase(pending: boolean) {
  const { store, d } = harness()
  const c = store().addContact({ kind: 'supplier', name: 'Supplier QA', doc: '', phone: '', wallet: '', email: '' })
  if (!c.ok) throw Error()
  const productId = store().addProduct({
    name: 'QA',
    sku: 'X',
    stock: 0,
    cost: 0,
    price: 20,
    unit: 'un',
    category: 'QA',
    minStock: 0,
  })
  const input = {
    supplierId: c.id,
    paidNow: false,
    awaitReceipt: pending,
    intentId: 'BUY-01',
    dueDate: addDays(today(), 30),
    items: [{ productId, qty: 2, cost: 15 }],
  }
  expect(store().recordPurchase(input)).toBe(true)
  expect(store().recordPurchase(input)).toBe(false)
  return { store, d, p: d().purchases[0] }
}
test('purchase detail follows linked payable, goods and payment without fabricating cash', () => {
  const { store, d, p } = purchase(false)
  const before = tracePurchase(d(), p)!
  expect(before.account?.status).toBe('open')
  expect(before.events.some((e) => !!e.journalEntryId)).toBe(true)
  expect(before.moves[0].purchaseId).toBe(p.id)
  expect(d().entries).toHaveLength(0)
  expect(before.receipts).toHaveLength(0)
  store().settleAccountPartial(before.account!.id, 10)
  store().settleAccount(before.account!.id)
  const after = tracePurchase(d(), p)!
  expect(after.account?.settlements?.map((s) => s.amount)).toEqual([10, 20])
  expect(after.events.filter((e) => e.payload.settlementId)).toHaveLength(2)
  for (const e of d().entries) {
    expect(entryPurchase(d(), e)).toEqual(p)
    expect(entryPurchase(d(), { ...e, environment: 'testnet' })).toBeUndefined()
    expect(entryPurchase(d(), { ...e, sourceId: undefined })).toBeUndefined()
  }
  expect(tracePurchase({ ...d(), purchases: [p, p] }, p)).toBeUndefined()
  expect(before.moves).toEqual(after.moves)
  expect(d().products[0].stock).toBe(2)
})
test('receipt link, repeated delivery, historical move matching, unknown and cross-organization references', () => {
  const { store, d } = purchase(true)
  const shipment = d().shipments[0]
  const rq = {
    lines: [{ itemId: shipment.items[0].id, receivedQty: 2, damagedQty: 0 }],
    closeWithDifference: false,
    notes: 'QA',
  }
  expect(store().receiveShipmentGoods(shipment.id, rq).ok).toBe(true)
  expect(store().receiveShipmentGoods(shipment.id, rq).ok).toBe(false)
  const current = d(),
    p = current.purchases[0],
    row = tracePurchase(current, p)!
  expect(row.receipts[0].lines[0].acceptedQty).toBe(2)
  expect(row.moves).toHaveLength(1)
  expect(row.moves[0].receiptId).toBe(row.receipts[0].id)
  const old = { ...row.moves[0], purchaseId: undefined, receiptId: undefined }
  expect(tracePurchase({ ...current, moves: [old] }, p)?.moves).toHaveLength(1)
  expect(tracePurchase({ ...current, moves: [old, { ...old, id: 'unverified' }] }, p)?.moves).toHaveLength(0)
  expect(tracePurchase({ ...current, moves: [{ ...old, note: 'not evidence' }] }, p)?.moves).toHaveLength(0)
  const foreign = tracePurchase({ ...current, ledger: { ...current.ledger, orgId: 'other' } }, p)!
  expect(foreign.events).toHaveLength(0)
  expect(foreign.moves).toHaveLength(0)
  expect(foreign.receipts).toHaveLength(0)
  expect(foreign.shipments).toHaveLength(0)
  expect(current.products[0].stock).toBe(2)
  expect(current.entries).toHaveLength(0)
})
test('intentional administrative payroll settlements, IDs and journals survive reload and repeated competence', () => {
  const { d, store } = harness()
  for (const [i, salary] of [5, 7, 5].entries())
    expect(
      store().addEmployee({
        name: 'QA ' + i,
        role: 'Support',
        wallet: '',
        registration: 'ID' + i,
        admission: '2026-01-01',
        salary,
        active: true,
      }).ok,
    ).toBe(true)
  expect(store().runPayroll('2026-12', '2027-01-05')).toBe(3)
  for (const a of d().accounts) store().settleAccount(a.id)
  const saved = d()
  expect(saved.accounts.every((a) => a.status === 'paid')).toBe(true)
  expect(net(saved, 'payroll_payable')).toBe(0n)
  expect(net(saved, 'cash')).toBe(-17000000n)
  const re = harness(hydrateStore(JSON.stringify(saved)))
  expect(re.store().runPayroll('2026-12', '2027-01-05')).toBe(0)
  expect(re.d().accounts).toEqual(saved.accounts)
  expect(re.d().ledger.journal).toEqual(saved.ledger.journal)
  expect(re.d().entries).toEqual(saved.entries)
})
test('several deposits, checkout collection and final receipt produce one economic result with exact micro units', () => {
  const { store, d, id, bill, complete } = prepare(1.2)
  expect(store().recordOrderAdvance({ id, expected: '1200000', approve: true, receipt: receipt('0.01') })).toBe(true)
  expect(store().recordOrderAdvance({ id, expected: '1190000', receipt: receipt('0.02', 'QA-02') })).toBe(true)
  expect(kpis(d(), monthPeriod())).toMatchObject({ inflow: 0.03, revenue: 0 })
  complete()
  const terms = {
    expectedAdvance: '30000',
    receipt: receipt('0.07', 'QA-03'),
    installments: division(1100000n, 3, bill.dueDate),
  }
  expect(store().recordSale({ ...bill, terms }).ok).toBe(true)
  expect(kpis(d(), monthPeriod())).toMatchObject({ inflow: 0.1, revenue: 1.2 })
  expect(
    store().receiveAdministrative({ id: d().accounts[0].id, expected: '1100000', receipt: receipt('1.10', 'QA-04') }),
  ).toBe(true)
  expect(net(d(), 'cash')).toBe(1200000n)
  expect(net(d(), 'customer_advance')).toBe(0n)
  expect(net(d(), 'receivable')).toBe(0n)
  expect(kpis(d(), monthPeriod())).toMatchObject({ inflow: 1.2, revenue: 1.2 })
  expect(
    buildReconciliation(d())
      .filter((i) => i.state === 'mismatch' || i.state === 'review')
      .map((i) => i.reason),
  ).toEqual([])
})
test('foreign tenant, altered or missing evidence cannot discharge an advance', () => {
  const { store, id, d, bill, complete } = prepare()
  expect(store().recordOrderAdvance({ id, expected: '150000000', approve: true, receipt: receipt('50') })).toBe(true)
  complete()
  const data = d()
  for (const source of [
    { ...data, ledger: { ...data.ledger, orgId: 'other' } },
    { ...data, entries: [] },
    { ...data, entries: [{ ...data.entries[0], amount: 100 }] },
  ]) {
    const h = harness(source)
    expect(billing(source, source.workOrders[0]).state).toBe('review')
    expect(h.store().recordSale({ ...bill, terms: { expectedAdvance: '50000000' } }).ok).toBe(false)
    expect(h.d()).toEqual(source)
  }
})

test('old chart adds the advance account only on confirmation, never reuses an occupied code', () => {
  const h = prepare()
  const raw = h.d()
  const chart = raw.ledger.chart.filter((a) => a.subtype !== 'customer_advance')
  const account = raw.ledger.chart.find((a) => a.subtype === 'customer_advance')!
  const data = hydrateStore(JSON.stringify({ ...raw, ledger: { ...raw.ledger, chart } }))
  const request = { id: h.id, expected: '150000000', approve: true, receipt: receipt('1') }
  expect(data.ledger.chart).toEqual(chart)
  const blocked = harness({ ...data, ledger: { ...data.ledger, chart: [...chart, { ...account, subtype: 'group' }] } })
  const unchanged = blocked.d()
  expect(blocked.store().recordOrderAdvance(request)).toBe(false)
  expect(blocked.d()).toBe(unchanged)
  const legacy = harness(data)
  expect(legacy.store().recordOrderAdvance(request)).toBe(true)
  expect(legacy.d().ledger.chart.filter((a) => a.subtype === 'customer_advance')).toHaveLength(1)
  expect(legacy.store().removeEntry(legacy.d().entries[0].id).ok).toBe(false)
  expect(legacy.d().entries).toHaveLength(1)
})
test('distinct anonymous POS receipt requires evidence and leaves the earlier cash and sale untouched', () => {
  const { d, store, bill, complete, id } = prepare(20)
  expect(store().recordSale({ items: bill.items, method: 'dinheiro' }).ok).toBe(true)
  complete()
  const previous = d()
  const review = {
    orderId: id,
    saleId: previous.sales[0].id,
    decision: 'distinct' as const,
    evidence: 'QA independent documents checked',
  }
  expect(store().reconcileWorkOrder(review)).toBe(true)
  expect(store().reconcileWorkOrder(review)).toBe(false)
  expect(store().recordSale(bill).ok).toBe(true)
  expect(d().sales).toHaveLength(2)
  expect(d().sales[1]).toEqual(previous.sales[0])
  expect(d().entries).toEqual(previous.entries)
  expect(billing(d(), d().workOrders[0]).state).toBe('invoiced')
  expect(d().accounts[0].amount).toBe(20)
})
test('mixed order discounts and advance leave one stock movement, one sale and one COGS recognition', () => {
  const { store, d, id, bill, complete } = prepare(30)
  const productId = store().addProduct({
    name: 'Product',
    sku: 'M01',
    stock: 10,
    cost: 0.1,
    price: 0.2,
    unit: 'un',
    category: 'QA',
    minStock: 0,
  })
  const items = [
    { ...bill.items[0], discount: 0.01 },
    { productId, price: 0.2, qty: 2, discount: 0.02 },
  ]
  expect(store().saveWorkOrder({ customerId: bill.customerId, description: 'Mixed', items }, id)).toBe(true)
  expect(store().recordOrderAdvance({ id, expected: '30370000', approve: true, receipt: receipt('0.07') })).toBe(true)
  complete()
  expect(d().products[0].stock).toBe(10)
  const input = {
    ...bill,
    items,
    terms: { expectedAdvance: '70000', installments: division(30300000n, 3, bill.dueDate) },
  }
  expect(store().recordSale(input).ok).toBe(true)
  expect(store().recordSale(input).ok).toBe(false)
  expect(net(d(), 'revenue_sales')).toBe(-380000n)
  expect(net(d(), 'revenue_services')).toBe(-29990000n)
  expect(net(d(), 'cogs')).toBe(200000n)
  expect(net(d(), 'receivable')).toBe(30300000n)
  expect(d().products[0].stock).toBe(8)
  expect(d().moves.filter((m) => m.kind === 'out')).toHaveLength(1)
  expect(d().workOrders[0].originalQuoteMinor).toBe('30000000')
  expect(d().workOrders[0].history?.map((e) => e.status)).toEqual([
    'draft',
    'approved',
    'in_progress',
    'completed',
    'invoiced',
  ])
})
