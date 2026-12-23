import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData, WorkOrderLine } from '../src/lib/types'
import type { CostAction, CostDraft } from '../src/lib/service-costs'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { addDays, today } = await import('../src/lib/format')
const { setNetwork } = await import('../src/lib/network')
const { journalNet } = await import('../src/lib/accounting/obligations')
const { applyCost } = await import('../src/lib/service-costs')
const { servicePerformance, serviceRows, summarize, progress, marginBps } = await import('../src/lib/service-profit')
const { parseBackup } = await import('../src/lib/backup')
const { reverseEntry } = await import('../src/lib/accounting/engine')
const day = today(),
  later = addDays(day, 7)
const ctx = { now: new Date().toISOString(), actor: { kind: 'user' as const, id: 'QA' } }
const period = { from: day, to: later, label: 'QA' }
const net = (d: AppData, sub: Parameters<typeof journalNet>[2]) =>
  d.ledger.journal.reduce((n, j) => n + journalNet(d.ledger, j, sub)!, 0n)
const receipt = (amountMinor: string, reference: string) => ({
  amountMinor,
  reference,
  date: day,
  method: 'pix' as const,
})
function setup(mixed = false, price = 250, discount = 0, currency: 'BRL' | 'USDC' = 'USDC') {
  setNetwork('mainnet')
  const ref = { current: emptyData() }
  const d = () => ref.current
  const store = () =>
    storeCommands(
      d(),
      ref,
      (n) => {
        ref.current = n
      },
      async () => undefined,
      () => {},
    )
  if (currency === 'BRL') store().updateSettings({ currency })
  const customer = store().addContact({
    kind: 'customer',
    name: 'Customer QA',
    wallet: '',
    phone: '',
    doc: '',
    email: '',
  })
  if (!customer.ok) throw Error()
  const product = (sku: string, cost: number, stock = 4) =>
    store().addProduct({ name: sku, sku, category: 'Parts', unit: 'un', stock, cost, minStock: 0, price: 20 })
  const sold = product('Product QA', 4)
  const part = product('Component QA', 60)
  expect(
    store().addEmployee({ name: 'Worker QA', role: 'QA', admission: day, salary: 17, wallet: '', active: true }).ok,
  ).toBe(true)
  expect(store().saveService({ name: 'Repair QA', active: true, pricing: 'quote', category: 'Repair' })).toBe(true)
  const items: WorkOrderLine[] = [{ serviceId: d().services[0].id, name: 'Repair QA', qty: 1, price, discount }]
  if (mixed) items.push({ productId: sold, name: 'Product QA', qty: 2, price: 20, discount: 2 })
  const customerId = customer.id
  const input = {
    items,
    customerId,
    description: 'QA',
    scheduled: day,
    plan: { start: day, finish: later, delivery: later, trackDelivery: true },
  }
  expect(store().saveWorkOrder(input)).toBe(true)
  const o = () => d().workOrders[0]
  const orderId = o().id
  const bill = {
    workOrderId: orderId,
    customerId,
    items,
    method: 'prazo' as const,
    dueDate: later,
    intentId: 'work-order:' + orderId,
  }
  const request = (action: CostAction) => ({
    orgId: d().ledger.orgId,
    orderId,
    currency: o().currency,
    action,
    revision: o().costing?.audit.length ?? 0,
  })
  const doIt = (action: CostAction) => store().manageOrder(request(action))
  const run = (action: CostAction) => expect(doIt(action)).toBeNull()
  const draft = (name: string, unit: string, patch: Partial<CostDraft> = {}): CostDraft => ({
    id: 'cost-id-' + name,
    actual: true,
    date: day,
    due: later,
    quantity: '1',
    category: 'transport',
    unit,
    reference: 'DOC-' + name,
    description: name,
    source: 'expense',
    ...patch,
  })
  function post(x: CostDraft) {
    run({ kind: 'save', draft: x })
    run({ kind: 'post', id: x.id })
    return o().costing!.rows.find((r) => r.id === x.id)!
  }
  const move = (state: ReturnType<typeof o>['status']) => expect(store().moveWorkOrder(orderId, state)).toBe(true)
  const stock = () => d().products.find((p) => p.id === part)!.stock
  const view = () => servicePerformance(d(), o())
  const invoice = () => expect(store().recordSale(bill).ok).toBe(true)
  return {
    d,
    ref,
    store,
    product,
    sold,
    part,
    customerId,
    input,
    o,
    view,
    move,
    stock,
    request,
    doIt,
    run,
    draft,
    post,
    bill,
    invoice,
    orderId,
  }
}
test('reviewed order: snapshot, advance, stock + labor + bills, 125.000000 Pix, delivery, independent reload', () => {
  const { d, store, input, part, o, orderId, move, stock, view, run, draft, post, bill } = setup()
  const planned = draft('estimate', '100', { actual: false })
  run({ kind: 'save', draft: { ...planned, unit: '98' } })
  run({ kind: 'save', draft: planned })
  expect(store().saveWorkOrder({ ...input, description: 'updated' }, orderId)).toBe(true)
  expect(view().estimated).toBe(100000000n)
  expect(view().planned).toBe(150000000n)
  expect(view().actual).toBeNull()
  const before = d()
  const advance = {
    kind: 'advance' as const,
    id: orderId,
    expected: '250000000',
    approve: true,
    operationId: 'op-deposit',
    receipt: receipt('125000000', 'DEP'),
  }
  expect(store().submitReceipt(advance).ok).toBe(true)
  expect(o().costing?.approved?.estimates).toEqual([planned.id])
  expect(view().recognized).toBeNull()
  expect(view().cashIn).toBe(125000000n)
  expect(view().due).toBeNull()
  expect(stock()).toBe(4)
  expect(net(d(), 'customer_advance')).toBe(-125000000n)
  const start = d()
  expect(
    store().manageOrder({
      orderId,
      currency: 'USDC',
      orgId: d().ledger.orgId,
      revision: 2,
      action: { kind: 'save', draft: planned },
    }),
  ).toBe('state')
  expect(d()).toBe(start)
  move('in_progress')
  const material = post(draft('part', '', { source: 'stock', productId: part, category: 'part' }))
  expect(stock()).toBe(3)
  expect(net(d(), 'cogs') - net(before, 'cogs')).toBe(60000000n)
  expect(material.moveId).toBeTruthy()
  const after = d()
  post(draft('hours', '20', { source: 'labor', employeeId: d().employees[0].id, quantity: '90', category: 'labor' }))
  expect(d().ledger.events).toEqual(after.ledger.events)
  expect(d().accounts).toEqual(after.accounts)
  expect(d().entries).toEqual(after.entries)
  const expense = post(draft('supplies', '2.50', { quantity: '4', category: 'material' }))
  post(draft('travel', '5'))
  expect(d().accounts).toHaveLength(2)
  expect(d().entries).toHaveLength(1)
  expect(view().actual).toBe(105000000n)
  expect(view().profit).toBeNull()
  expect(view().pending).toBe(15000000n)
  move('completed')
  expect(progress(o(), day).awaiting).toBe(true)
  run({ kind: 'review' })
  expect(view().profit).toBeNull()
  expect(store().recordSale({ ...bill, terms: { expectedAdvance: '125000000' } }).ok).toBe(true)
  expect(view()).toMatchObject({
    recognized: 250000000n,
    actual: 105000000n,
    variance: 5000000n,
    profit: 145000000n,
    margin: 5800n,
    projected: 6000n,
    delta: -200n,
    due: 125000000n,
    cashIn: 125000000n,
    flow: 125000000n,
  })
  const final = {
    kind: 'receivable' as const,
    id: d().accounts[0].id,
    operationId: 'op-final',
    expected: '125000000',
    receipt: receipt('125000000', 'FINAL'),
  }
  const count = d().ledger.events.length
  expect(store().submitReceipt(final).ok).toBe(true)
  expect(store().submitReceipt(final)).toMatchObject({ ok: true, replayed: true })
  expect(d().ledger.events.length).toBe(count + 1)
  expect(net(d(), 'revenue_services')).toBe(-250000000n)
  expect(net(d(), 'customer_advance')).toBe(0n)
  expect(view().due).toBe(0n)
  expect(view().cashIn).toBe(250000000n)
  store().settleAccountPartial(expense.accountId!, 4.5)
  expect(view()).toMatchObject({ paid: 4500000n, pending: 10500000n, flow: 245500000n, profit: 145000000n })
  store().settleAccount(expense.accountId!)
  expect(view()).toMatchObject({ paid: 10000000n, pending: 5000000n, flow: 240000000n })
  expect(d().sales.length).toBe(1)
  const history = o().history
  run({ kind: 'deliver' })
  const delivered = d()
  run({ kind: 'deliver' })
  expect(d()).toBe(delivered)
  expect(o().history).toEqual(history)
  expect(progress(o(), day)).toMatchObject({ finished: true, awaiting: false, completed: day, delivered: day })
  expect(store().moveWorkOrder(orderId, 'in_progress', 'retry')).toBe(false)
  const loaded = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: d() }))
  if (!loaded.ok) throw Error(loaded.error)
  const recovered = hydrateStore(JSON.stringify(loaded.data))
  expect(recovered.workOrders).toEqual(JSON.parse(JSON.stringify(d().workOrders)))
  expect(servicePerformance(recovered, recovered.workOrders[0])).toEqual(view())
  expect(summarize(serviceRows(recovered, 'mainnet', period, day))).toMatchObject({
    margin: 5800n,
    profit: 145000000n,
    actual: 105000000n,
    estimate: 100000000n,
    due: 0n,
  })
  for (const j of d().ledger.journal)
    expect(j.lines.reduce((n, l) => n + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n)).toBe(0n)
})
test('mixed order: sold product and consumed part never share a deduction, discounts net per line', () => {
  const { d, move, sold, part, doIt, draft, post, view, invoice, run } = setup(true, 255, 5)
  move('approved')
  expect(doIt({ kind: 'save', draft: draft('bad', '', { source: 'stock', category: 'part', productId: sold }) })).toBe(
    'sold',
  )
  post(draft('used', '', { source: 'stock', category: 'part', productId: part }))
  move('in_progress')
  move('completed')
  invoice()
  expect(view().profit).toBeNull()
  run({ kind: 'review' })
  expect(view()).toMatchObject({
    recognized: 250000000n,
    product: 38000000n,
    productCost: 8000000n,
    actual: 60000000n,
    profit: 190000000n,
    orderProfit: 220000000n,
    due: 288000000n,
  })
  expect(d().products.find((p) => p.id === sold)?.stock).toBe(2)
  expect(net(d(), 'cogs')).toBe(68000000n)
  expect(serviceRows(d(), 'mainnet', period, day)[0].category).toBe('Repair')
  expect(serviceRows(d(), 'testnet', period, day)).toEqual([])
})
test('purchase attribution, stock, operation replay after lost ack, strict reversal and prior balances', () => {
  const { d, store, move, orderId, part, draft, run, post, stock, doIt } = setup()
  expect(
    store().recordPurchase({ paidNow: false, dueDate: later, items: [{ productId: part, cost: 60, qty: 1 }] }),
  ).toBe(true)
  const inbound = d().moves[0]
  const before = d()
  const component = draft('purchase', '', { source: 'stock', category: 'part', productId: part, inboundId: inbound.id })
  run({ kind: 'save', draft: { ...component, actual: false, id: 'estimate-stock' } })
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(stock()).toBe(5)
  move('approved')
  const row = post(component)
  expect(stock()).toBe(4)
  expect(row.purchaseId).toBe(before.purchases[0].id)
  expect(row.purchaseAccountId).toBe(before.accounts[0].id)
  expect(d().accounts).toEqual(before.accounts)
  const state = d()
  run({ kind: 'post', id: row.id })
  expect(d()).toBe(state)
  expect(store().moveWorkOrder(orderId, 'canceled', 'note')).toBe(false)
  expect(doIt({ kind: 'save', draft: { ...component, id: 'second-stock' } })).toBe('purchase')
  expect(reverseEntry(d().ledger, row.journalId!, 'test reason', ctx).ok).toBe(false)
  run({ kind: 'reverse', id: row.id, note: 'returned item' })
  expect(net(d(), 'inventory')).toBe(net(before, 'inventory'))
  expect(net(d(), 'cogs')).toBe(0n)
  expect(stock()).toBe(5)
  expect(d().moves).toHaveLength(before.moves.length + 2)
  const done = d()
  run({ kind: 'reverse', id: row.id, note: 'returned item' })
  expect(d()).toBe(done)
  expect(store().moveWorkOrder(orderId, 'canceled', 'work canceled')).toBe(true)
})

test('closed period, stale stock, duplicated document, canceled or altered payable cannot commit', () => {
  const { d, ref, store, draft, part, doIt, move, run, post } = setup()
  move('approved')
  const row = post(draft('cab', '12'))
  expect(store().updateAccount(row.accountId!, { amount: 0 })).toBe(false)
  expect(store().cancelAccount(row.accountId!).ok).toBe(false)
  store().removeAccount(row.accountId!)
  expect(d().accounts).toHaveLength(1)
  const second = draft('another', '12', { reference: '  doc-CAB  ' })
  run({ kind: 'save', draft: second })
  const before = d()
  expect(doIt({ kind: 'post', id: second.id })).toBe('duplicate')
  expect(d()).toBe(before)
  run({ kind: 'discard', id: second.id })
  const x = draft('stock', '', { source: 'stock', category: 'part', productId: part })
  run({ kind: 'save', draft: x })
  const previous = d()
  ref.current = {
    ...previous,
    ledger: { ...previous.ledger, periods: [{ key: day.slice(0, 7), status: 'closed', environment: 'mainnet' }] },
  }
  const closed = d()
  expect(doIt({ kind: 'post', id: x.id })).toBe('period')
  expect(store().settleAccount(row.accountId!)).toBe(false)
  expect(doIt({ kind: 'reverse', id: row.id, note: 'no longer needed' })).toBe('period')
  expect(d()).toBe(closed)
  ref.current = { ...previous, products: previous.products.map((p) => ({ ...p, cost: 1 })) }
  expect(doIt({ kind: 'post', id: x.id })).toBe('stale')
  ref.current = { ...previous, products: previous.products.map((p) => ({ ...p, costCurrency: null })) }
  expect(doIt({ kind: 'post', id: x.id })).toBe('basis')
  ref.current = { ...previous, products: previous.products.map((p) => ({ ...p, stock: 0 })) }
  expect(doIt({ kind: 'post', id: x.id })).toBe('stock')
  ref.current = previous
  run({ kind: 'reverse', id: row.id, note: 'unused' })
  expect(d().accounts[0].canceledAt).toBe(day)
  expect(net(d(), 'payable')).toBe(0n)
  expect(net(d(), 'expense_freight')).toBe(0n)
  expect(d().entries).toHaveLength(0)
})
test('existing paid and open bills allocate once without duplicating expenses and unlink without undoing original', () => {
  const { d, store, draft, post, run, doIt, move, view } = setup()
  move('approved')
  const accountId = store().addAccount({
    kind: 'payable',
    description: 'QA travel',
    contactName: 'External',
    amount: 30,
    dueDate: later,
    category: 'Viagens e deslocamentos',
  })
  store().settleAccountPartial(accountId, 5)
  const before = d()
  const bill = draft('trip', '', { source: 'bill', accountId, category: 'travel' })
  const r = post(bill)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().accounts).toEqual(before.accounts)
  expect(view()).toMatchObject({ actual: 30000000n, paid: 5000000n, pending: 25000000n, flow: -5000000n })
  expect(doIt({ kind: 'save', draft: { ...bill, id: 'another-id' } })).toBe('bill')
  store().settleAccount(accountId)
  const paid = d()
  expect(view()).toMatchObject({ paid: 30000000n, pending: 0n })
  run({ kind: 'reverse', id: r.id, note: 'correct attribution' })
  expect(d().ledger.journal).toEqual(paid.ledger.journal)
  expect(d().accounts).toEqual(paid.accounts)
  expect(view().actual).toBeNull()
  expect(post({ ...bill, id: 'allocated-again' }).accountId).toBe(accountId)
  expect(view().paid).toBe(30000000n)
})
test('documented zero differs from missing costs, provisional totals never imply complete margins', () => {
  const { d, move, invoice, view, run, doIt, post, draft } = setup()
  move('approved')
  move('in_progress')
  move('completed')
  invoice()
  expect(view()).toMatchObject({ actual: null, profit: null, margin: null })
  expect(doIt({ kind: 'review' })).toBe('pending')
  const before = d()
  post(draft('free', '0'))
  expect(d().accounts).toEqual(before.accounts)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(view().actual).toBe(0n)
  expect(view().profit).toBeNull()
  run({ kind: 'review' })
  expect(view().margin).toBe(10000n)
  const extra = draft('next', '300')
  run({ kind: 'save', draft: extra })
  expect(view().profit).toBeNull()
  expect(doIt({ kind: 'review' })).toBe('pending')
  run({ kind: 'post', id: extra.id })
  run({ kind: 'review' })
  expect(view()).toMatchObject({ profit: -50000000n, margin: -2000n, cashIn: 0n, flow: 0n })
  expect(marginBps(-1n, 0n)).toBeNull()
  expect(marginBps(1n, 3n)).toBe(3333n)
})
test('six decimal integrity, fractional labor minutes prorated once and duplicate salary avoided', () => {
  const { d, store, move, post, doIt, draft, view } = setup()
  move('approved')
  const employeeId = d().employees[0].id
  expect(store().runPayroll(day.slice(0, 7), later)).toBe(1)
  const salary = d().accounts[0]
  store().settleAccount(salary.id)
  const before = d()
  post(draft('minute', '1', { category: 'labor', source: 'labor', employeeId }))
  expect(view().actual).toBe(16667n)
  expect(d().accounts).toEqual(before.accounts)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(store().runPayroll(day.slice(0, 7), later)).toBe(0)
  for (const [i, price] of ['0,01', '0.02', '0.03', '0.07', '0.30', '0.80', '1.20', '0.000001'].entries())
    post(draft('cash' + i, price))
  expect(view().actual).toBe(2446668n)
  expect(doIt({ kind: 'save', draft: draft('bad', '0.0000001') })).toBe('invalid')
  expect(doIt({ kind: 'save', draft: draft('bad', '-2') })).toBe('invalid')
  expect(doIt({ kind: 'save', draft: draft('bad', '0', { quantity: '0' }) })).toBe('invalid')
  expect(
    doIt({
      kind: 'save',
      draft: draft('time', '1', { category: 'labor', source: 'labor', employeeId, quantity: '2.5' }),
    }),
  ).toBe('labor')
  expect(view().paid).toBe(0n)
})
test('delivery is optional, explicitly confirmed only after completion and date changes preserve prior commitments', () => {
  const { d, store, orderId, move, o, run, doIt } = setup()
  expect(o().scheduled).toBe(day)
  expect(doIt({ kind: 'deliver' })).toBe('state')
  expect(doIt({ kind: 'plan', plan: { finish: later, start: day, delivery: day, trackDelivery: true } })).toBe('dates')
  run({ kind: 'plan', plan: { finish: day, delivery: day, trackDelivery: true } })
  expect(o().scheduleHistory?.[1].previous?.finish).toBe(later)
  expect(progress(o(), later)).toMatchObject({ lateFinish: true, lateDelivery: true, awaiting: false })
  move('approved')
  move('in_progress')
  move('completed')
  const done = o().history?.find((r) => r.status === 'completed')
  expect(progress(o(), later)).toMatchObject({ lateFinish: false, lateDelivery: true, awaiting: true })
  expect(store().moveWorkOrder(orderId, 'in_progress', 'additional work')).toBe(true)
  expect(progress(o(), later).completed).toBeUndefined()
  run({ kind: 'plan', plan: { trackDelivery: false } })
  move('completed')
  expect(o().history?.filter((h) => h.status === 'completed')).toHaveLength(2)
  expect(o().history?.find((h) => h.status === 'completed')).toEqual(done)
  expect(doIt({ kind: 'deliver' })).toBe('state')
  expect(progress(o(), later).awaiting).toBe(false)
  expect(d().ledger.events.some((e) => e.payload.workOrderId === orderId)).toBe(false)
})
test('organization, roles, network, stale reviewer and currency boundaries', () => {
  const { d, doIt, draft, request, run } = setup()
  const x = draft('unit', '1', { actual: false })
  const save = request({ kind: 'save', draft: x })
  expect(applyCost(d(), { ...save, orgId: 'other' }, ctx)).toEqual({ ok: false, error: 'access' })
  expect(applyCost(d(), { ...save, currency: 'USD' }, ctx)).toEqual({ ok: false, error: 'access' })
  for (const actor of [
    { kind: 'user' as const, role: 'auditor' as const, id: 'QA' },
    { kind: 'agent' as const, id: 'QA' },
  ]) {
    expect(applyCost(d(), save, { ...ctx, actor })).toEqual({ ok: false, error: 'access' })
  }
  expect(
    applyCost({ ...d(), workOrders: d().workOrders.map((o) => ({ ...o, environment: 'testnet' })) }, save, ctx),
  ).toEqual({ ok: false, error: 'access' })
  run(save.action)
  expect(applyCost(d(), save, ctx)).toEqual({ ok: false, error: 'stale' })
  expect(doIt({ kind: 'post', id: x.id })).toBe('state')
  expect(serviceRows(d(), 'mainnet', { ...period, from: later }, day)).toHaveLength(0)
})
test('supplier goods receipt, linked source IDs, no purchase expense until consumption', () => {
  const { store, d, part, move, post, draft, stock } = setup()
  const s = store().addContact({ kind: 'supplier', name: 'Supplier QA', doc: '', wallet: '', phone: '', email: '' })
  if (!s.ok) throw Error()
  const purchase = {
    paidNow: false,
    awaitReceipt: true,
    dueDate: later,
    supplierId: s.id,
    intentId: 'incoming-parts',
    items: [{ productId: part, qty: 2, cost: 60 }],
  }
  expect(store().recordPurchase(purchase)).toBe(true)
  expect(store().recordPurchase(purchase)).toBe(false)
  const shipment = d().shipments[0]
  const received = {
    notes: 'QA',
    closeWithDifference: false,
    lines: [{ itemId: shipment.items[0].id, receivedQty: 2, damagedQty: 0 }],
  }
  expect(store().receiveShipmentGoods(shipment.id, received).ok).toBe(true)
  expect(store().receiveShipmentGoods(shipment.id, received).ok).toBe(false)
  const inbound = d().moves[0],
    before = d()
  expect(stock()).toBe(6)
  move('approved')
  const linked = post(
    draft('component', '', { source: 'stock', category: 'part', productId: part, inboundId: inbound.id }),
  )
  expect(linked.receiptId).toBe(d().receipts[0].id)
  expect(linked.shipmentId).toBe(shipment.id)
  expect(linked.supplierId).toBe(s.id)
  expect(linked.itemRef).toBe(shipment.items[0].id)
  expect(d().accounts).toEqual(before.accounts)
  expect(d().ledger.journal.length).toBe(before.ledger.journal.length + 1)
  expect(stock()).toBe(5)
})

test('dedicated and shared purchases: proven supplier disbursements follow the bill once, consumption stays separate', () => {
  const { d, store, move, part, draft, post, view } = setup()
  expect(
    store().recordPurchase({ paidNow: false, dueDate: later, items: [{ productId: part, cost: 60, qty: 2 }] }),
  ).toBe(true)
  const account = d().accounts[0].id
  const source = { source: 'stock' as const, category: 'part' as const, productId: part, inboundId: d().moves[0].id }
  move('approved')
  post(draft('first', '', source))
  expect(view()).toMatchObject({ actual: 60000000n, pending: 0n, sharedPurchases: 1 })
  store().settleAccountPartial(account, 20)
  expect(view().paid).toBe(0n)
  post(draft('second', '', source))
  expect(view()).toMatchObject({ actual: 120000000n, paid: 20000000n, pending: 100000000n, exclusivePurchases: 1 })
  store().settleAccount(account)
  expect(view()).toMatchObject({ paid: 120000000n, pending: 0n, flow: -120000000n })
  expect(d().accounts).toHaveLength(1)
  expect(net(d(), 'cogs')).toBe(120000000n)
})
test('backup extension rejects invalid numbers, scope, duplicate cost identifiers and invalid version without touching originals', () => {
  const { d, move, post, draft } = setup()
  move('approved')
  post(draft('sample', '0.01'))
  const original = JSON.stringify(d())
  expect(parseBackup(original).ok).toBe(true)
  for (const patch of [
    { version: 2 },
    { orgId: 'bad' },
    { rows: null },
    { audit: [] },
    { rows: Array(2).fill(d().workOrders[0].costing!.rows[0]) },
  ]) {
    const clone = JSON.parse(original)
    Object.assign(clone.workOrders[0].costing, patch)
    expect(parseBackup(JSON.stringify(clone)).ok).toBe(false)
  }
  for (const amountMinor of ['-1', '1.01', '', null, '1e6', '99999999999999999999']) {
    const clone = JSON.parse(original)
    clone.workOrders[0].costing.rows[0].amountMinor = amountMinor
    expect(parseBackup(JSON.stringify(clone)).ok).toBe(false)
  }
  expect(JSON.stringify(d())).toBe(original)
})
test('valuation carries the fractional micro-unit, rather than dropping one when three components are posted separately', () => {
  const { d, move, post, part, draft, ref, view } = setup()
  ref.current = { ...d(), products: d().products.map((p) => (p.id === part ? { ...p, stock: 3, cost: 1 / 3 } : p)) }
  move('approved')
  const used = ['a', 'b', 'c'].map(
    (name) => post(draft(name, '', { source: 'stock', category: 'part', productId: part })).amountMinor,
  )
  expect(used).toEqual(['333333', '333334', '333333'])
  expect(view().actual).toBe(1000000n)
  expect(net(d(), 'cogs')).toBe(1000000n)
})
test('completion is a civil snapshot, reopening requires new cost review and never edits completion history', () => {
  const { o, move, post, draft, orderId, store, run, view } = setup()
  move('approved')
  move('in_progress')
  post(draft('cost', '2'))
  move('completed')
  run({ kind: 'review' })
  const event = o().history!.find((s) => s.status === 'completed')
  expect(event?.completedOn).toBe(day)
  expect(progress(o(), day, 'Pacific/Kiritimati').completed).toBe(day)
  expect(view().reviewed).toBe(true)
  expect(store().moveWorkOrder(orderId, 'in_progress', 'quality check')).toBe(true)
  move('completed')
  expect(view().reviewed).toBe(false)
  expect(o().history!.filter((s) => s.status === 'completed')).toHaveLength(2)
  expect(o().history!).toContainEqual(event)
})

const confirmCost = (draft: CostDraft): CostAction => ({ kind: 'save', confirm: true, draft })
const paidTerms = { payment: 'paid', method: 'pix', paidOn: day } as const
const partialTerms = { ...paidTerms, payment: 'partial', paidAmount: '60,00' } as const
for (const payment of ['paid', 'partial', 'later'] as const) {
  test('BRL 240 service, 150 expense, ' + payment + ' affects cash only once and never changes profit', () => {
    const { d, store, move, run, doIt, request, view, draft, invoice, o } = setup(false, 240, 0, 'BRL')
    move('approved')
    const x = draft('fuel', '150,00', {
      reference: '',
      ...(payment === 'later' ? { payment } : payment === 'paid' ? paidTerms : partialTerms),
    })
    const intent = request(confirmCost(x))
    expect(store().manageOrder(intent)).toBeNull()
    const once = d()
    expect(store().manageOrder(intent)).toBeNull()
    expect(d()).toBe(once)
    expect(doIt(confirmCost({ ...x, unit: '160' }))).toBe('duplicate')
    const costs = o().costing!.rows
    expect(costs).toHaveLength(1)
    const a = d().accounts[0]
    const paid = payment === 'paid' ? 15000n : payment === 'partial' ? 6000n : 0n
    expect(a).toMatchObject({
      currency: 'BRL',
      status: payment === 'paid' ? 'paid' : 'open',
      amount: 150,
      documentNumber: 'OS-EXP-' + x.id,
    })
    expect(costs[0]).toMatchObject({
      evidence: 'generated',
      accountId: a.id,
      state: 'posted',
      currency: 'BRL',
      amountMinor: '15000',
    })
    expect(d().accounts).toHaveLength(1)
    expect(d().entries).toHaveLength(paid ? 1 : 0)
    expect(net(d(), 'payable')).toBe(paid - 15000n)
    expect(net(d(), 'cash')).toBe(-paid)
    if (paid) {
      expect(a.settlements?.[0]).toMatchObject({
        date: day,
        operationId: 'initial-' + x.id,
        administrative: { amountMinor: String(paid), method: 'pix', reference: a.documentNumber },
      })
      expect(doIt({ kind: 'reverse', id: x.id, note: 'no refunds' })).toBe('settled')
    }
    move('in_progress')
    move('completed')
    run({ kind: 'review' })
    invoice()
    const expected = { recognized: 24000n, actual: 15000n, profit: 9000n, margin: 3750n, cashIn: 0n, due: 24000n }
    expect(view()).toMatchObject({ ...expected, paid, pending: 15000n - paid, flow: -paid })
    expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
    const restored = hydrateStore(JSON.stringify(d()))
    expect(servicePerformance(restored, restored.workOrders[0])).toMatchObject({ ...expected, paid })
    if (payment !== 'paid') store().settleAccount(a.id)
    expect(view()).toMatchObject({ ...expected, paid: 15000n, pending: 0n, flow: -15000n })
    const end = d()
    expect(store().settleAccount(a.id)).toBe(false)
    expect(d()).toBe(end)
    expect(net(d(), 'cash')).toBe(-15000n)
    expect(net(d(), 'payable')).toBe(0n)
    expect(net(d(), 'revenue_services')).toBe(-24000n)
    expect(d().ledger.events.filter((e) => e.type === 'payable.created')).toHaveLength(1)
    expect(d().ledger.events.filter((e) => e.type === 'payable.settled')).toHaveLength(payment === 'partial' ? 2 : 1)
    for (const j of d().ledger.journal) {
      expect(j.currency).toBe('BRL')
      expect(j.lines.reduce((s, l) => s + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n)).toBe(0n)
    }
  })
}
test('different currencies stay separate in the job, AP, reports, journal and backup', () => {
  const { d, move, run, draft, view, invoice } = setup()
  move('approved')
  run(confirmCost(draft('brl', '150', { currency: 'BRL', ...partialTerms })))
  run(confirmCost(draft('usd', '0.000003', { ...partialTerms, paidAmount: '0.000001' })))
  move('in_progress')
  move('completed')
  run({ kind: 'review' })
  invoice()
  expect(view()).toMatchObject({
    intact: true,
    mixed: true,
    profit: null,
    margin: null,
    flow: null,
    actual: null,
    pending: null,
    paid: null,
    recognized: 250000000n,
  })
  expect(view().currencies).toEqual([
    { currency: 'USDC', actual: 3n, paid: 1n, pending: 2n, external: 0n, received: 0n, flow: -1n },
    { currency: 'BRL', actual: 15000n, paid: 6000n, pending: 9000n, external: 0n, received: 0n, flow: -6000n },
  ])
  expect(summarize(serviceRows(d(), 'mainnet', period, day))).toMatchObject({
    profit: null,
    actual: null,
    margin: null,
  })
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
  expect(d().entries.map((e) => [e.amount, e.currency])).toEqual([
    [0.000001, 'USDC'],
    [60, 'BRL'],
  ])
})

test('a later partial uses the reviewed balance, a unique operation and a chronological receipt', () => {
  const { store, d, move, view, run, draft } = setup(false, 240, 0, 'BRL')
  move('approved')
  const start = d().ledger
  run(confirmCost(draft('terms', '150', partialTerms)))
  const id = d().accounts[0].id
  const intent = {
    operationId: 'qa-expense-2',
    expectedOpen: '9000',
    date: day,
    method: 'dinheiro' as const,
    reference: 'TR-2',
  }
  const settle = (value: number, op = intent) => store().settleAccountPartial(id, value, undefined, op)
  const before = d()
  expect(settle(91)).toBe(false)
  expect(settle(20.001)).toBe(false)
  expect(settle(20, { ...intent, date: addDays(day, -1) })).toBe(false)
  expect(settle(20, { ...intent, date: later })).toBe(false)
  expect(d()).toBe(before)
  expect(settle(20)).not.toBe(false)
  const once = d()
  expect(settle(20)).not.toBe(false)
  expect(settle(25)).toBe(false)
  expect(settle(20, { ...intent, operationId: 'other-tab' })).toBe(false)
  expect(d()).toBe(once)
  expect(view()).toMatchObject({ actual: 15000n, paid: 8000n, pending: 7000n, flow: -8000n })
  expect(settle(70, { ...intent, operationId: 'qa-expense-3', expectedOpen: '7000' })).not.toBe(false)
  expect(view()).toMatchObject({ actual: 15000n, paid: 15000n, pending: 0n, flow: -15000n })
  expect(d().accounts[0].settlements!.map((s) => s.amount)).toEqual([60, 20, 70])
  expect(start.journal).toHaveLength(2) // both opening inventories
  expect(d().ledger.journal).toHaveLength(start.journal.length + 4)
  expect(new Set(d().ledger.events.map((e) => e.idempotencyKey)).size).toBe(start.events.length + 4)
  expect(d().ledger.events.filter((e) => e.type === 'payable.settled')).toHaveLength(3)
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
})
test('expense controls reject malformed terms, unauthorized organization and closed periods without persisting either leg', () => {
  const { doIt, move, d, ref, request, draft } = setup()
  move('approved')
  const initial = d()
  const x = draft('fees', '150', { ...partialTerms, currency: 'BRL' })
  for (const patch of [
    { paidAmount: '0' },
    { paidAmount: '1e2' },
    { paidAmount: '60.001' },
    { paidAmount: '150' },
    { paidAmount: '200' },
    { method: undefined },
    { unit: '-1' },
    { unit: '1.111' },
    { currency: 'GBP' },
    { source: 'stock' },
    { source: 'labor' },
    { source: 'bill' },
    { paidOn: later },
    { paidOn: addDays(day, -1) },
    { payment: 'later' },
    { payment: 'unknown' },
    { supplierId: 'foreign-id' },
  ]) {
    expect(doIt(confirmCost({ ...x, ...patch } as CostDraft))).not.toBeNull()
    expect(d()).toBe(initial)
  }
  const op = request(confirmCost(x))
  expect(applyCost(d(), { ...op, orgId: 'other' }, ctx)).toMatchObject({ error: 'access' })
  expect(applyCost(d(), op, { ...ctx, actor: { ...ctx.actor, role: 'auditor' } })).toMatchObject({ error: 'access' })
  expect(applyCost(d(), op, ctx, (state) => state)).toMatchObject({ error: 'ledger' })
  ref.current = {
    ...initial,
    ledger: { ...initial.ledger, periods: [{ key: day.slice(0, 7), status: 'closed', environment: 'mainnet' }] },
  }
  const closed = d()
  expect(doIt(confirmCost(x))).toBe('period')
  expect(d()).toBe(closed)
  expect(d().accounts).toHaveLength(0)
  expect(d().entries).toHaveLength(0)
  expect(d().workOrders[0].costing?.rows ?? []).toHaveLength(0)
})
test('expense references are scoped to the evidence, existing links cannot post twice', () => {
  const { d, draft, run, doIt, store, move, view } = setup(false, 240, 0, 'BRL')
  move('approved')
  const supplier = (name: string) => {
    const r = store().addContact({ kind: 'supplier', name, wallet: '', phone: '', doc: '', email: '' })
    if (!r.ok) throw Error()
    return r.id
  }
  const id1 = supplier('Vendor A'),
    id2 = supplier('Vendor B')
  const x = draft('expenseA', '30', { supplierId: id1, payment: 'later', evidence: 'declared', reference: 'INV-01' })
  run(confirmCost(x))
  expect(d().accounts[0]).toMatchObject({ contactId: id1, documentNumber: x.reference, dueDate: later })
  expect(doIt(confirmCost({ ...x, id: 'duplicate-id' }))).toBe('duplicate')
  run(confirmCost({ ...x, id: 'another-id', supplierId: id2 }))
  store().updateSettings({ currency: 'USDC' })
  const accountId = store().addAccount({
    kind: 'payable',
    description: 'QA',
    contactName: 'External',
    amount: 10,
    dueDate: later,
    category: 'Outras despesas',
  })
  store().settleAccount(accountId)
  const before = d()
  const action = confirmCost(draft('linking', '', { description: 'QA', source: 'bill', accountId }))
  run(action)
  expect(d().accounts).toBe(before.accounts)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  const linked = d()
  run(action)
  expect(d()).toBe(linked)
  expect(view().currencies).toMatchObject([
    { currency: 'BRL', pending: 6000n, actual: 6000n },
    { currency: 'USDC', actual: 10000000n, paid: 10000000n },
  ])
})
test('one unpaid cost can reverse without a cash refund, settled costs require reconciliation', () => {
  const { run, draft, d, doIt, move, view } = setup()
  move('approved')
  const x = draft('charge', '0.000001', { payment: 'later', reference: '' })
  run(confirmCost(x))
  const action = { kind: 'reverse' as const, id: x.id, note: 'incorrect charge' }
  run(action)
  const after = d()
  run(action)
  expect(d()).toBe(after)
  expect(net(d(), 'payable')).toBe(0n)
  expect(view().actual).toBeNull()
  expect(d().accounts[0].canceledAt).toBe(day)
  expect(d().entries).toHaveLength(0)
  run(confirmCost({ ...x, ...paidTerms, id: 'paid-charge' }))
  expect(doIt({ ...action, id: 'paid-charge' })).toBe('settled')
  expect(view()).toMatchObject({ actual: 1n, paid: 1n, flow: -1n })
  const original = JSON.stringify(d())
  for (const patch of [
    { paidOn: later },
    { amountMinor: '2' },
    { currency: 'USD' },
    { method: 'unverified' },
    { reference: 'replacement' },
  ]) {
    const raw = JSON.parse(original)
    Object.assign(raw.workOrders[0].costing.rows[1], patch)
    expect(parseBackup(JSON.stringify(raw)).ok).toBe(false)
  }
  expect(parseBackup(original).ok).toBe(true)
})

test('legacy draft without a document retains ID, replays once and never edits a prior posted bill', () => {
  const { d, move, post, run, draft, ref, view } = setup()
  move('approved')
  const original = post(draft('oldBill', '7'))
  run({ kind: 'save', draft: draft('unposted', '12', { reference: '' }) })
  const snapshot = JSON.parse(JSON.stringify(d()))
  const legacy = snapshot.workOrders[0].costing.rows[1]
  delete legacy.evidence
  legacy.reference = ''
  const json = JSON.stringify(snapshot)
  expect(parseBackup(json).ok).toBe(true)
  ref.current = hydrateStore(json)
  const account = d().accounts[0]
  run({ kind: 'post', id: legacy.id })
  const after = d()
  run({ kind: 'post', id: legacy.id })
  expect(d()).toBe(after)
  expect(d().accounts[0].documentNumber).toBe('OS-EXP-' + legacy.id)
  expect(d().accounts[1]).toEqual(account)
  expect(d().workOrders[0].costing!.rows[0]).toEqual(original)
  expect(view()).toMatchObject({ actual: 19000000n, pending: 19000000n, paid: 0n })
})
test('settling requires separate permission from posting an accrual and fails atomically on invalid payment evidence', () => {
  const { move, d, request, draft, run } = setup()
  move('approved')
  const accountant = { ...ctx, actor: { ...ctx.actor, role: 'accountant' as const } }
  const x = draft('fee', '1', {
    ...paidTerms,
    reference: '',
    files: [{ id: 'a'.repeat(64), name: 'test.txt', size: 1, content: 'YQ==' }],
  })
  const cmd = request(confirmCost(x))
  const before = d()
  expect(
    applyCost(d(), cmd, accountant, () => {
      throw Error('forbidden')
    }),
  ).toEqual({ ok: false, error: 'access' })
  expect(applyCost(d(), request(confirmCost(draft('unpaid', '2', { payment: 'later' }))), accountant).ok).toBe(true)
  expect(d()).toBe(before)
  run(cmd.action)
  const stored = JSON.stringify(d())
  x.files![0].name = 'changed.txt'
  expect(JSON.stringify(d())).toBe(stored)
  const edited = JSON.parse(stored)
  edited.entries[0].amount = 2
  expect(parseBackup(JSON.stringify(edited)).ok).toBe(false)
  expect(parseBackup(stored).ok).toBe(true)
})

const { quotation, validQuoteHistory } = await import('../src/lib/quotation')
const { startRealization, realization, validAllocations } = await import('../src/lib/service-realization')
const { getLang, setLang } = await import('../src/lib/i18n')
const { saleNote } = await import('../src/lib/note')
function balanced(data: AppData) {
  for (const j of data.ledger.journal) {
    expect(
      j.lines.reduce((total, line) => total + (line.side === 'debit' ? 1n : -1n) * BigInt(line.amountMinor), 0n),
    ).toBe(0n)
  }
}
function withPlan(patch: Partial<CostDraft> = {}, currency: 'BRL' | 'USDC' = 'USDC') {
  const x = setup(false, 250, 30, currency)
  const p = x.draft('estimate', '100', { actual: false, category: 'part', ...patch })
  x.run({ kind: 'save', draft: p })
  x.move('approved')
  const plan = () => x.o().costing!.rows[0]
  const start = () => startRealization(x.o(), p.id, day)!
  const progress = () => realization(x.o(), plan())
  return { ...x, plan, start, progress }
}

test('quotation separates saved, gross, discount, approved and invoice using only document prices', () => {
  const { o, input, orderId, store, move, d } = setup(false, 250, 10)
  const revised = { ...input, items: [{ ...input.items[0], discount: 30 }] }
  expect(store().saveWorkOrder(revised, orderId)).toBe(true)
  expect(store().saveWorkOrder({ ...revised, description: 'edit notes' }, orderId)).toBe(true)
  expect(o().originalQuoteMinor).toBe('240000000')
  expect(o().quoteRevisions!.map((q) => q.total)).toEqual([240, 220])
  expect(o().quoteRevisions![0].items[0].discount).toBe(10)
  expect(validQuoteHistory(o())).toBe(true)
  move('approved')
  const approved = JSON.stringify(o())
  expect(
    store().saveService({ name: 'Updated', active: true, price: 990, category: 'Repair' }, d().services[0].id),
  ).toBe(true)
  expect(store().saveWorkOrder(input, orderId)).toBe(false)
  expect(JSON.stringify(o())).toBe(approved)
  expect(quotation(o().items, o().currency, o().total)).toMatchObject({
    gross: 250000000n,
    discount: 30000000n,
    net: 220000000n,
  })
  expect(validQuoteHistory({ ...o(), total: 240, items: input.items })).toBe(false)
  expect(quotation([{ qty: 2, price: 125, discount: 30 }], 'USDC', 220)?.gross).toBe(250000000n)
  expect(quotation([{ qty: 1, price: 250 }], 'USDC', 220)).toBeNull()
  expect(quotation([], 'USDC', 220)).toBeNull()
  expect(quotation([{ qty: 1, price: NaN }], 'USDC', 220)).toBeNull()
  const legacy = structuredClone(d())
  delete legacy.workOrders[0].quoteRevisions
  const loaded = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: legacy }))
  expect(loaded.ok).toBe(true)
  if (loaded.ok) expect(loaded.data.workOrders[0].quoteRevisions).toBeUndefined()
})

test('December case B: three approved estimates preserve 115 planned, 105 expected profit and no accrual', () => {
  const { draft, o, d, view, run, move, invoice, doIt } = setup(false, 250, 30)
  const lines = [
    draft('part', '100', { category: 'part', actual: false }),
    draft('trip', '5', { actual: false }),
    draft('fee', '10', { category: 'fee', actual: false }),
  ]
  const before = d()
  for (const line of lines) run({ kind: 'save', draft: line })
  expect(startRealization(o(), lines[0].id, day)).toBeUndefined()
  move('approved')
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().entries).toEqual(before.entries)
  expect(d().accounts).toHaveLength(0)
  expect(view()).toMatchObject({
    estimated: 115000000n,
    planned: 105000000n,
    approved: 220000000n,
    actual: null,
    recognized: null,
    profit: null,
  })
  const frozen = structuredClone(o().costing!.rows)
  const actual = startRealization(o(), lines[0].id, day)!
  expect(actual).toMatchObject({
    estimateId: lines[0].id,
    allocation: 1,
    category: 'part',
    description: 'part',
    unit: '100.000000',
    quantity: '1',
    reference: lines[0].reference,
  })
  expect(actual.id).not.toBe(lines[0].id)
  move('in_progress')
  run(confirmCost({ ...actual, unit: '90', ...paidTerms }))
  expect(o().costing!.rows.slice(0, 3)).toEqual(frozen)
  const s = realization(o(), frozen[0])
  expect(s).toMatchObject({ allocated: 100000000n, actual: 90000000n, variance: -10000000n, status: 'full' })
  expect(marginBps(s.variance, s.allocated)).toBe(-1000n)
  expect(realization(o(), frozen[1]).status).toBe('pending')
  expect(startRealization(o(), lines[0].id, day)).toBeUndefined()
  expect(view()).toMatchObject({
    estimated: 115000000n,
    actual: 90000000n,
    paid: 90000000n,
    planned: 105000000n,
    profit: null,
  })
  move('completed')
  invoice()
  expect(view().recognized).toBe(220000000n)
  expect(view().profit).toBeNull()
  expect(d().sales[0].items[0].discount).toBe(30)
  const initialLanguage = getLang()
  try {
    for (const lang of ['pt', 'en'] as const) {
      setLang(lang)
      const note = saleNote(d().sales[0], d().settings)
      expect(note).toContain(lang === 'pt' ? 'Valor bruto' : 'Gross amount')
      expect(note).toContain(lang === 'pt' ? 'Desconto' : 'Discount')
      expect(note).toContain(o().id)
    }
  } finally {
    setLang(initialLanguage)
  }
  for (const line of lines.slice(1)) {
    const cost = startRealization(o(), line.id, day)!
    if (line.category === 'fee') {
      const before = d()
      expect(doIt(confirmCost({ ...cost, payment: 'later' }))).toBe('classification')
      expect(d()).toBe(before)
      cost.serviceFee = 'other'
    }
    run(confirmCost({ ...cost, payment: 'later' }))
  }
  run({ kind: 'review' })
  expect(view()).toMatchObject({
    recognized: 220000000n,
    actual: 105000000n,
    variance: -10000000n,
    profit: 115000000n,
    planned: 105000000n,
    pending: 15000000n,
  })
  expect(net(d(), 'revenue_services')).toBe(-220000000n)
  balanced(d())
})

test('December case A: a cost after checkout leaves the 10 + 10 customer receipts intact', () => {
  const { store, orderId, d, bill, move, run, view, draft } = setup(false, 20)
  expect(
    store().submitReceipt({
      kind: 'advance',
      id: orderId,
      approve: true,
      operationId: 'deposit-test',
      expected: '20000000',
      receipt: receipt('10000000', 'A-DEP'),
    }).ok,
  ).toBe(true)
  move('in_progress')
  move('completed')
  expect(
    store().recordSale({
      ...bill,
      dueDate: undefined,
      terms: { expectedAdvance: '10000000', receipt: receipt('10000000', 'A-FINAL') },
    }).ok,
  ).toBe(true)
  const before = d()
  const expense = confirmCost({ ...draft('post-sale', '10'), ...paidTerms })
  run(expense)
  run(expense)
  run({ kind: 'review' })
  expect(d().sales).toEqual(before.sales)
  expect(view()).toMatchObject({
    actual: 10000000n,
    recognized: 20000000n,
    cashIn: 20000000n,
    due: 0n,
    flow: 10000000n,
    paid: 10000000n,
    profit: 10000000n,
  })
  expect(net(d(), 'customer_advance')).toBe(0n)
  balanced(d())
})

for (const mode of ['paid', 'partial', 'later'] as const) {
  test('linked ' + mode + ': BRL, reload, stale submission and duplicate protection', () => {
    const { progress, store, request, start, d, ref, o, plan, view, doIt } = withPlan(
      { unit: '150', reference: '' },
      'BRL',
    )
    const original = structuredClone(plan())
    const charge = {
      ...start(),
      ...(mode === 'paid' ? paidTerms : mode === 'partial' ? partialTerms : { payment: mode }),
    }
    const req = request(confirmCost(charge))
    const concurrent = request(confirmCost({ ...start(), ...charge }))
    expect(store().manageOrder(req)).toBeNull()
    const after = d()
    expect(store().manageOrder(concurrent)).toBeNull()
    expect(d()).toBe(after)
    const stored = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: d() }))
    if (!stored.ok) throw Error(stored.error)
    ref.current = hydrateStore(JSON.stringify(stored.data))
    const once = d()
    expect(store().manageOrder(req)).toBeNull()
    expect(doIt(confirmCost({ ...charge, unit: '151' }))).toBe('duplicate')
    expect(doIt(confirmCost({ ...charge, id: 'second-request', allocation: 2 }))).toBe('allocation')
    expect(d()).toBe(once)
    expect(progress().left).toBe(0n)
    expect(d().accounts).toHaveLength(1)
    const settled = mode === 'paid' ? 15000n : mode === 'partial' ? 6000n : 0n
    expect(view()).toMatchObject({ actual: 15000n, paid: settled, pending: 15000n - settled, flow: -settled })
    expect(d().entries).toHaveLength(mode === 'later' ? 0 : 1)
    if (mode !== 'paid') store().settleAccount(d().accounts[0].id)
    expect(view()).toMatchObject({ actual: 15000n, paid: 15000n, pending: 0n })
    expect(d().ledger.events.filter((e) => e.type === 'payable.created')).toHaveLength(1)
    expect(o().costing!.rows[0]).toEqual(original)
    balanced(d())
  })
}

test('partial quantities consume exact capacity and allow only remaining budget after reversal', () => {
  const { o, start, progress, run, doIt, d, view } = withPlan({ quantity: '4', unit: '25' })
  const first = { ...start(), quantity: '1.5', unit: '20', payment: 'later' as const }
  run(confirmCost(first))
  expect(progress()).toMatchObject({
    status: 'partial',
    allocated: 37500000n,
    actual: 30000000n,
    variance: -7500000n,
    left: 2500000n,
  })
  const next = start()
  expect(next.quantity).toBe('2.5')
  expect(next.id).not.toBe(first.id)
  const snapshot = d()
  expect(doIt(confirmCost({ ...next, quantity: '2.500001' }))).toBe('allocation')
  expect(doIt(confirmCost({ ...next, allocation: 1 }))).toBe('allocation')
  expect(d()).toBe(snapshot)
  run({ kind: 'save', draft: next })
  const pending = d()
  run(confirmCost(first))
  expect(d()).toBe(pending)
  expect(doIt(confirmCost({ ...first, unit: '21' }))).toBe('duplicate')
  expect(d()).toBe(pending)
  run(confirmCost({ ...next, unit: '24', payment: 'later' }))
  expect(progress()).toMatchObject({ status: 'full', actual: 90000000n, allocated: 100000000n, variance: -10000000n })
  run({ kind: 'reverse', id: first.id, note: 'QA correction' })
  expect(progress()).toMatchObject({ status: 'partial', corrected: true, left: 1500000n })
  expect(start().quantity).toBe('1.5')
  run(confirmCost({ ...start(), unit: '26', payment: 'later' }))
  expect(view().actual).toBe(99000000n)
  expect(progress().variance).toBe(-1000000n)
  expect(o().costing!.rows[1].state).toBe('reversed')
  expect(validAllocations(o())).toBe(true)
  balanced(d())
})

test('draft reopens without another allocation and discarded or reversed attempts keep their identities', () => {
  const { d, run, start, progress, doIt, plan } = withPlan()
  const x = start()
  run({ kind: 'save', draft: x })
  const saved = d()
  run({ kind: 'save', draft: x })
  expect(d()).toBe(saved)
  expect(start().id).toBe(x.id)
  expect(doIt({ kind: 'save', draft: { ...x, id: 'other-draft' } })).toBe('allocation')
  expect(doIt({ kind: 'save', draft: { ...x, estimateId: undefined, allocation: undefined } })).toBe('allocation')
  run({ kind: 'discard', id: x.id })
  const next = start()
  expect(next.id).not.toBe(x.id)
  run(confirmCost(next))
  expect(progress().status).toBe('full')
  run({ kind: 'reverse', id: next.id, note: 'Cost canceled' })
  expect(progress().status).toBe('reversed')
  expect(start().allocation).toBe(3)
  expect(plan().state).toBe('approved')
  expect(doIt(confirmCost(next))).toBe('state')
})

test('stock plan has no effect until posting, duplicate confirmation and correction preserve quantities', () => {
  const { d, part, run, move, stock, draft, o, view, doIt } = setup()
  const x = draft('part', '', { actual: false, source: 'stock', productId: part, quantity: '2', category: 'part' })
  const before = d()
  run({ kind: 'save', draft: x })
  move('approved')
  const frozen = structuredClone(o().costing!.rows[0])
  expect(d().moves).toEqual(before.moves)
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  const first = { ...startRealization(o(), x.id, day)!, quantity: '1' }
  expect(first.productId).toBe(part)
  run({ kind: 'save', draft: first })
  expect(stock()).toBe(4)
  run({ kind: 'post', id: first.id })
  const after = d()
  run({ kind: 'post', id: first.id })
  expect(d()).toBe(after)
  expect(stock()).toBe(3)
  expect(d().moves.length).toBe(before.moves.length + 1)
  expect(net(d(), 'cogs') - net(before, 'cogs')).toBe(60000000n)
  const second = startRealization(o(), x.id, day)!
  expect(doIt({ kind: 'save', draft: { ...second, quantity: '2' } })).toBe('allocation')
  run({ kind: 'save', draft: { ...second, reference: 'REF-PART-2' } })
  run({ kind: 'post', id: second.id })
  expect(stock()).toBe(2)
  expect(view().actual).toBe(120000000n)
  expect(view().estimated).toBe(120000000n)
  expect(startRealization(o(), x.id, day)).toBeUndefined()
  run({ kind: 'reverse', id: first.id, note: 'QA returned material' })
  expect(stock()).toBe(3)
  expect(startRealization(o(), x.id, day)!.quantity).toBe('1')
  expect(o().costing!.rows[0]).toEqual(frozen)
  expect(d().accounts).toEqual(before.accounts)
  balanced(d())
})

test('labor plan carries minutes and internal rate, even with adjusted allocation no payroll or cash is posted', () => {
  const { d, o, draft, run, move, view, post } = setup()
  const x = draft('labor', '40', {
    actual: false,
    employeeId: d().employees[0].id,
    quantity: '90',
    category: 'labor',
    source: 'labor',
  })
  run({ kind: 'save', draft: x })
  move('approved')
  const before = d()
  const first = startRealization(o(), x.id, day)!
  expect(first).toMatchObject({ employeeId: x.employeeId, quantity: '90', unit: '40.000000' })
  post({ ...first, quantity: '60', unit: '30' })
  expect(view().actual).toBe(30000000n)
  expect(view().estimated).toBe(60000000n)
  const next = startRealization(o(), x.id, day)!
  expect(next.quantity).toBe('30')
  post({ ...next, reference: 'TIME-2' })
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().ledger.events).toEqual(before.ledger.events)
  expect(d().accounts).toEqual(before.accounts)
  expect(d().employees).toEqual(before.employees)
  expect(d().entries).toEqual(before.entries)
  expect(view().actual).toBe(50000000n)
  expect(realization(o(), o().costing!.rows[0]).variance).toBe(-10000000n)
})

test('existing bill covers the reviewed remainder once, retaining original evidence without duplicate payables', () => {
  const { d, run, doIt, start, plan, store, progress, view } = withPlan({ quantity: '2', unit: '50' })
  const accountId = store().addAccount({
    kind: 'payable',
    description: 'QA',
    contactName: 'External',
    amount: 90,
    dueDate: later,
    category: 'Outras despesas',
  })
  store().settleAccountPartial(accountId, 60)
  const before = d()
  const link = confirmCost({ ...start(), source: 'bill', accountId })
  run(link)
  run(link)
  expect(progress()).toMatchObject({ left: 0n, status: 'full', variance: -10000000n })
  expect(plan().amountMinor).toBe('100000000')
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().entries).toEqual(before.entries)
  expect(d().accounts).toEqual(before.accounts)
  expect(view()).toMatchObject({ pending: 30000000n, paid: 60000000n, actual: 90000000n })
  expect(doIt(confirmCost({ ...progress().active[0], id: 'link-again', allocation: 2 }))).toBe('bill')
  store().settleAccount(accountId)
  expect(view()).toMatchObject({ pending: 0n, paid: 90000000n, actual: 90000000n })
})

test('estimate allocations preserve micro amounts, distinguish zero variance, unavailable FX and unsupported precision', () => {
  const x = withPlan({ unit: '0.000001' })
  expect(x.doIt(confirmCost({ ...x.start(), unit: '0.0000001' }))).toBe('invalid')
  x.run(confirmCost({ ...x.start(), unit: '0.000002', ...paidTerms }))
  expect(x.progress()).toMatchObject({ variance: 1n, actual: 2n, estimated: 1n })
  const y = withPlan({ unit: '0.01' }, 'BRL')
  expect(y.doIt(confirmCost({ ...y.start(), unit: '0.001' }))).toBe('invalid')
  y.run(confirmCost({ ...y.start(), unit: '0.000001', currency: 'USDC', ...paidTerms }))
  expect(y.progress()).toMatchObject({ variance: null, actual: null, status: 'full' })
  expect(y.view()).toMatchObject({ profit: null, variance: null, actual: null, flow: null, mixed: true })
  expect(y.view().currencies).toMatchObject([
    { currency: 'BRL', paid: 0n },
    { currency: 'USDC', paid: 1n },
  ])
  const z = withPlan({ unit: '0' })
  z.run(confirmCost({ ...z.start(), unit: '0', payment: 'later' }))
  expect(z.progress()).toMatchObject({ variance: 0n, actual: 0n })
  expect(marginBps(z.progress().variance, z.progress().allocated)).toBeNull()
  expect(z.d().accounts).toHaveLength(0)
})

test('a linked draft cannot change order, tenant, role, estimate or backup allocation', () => {
  const x = withPlan()
  const draft = x.start()
  const req = x.request(confirmCost({ ...draft, ...paidTerms }))
  const before = x.d()
  expect(x.store().manageOrder({ ...req, orgId: 'other' })).toBe('access')
  expect(x.store().manageOrder({ ...req, orderId: 'other' })).toBe('access')
  expect(applyCost(before, req, { ...ctx, actor: { ...ctx.actor, role: 'auditor' } })).toEqual({
    ok: false,
    error: 'access',
  })
  expect(x.doIt(confirmCost({ ...draft, estimateId: 'foreign-plan' }))).toBe('allocation')
  expect(x.doIt(confirmCost({ ...draft, allocation: 3 }))).toBe('allocation')
  expect(x.d()).toBe(before)
  x.run(confirmCost(draft))
  const load = (data: AppData) => parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data })).ok
  expect(load(x.d())).toBe(true)
  for (const tamper of [
    { plannedQuantity: '0' },
    { plannedQuantity: '2', quantity: '2' },
    { estimateId: 'orphan' },
    { allocation: 2 },
    { actual: false },
  ]) {
    const copy = structuredClone(x.d())
    Object.assign(copy.workOrders[0].costing!.rows[1], tamper)
    expect(load(copy)).toBe(false)
  }
  expect(load(x.d())).toBe(true)
})

const { feeBreakdown } = await import('../src/lib/service-profit')
const { registerFee, confirmFee } = await import('../src/lib/accounting/engine')
const hashRef = '0x' + 'ab'.repeat(32)
const breakdown = (d: AppData) => feeBreakdown(serviceRows(d, 'mainnet', period, day))

for (const [serviceFee, code, category] of [
  ['administrative', '5100', 'Outras despesas'],
  ['banking', '5130', 'Taxas bancárias'],
  ['processing', '5130', 'Taxas de transação'],
  ['tax', '5150', 'Impostos e tributos'],
  ['network', '5140', 'Taxas de rede (gas)'],
  ['other', '5100', 'Outras despesas'],
] as const) {
  test('explicit service fee maps through cost, AP, event, journal and reports: ' + serviceFee, () => {
    const { d, o, draft, run, doIt, request, store, move, view, invoice, stock } = setup(false, 450)
    move('approved')
    const qty = stock()
    run(confirmCost(draft('replacement', '100', { category: 'part', ...paidTerms })))
    run(confirmCost(draft('travel', '20', { category: 'transport', payment: 'later' })))
    const charge = draft('fee', '50', {
      category: 'fee',
      description: 'taxas',
      serviceFee,
      payment: 'later',
      reference: serviceFee === 'network' ? hashRef : 'DOC-50',
      directTax: serviceFee === 'tax' ? true : undefined,
    })
    const intent = request(confirmCost(charge))
    run(intent.action)
    const before = d()
    const r = o().costing!.rows[2]
    const bill = d().accounts.find((a) => a.id === r.accountId)!
    expect(r.serviceFee).toBe(serviceFee)
    expect(bill).toMatchObject({ amount: 50, status: 'open', serviceFee, category })
    expect(bill.settlements ?? []).toHaveLength(0)
    expect(d().ledger.events.find((e) => e.id === r.eventId)?.payload).toMatchObject({
      category,
      serviceFee,
      serviceCostId: r.id,
      accountId: bill.id,
    })
    expect(d().ledger.journal.find((j) => j.id === r.journalId)?.links.serviceFee).toBe(serviceFee)
    expect(
      o().costing!.rows.map(
        (v) =>
          d()
            .ledger.journal.find((j) => j.id === v.journalId)
            ?.lines.find((l) => l.side === 'debit')?.accountCode,
      ),
    ).toEqual(['5100', '5120', code])
    expect(store().manageOrder(intent)).toBeNull()
    expect(
      doIt(confirmCost({ ...charge, serviceFee: serviceFee === 'other' ? 'banking' : 'other', directTax: undefined })),
    ).toBe('duplicate')
    expect(d()).toBe(before)
    move('in_progress')
    move('completed')
    run({ kind: 'review' })
    invoice()
    const current = view()
    expect(current).toMatchObject({
      intact: true,
      recognized: 450000000n,
      actual: 170000000n,
      profit: 280000000n,
      margin: 6222n,
      paid: 100000000n,
      pending: 70000000n,
      flow: -100000000n,
    })
    expect(stock()).toBe(qty)
    expect(d().entries).toHaveLength(1)
    expect(net(d(), 'payable')).toBe(-70000000n)
    expect(d().ledger.events.filter((e) => e.type === 'payroll.accrued')).toHaveLength(0)
    expect(breakdown(d())).toEqual([{ currency: 'USDC', kind: serviceFee, amount: 50000000n }])
    expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
    const origin = d().ledger.journal.find((j) => j.id === r.journalId)
    expect(store().settleAccount(bill.id)).toBeUndefined()
    expect(d().accounts.find((a) => a.id === bill.id)?.status).toBe('paid')
    expect(store().settleAccount(bill.id)).toBe(false)
    expect(view()).toMatchObject({
      intact: true,
      actual: 170000000n,
      profit: 280000000n,
      paid: 150000000n,
      pending: 20000000n,
    })
    expect(d().accounts.find((a) => a.id === bill.id)?.serviceFee).toBe(serviceFee)
    expect(
      d().ledger.events.find((e) => e.type === 'payable.settled' && e.payload.accountId === bill.id)?.payload
        .serviceFee,
    ).toBe(serviceFee)
    expect(d().ledger.journal.find((j) => j.id === r.journalId)).toEqual(origin)
    expect(breakdown(d())).toEqual([{ currency: 'USDC', kind: serviceFee, amount: 50000000n }])
    expect(d().ledger.events.filter((e) => e.type === 'payable.created')).toHaveLength(3)
    expect(d().ledger.events.filter((e) => e.type === 'payable.settled')).toHaveLength(2)
    expect(d().entries).toHaveLength(2)
    balanced(d())
  })
}

test('fee draft keeps ambiguity, no auto-tax, no posting via direct/edited draft or invalid enum', () => {
  const { d, draft, doIt, run, move } = setup()
  move('approved')
  const opening = structuredClone(d().ledger.journal)
  const r = draft('generic', '50', {
    description: 'taxas imposto gas',
    category: 'fee',
    payment: 'later',
    reference: '',
  })
  run({ kind: 'save', draft: r })
  const before = d()
  expect(doIt({ kind: 'post', id: r.id })).toBe('classification')
  for (const bad of [
    r,
    { ...r, serviceFee: 'tax' },
    { ...r, serviceFee: 'tax', reference: 'DOC' },
    { ...r, serviceFee: 'tax', directTax: true },
    { ...r, serviceFee: 'network', reference: '0x1234' },
    { ...r, serviceFee: 'network', reference: '0x' + '0'.repeat(64) },
    { ...r, serviceFee: 'toString' },
    { ...r, serviceFee: 'administrative', directTax: true },
    { ...r, category: 'other', serviceFee: 'tax' },
  ]) {
    expect(doIt(confirmCost(bad as CostDraft))).toBe('classification')
    expect(d()).toBe(before)
  }
  expect(d().accounts).toHaveLength(0)
  expect(d().ledger.journal).toEqual(opening)
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
  run(confirmCost({ ...r, serviceFee: 'administrative' }))
  expect(d().accounts[0].status).toEqual('open')
  expect(d().entries).toHaveLength(0)
})

test('no fallback to generic operating account for disabled tax or conflicting fee mapping', () => {
  const { draft, request, d, move } = setup()
  move('approved')
  const req = request(confirmCost(draft('tax', '10', { category: 'fee', serviceFee: 'tax', directTax: true })))
  for (const conflict of [false, true]) {
    const bad = structuredClone(d())
    if (conflict) bad.ledger.categoryMap['Impostos e tributos'] = 'expense_operating'
    else bad.ledger.chart.find((c) => c.code === '5150')!.active = false
    expect(applyCost(bad, req, ctx)).toEqual({ ok: false, error: 'ledger' })
    expect(bad.accounts).toHaveLength(0)
    expect(bad.ledger.journal).toEqual(d().ledger.journal)
  }
})

test('fee allocations remain segregated by currency across paid, partial and settlement after backup', () => {
  const { d, move, run, draft, ref, store } = setup()
  move('approved')
  const common = { category: 'fee', serviceFee: 'banking' } as const
  const posted = confirmCost(draft('brl', '150.00', { ...common, ...partialTerms, currency: 'BRL' }))
  run(posted)
  run(posted)
  run(confirmCost(draft('usdc', '0.000002', { ...common, ...paidTerms })))
  for (const [currency, amount] of [
    ['BRL', 15000n],
    ['USDC', 2n],
  ] as const)
    expect(
      d()
        .ledger.journal.filter((j) => j.currency === currency)
        .reduce((n, j) => n + journalNet(d().ledger, j, 'expense_fees')!, 0n),
    ).toBe(amount)
  const after = structuredClone(d())
  after.accounts[0].serviceFee = 'other'
  expect(parseBackup(JSON.stringify(after)).ok).toBe(false)
  const load = parseBackup(JSON.stringify(d()))
  expect(load.ok).toBe(true)
  if (!load.ok) throw Error('invalid restore')
  ref.current = hydrateStore(JSON.stringify(load.data))
  const id = d().accounts.find((a) => a.currency === 'BRL')!.id
  expect(store().settleAccountPartial(id, 90)).toBeUndefined()
  expect(d().accounts.find((a) => a.id === id)?.status).toBe('paid')
  expect(d().entries).toHaveLength(3)
  expect(breakdown(d())).toEqual([
    { kind: 'banking', amount: 15000n, currency: 'BRL' },
    { kind: 'banking', amount: 2n, currency: 'USDC' },
  ])
  expect(d().ledger.events.filter((e) => e.type === 'payable.created')).toHaveLength(2)
  balanced(d())
})

test('same gas transaction cannot be recorded through a second job cost or separate fee registration', () => {
  const { d, move, draft, run, doIt } = setup()
  move('approved')
  const opening = d().ledger.journal.length
  const gas = draft('gas', '0.000007', { category: 'fee', serviceFee: 'network', reference: hashRef, payment: 'later' })
  run(confirmCost(gas))
  expect(doIt(confirmCost({ ...gas, id: 'again-gas', unit: '0.000008', reference: hashRef.toUpperCase() }))).toBe(
    'duplicate',
  )
  expect(
    registerFee(
      d().ledger,
      {
        kind: 'network',
        relatedRef: hashRef,
        source: { module: 'treasury', recordId: 'test' },
        paidFrom: 'usdc_wallet',
        currency: 'USDC',
        environment: 'mainnet',
        status: 'confirmed',
        accountingDate: day,
        amountMinor: '7',
      },
      ctx,
    ).ok,
  ).toBe(false)
  expect(d().ledger.journal).toHaveLength(opening + 1)
})

test('existing service fee allocation preserves evidence, has no second expense and cannot be classified as a new bill', () => {
  const { d, store, run, doIt, draft, move } = setup()
  move('approved')
  const accountId = store().addAccount({
    kind: 'payable',
    description: 'QA',
    contactName: 'QA',
    category: 'Outras despesas',
    amount: 50,
    dueDate: later,
  })
  const original = d()
  const row = draft('allocate', '', { category: 'fee', source: 'bill', accountId })
  run(confirmCost(row))
  run(confirmCost(row))
  expect(
    doIt({ kind: 'classify', id: row.id, serviceFee: 'tax', directTax: true, reason: 'Test', evidence: 'Document' }),
  ).toBe('classification')
  expect(d().accounts).toEqual(original.accounts)
  expect(d().ledger.journal).toEqual(original.ledger.journal)
  expect(d().entries).toEqual(original.entries)
  expect(breakdown(d())?.[0].kind).toBeUndefined()
})

// Before 2.3E.2.15 "fee" and "other" produced identical generic accounting
// evidence. Preserve the old source category separately in this sanitized fixture.
function historicalFee() {
  const s = setup(false, 450)
  s.move('approved')
  s.run(confirmCost(s.draft('replacement', '100', { category: 'part', ...paidTerms })))
  s.run(confirmCost(s.draft('freight', '20', { category: 'transport', payment: 'later' })))
  s.run(confirmCost(s.draft('untyped', '50', { category: 'other', description: 'taxas', payment: 'later' })))
  s.move('in_progress')
  s.move('completed')
  s.run({ kind: 'review' })
  s.invoice()
  const backup = structuredClone(s.d())
  const row = backup.workOrders[0].costing!.rows[2]
  row.category = 'fee'
  const parsed = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: backup }))
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) throw Error('old format')
  s.ref.current = hydrateStore(JSON.stringify(parsed.data))
  const decision = {
    kind: 'classify',
    id: row.id,
    serviceFee: 'processing',
    evidence: 'DOC example',
    reason: 'Review processor statement',
  } as const
  return { ...s, decision, row }
}
test('historical fee remains pending and open until a separate evidenced correction, exactly once', () => {
  const { d, o, decision, row, store, request, doIt, view } = historicalFee()
  const before = structuredClone(d())
  expect(breakdown(d())).toEqual([{ kind: undefined, amount: 50000000n, currency: 'USDC' }])
  const req = request(decision)
  expect(store().manageOrder(req)).toBeNull()
  const after = d()
  expect(after.accounts).toEqual(before.accounts)
  expect(after.entries).toEqual(before.entries)
  expect(after.moves).toEqual(before.moves)
  expect(o().costing!.rows).toEqual(before.workOrders[0].costing!.rows)
  expect(after.ledger.journal.slice(0, -1)).toEqual(before.ledger.journal)
  expect(after.ledger.events.slice(0, -1)).toEqual(before.ledger.events)
  expect(after.ledger.events.at(-1)?.type).toBe('adjustment')
  expect(net(d(), 'expense_fees')).toBe(50000000n)
  expect(net(d(), 'expense_operating')).toBe(100000000n)
  expect(net(d(), 'payable')).toBe(-70000000n)
  expect(net(d(), 'cash')).toBe(-100000000n)
  const h = o().costing!.audit.at(-1)!
  expect(h.correction).toMatchObject({
    originalEvent: row.eventId,
    originalJournal: row.journalId,
    fromCode: '5100',
    toCode: '5130',
    evidence: decision.evidence,
    reason: decision.reason,
  })
  expect(h.actor).toBeTruthy()
  expect(h.at).toBeTruthy()
  expect(view()).toMatchObject({ actual: 170000000n, profit: 280000000n, margin: 6222n, pending: 70000000n })
  expect(breakdown(d())?.[0].kind).toBe('processing')
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
  expect(reverseEntry(d().ledger, h.correction!.journalId!, 'Independent reversal', ctx).ok).toBe(false)
  expect(store().manageOrder(req)).toBeNull()
  expect(doIt({ ...decision, serviceFee: 'other' })).toBe('duplicate')
  expect(d()).toBe(after)
  const changed = structuredClone(after)
  changed.workOrders[0].costing!.audit.at(-1)!.correction!.evidence = 'altered'
  expect(parseBackup(JSON.stringify(changed)).ok).toBe(false)
  expect(store().settleAccount(row.accountId!)).toBeUndefined()
  expect(breakdown(d())?.[0].kind).toBe('processing')
  expect(view()).toMatchObject({ paid: 150000000n, pending: 20000000n, profit: 280000000n })
  balanced(d())
})
test('legacy decision is restricted to authorized humans, organization, period and documented intent', () => {
  const { d, request, decision, doIt } = historicalFee()
  const original = d()
  const req = request(decision)
  for (const role of ['operator', 'auditor'] as const)
    expect(applyCost(original, req, { ...ctx, actor: { ...ctx.actor, role } })).toEqual({ ok: false, error: 'access' })
  expect(applyCost(original, { ...req, orgId: 'another' }, ctx)).toEqual({ ok: false, error: 'access' })
  expect(applyCost(original, req, { ...ctx, actor: { kind: 'agent', id: 'example' } })).toEqual({
    ok: false,
    error: 'access',
  })
  for (const patch of [{ reason: '' }, { evidence: '' }, { serviceFee: 'tax' }, { serviceFee: 'network' }])
    expect(doIt({ ...decision, ...patch } as CostAction)).toBe('classification')
  const closed = structuredClone(d())
  closed.ledger.periods.push({ key: day.slice(0, 7), status: 'closed', environment: 'mainnet' })
  expect(applyCost(closed, req, ctx)).toEqual({ ok: false, error: 'period' })
  expect(d()).toBe(original)
})
test('same-account decision is analytical, no artificial journal or settlement', () => {
  const { d, decision, run, view } = historicalFee()
  const before = d()
  run({ ...decision, serviceFee: 'administrative' })
  expect(d().ledger.journal).toEqual(before.ledger.journal)
  expect(d().ledger.events).toEqual(before.ledger.events)
  expect(d().accounts).toEqual(before.accounts)
  expect(breakdown(d())?.[0].kind).toBe('administrative')
  expect(view().profit).toBe(280000000n)
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
})
test('controlled cost reversal also offsets the classification journal exactly once', () => {
  const { d, row, decision, run } = historicalFee()
  run({ ...decision, serviceFee: 'tax', directTax: true })
  expect(net(d(), 'expense_tax')).toBe(50000000n)
  const undo = { kind: 'reverse', id: row.id, note: 'Documented cancellation' } as const
  run(undo)
  const end = d()
  run(undo)
  expect(d()).toBe(end)
  expect(net(d(), 'expense_tax')).toBe(0n)
  expect(net(d(), 'expense_operating')).toBe(100000000n)
  expect(net(d(), 'payable')).toBe(-20000000n)
  expect(net(d(), 'cash')).toBe(-100000000n)
  expect(breakdown(d())).toEqual([])
  expect(parseBackup(JSON.stringify(d())).ok).toBe(true)
  balanced(d())
})

test('gas expense deduplication works in both directions and also covers confirmation of an estimate', () => {
  const { d, ref, draft, doIt, run, move } = setup()
  move('approved')
  const request = {
    kind: 'network',
    relatedRef: hashRef,
    source: { module: 'treasury', recordId: 'disposable' },
    paidFrom: 'usdc_wallet',
    currency: 'USDC',
    environment: 'mainnet',
    accountingDate: day,
    amountMinor: '7',
  } as const
  const original = d()
  const posted = registerFee(original.ledger, { ...request, status: 'confirmed' }, ctx)
  if (!posted.ok) throw Error('registration')
  ref.current = { ...original, ledger: posted.ledger }
  const action = confirmCost(
    draft('tx', '0.000007', { category: 'fee', payment: 'later', serviceFee: 'network', reference: hashRef }),
  )
  expect(doIt(action)).toEqual('duplicate')
  expect(d().accounts).toHaveLength(0)
  const estimate = registerFee(original.ledger, { ...request, status: 'estimated' }, ctx)
  if (!estimate.ok) throw Error('estimate')
  ref.current = { ...original, ledger: estimate.ledger }
  run(action)
  const check = confirmFee(d().ledger, d().ledger.fees[0].dedupeKey, { accountingDate: day }, ctx)
  expect(check).toMatchObject({ ok: false, errors: ['duplicate_fee'] })
  expect(check.ledger).toBe(d().ledger)
  expect(d().ledger.fees[0].status).toBe('estimated')
  expect(d().accounts).toHaveLength(1)
})
test('fee estimate carries type but not tax confirmation into realization, approval has no accounting effect', () => {
  const x = withPlan({ category: 'fee', serviceFee: 'tax' })
  const actual = x.start()
  expect(actual.serviceFee).toBe('tax')
  expect(actual.directTax).toBeUndefined()
  expect(x.d().accounts).toHaveLength(0)
  expect(x.doIt(confirmCost(actual))).toBe('classification')
  x.run(confirmCost({ ...actual, directTax: true, payment: 'later' }))
  expect(x.d().accounts).toHaveLength(1)
  expect(net(x.d(), 'expense_tax')).toBe(100000000n)
  expect(x.plan().state).toBe('approved')
  const tamper = structuredClone(x.d())
  delete tamper.workOrders[0].costing!.rows[1].serviceFee
  delete tamper.workOrders[0].costing!.rows[1].directTax
  expect(parseBackup(JSON.stringify(tamper)).ok).toBe(false)
})

// Product sales are already posted. Only budgets and analytical links belong to the order.
function productOrder(
  mixed = false,
  currency: 'USDC' | 'BRL' = 'USDC',
  cost = 250,
  qty = 1,
  price = 300,
  discount = 0,
) {
  const x = setup(false, 100, 0, currency)
  const id = x.product('Screen QA', cost)
  const items: WorkOrderLine[] = [
    { productId: id, name: 'Screen QA', price, qty, discount },
    ...(mixed ? x.input.items : []),
  ]
  const save = () => expect(x.store().saveWorkOrder({ ...x.input, items }, x.orderId)).toBeTrue()
  save()
  const bill = { ...x.bill, items }
  const inventory = () => x.d().products.find((p) => p.id === id)!
  const complete = () => {
    x.move('in_progress')
    x.move('completed')
  }
  const sell = () => expect(x.store().recordSale(bill).ok).toBeTrue()
  const report = () => serviceRows(x.d(), 'mainnet', period, day)
  return { ...x, id, items, save, bill, inventory, complete, sell, report }
}
test('inventory-only 300, advance 150, final 150: one sale, one issue, one journal, immutable reading', () => {
  const x = productOrder()
  const { d, o, store, view, report, orderId, inventory } = x
  const original = JSON.stringify(d())
  expect(view().consolidated).toMatchObject({
    estimate: 250000000n,
    expected: 50000000n,
    expectedMargin: 1667n,
    profit: null,
    actual: null,
  })
  expect(JSON.stringify(d())).toBe(original)
  expect(
    store().submitReceipt({
      kind: 'advance',
      id: orderId,
      expected: '300000000',
      approve: true,
      operationId: 'os-deposit',
      receipt: receipt('150000000', 'DEP'),
    }),
  ).toMatchObject({ ok: true })
  expect(o().inventoryEstimate?.lines).toEqual([{ productId: x.id, qty: 1, unit: 250, from: 'USDC' }])
  expect(inventory().stock).toBe(4)
  expect(d().moves.some((m) => m.kind === 'out')).toBeFalse()
  expect(net(d(), 'cogs')).toBe(0n)
  expect(view().cashIn).toBe(150000000n)
  x.complete()
  const bill = { ...x.bill, terms: { expectedAdvance: '150000000' } }
  expect(store().recordSale(bill).ok).toBeTrue()
  const posted = JSON.stringify(d())
  store().recordSale(bill)
  expect(JSON.stringify(d())).toBe(posted)
  expect(view()).toMatchObject({ cashIn: 150000000n, due: 150000000n, orderProfit: 50000000n, paid: 0n, pending: 0n })
  expect(
    store().submitReceipt({
      kind: 'receivable',
      id: d().accounts[0].id,
      expected: '150000000',
      operationId: 'os-final',
      receipt: receipt('150000000', 'FINAL'),
    }),
  ).toMatchObject({ ok: true })
  const after = JSON.stringify(d())
  const moves = d().moves.filter((m) => m.kind === 'out')
  const event = d().ledger.events.filter((e) => e.type === 'sale.recorded')
  const j = d().ledger.journal.find((j) => j.id === event[0].journalEntryId)!
  expect(j.lines.map((l) => [l.accountCode, l.side, l.amountMinor])).toEqual([
    ['1100', 'debit', '300000000'],
    ['4000', 'credit', '300000000'],
    ['5000', 'debit', '250000000'],
    ['1200', 'credit', '250000000'],
  ])
  expect(moves).toHaveLength(1)
  expect(event).toHaveLength(1)
  expect(d().sales).toHaveLength(1)
  expect(moves[0].saleId).toBe(o().saleId!)
  expect(inventory().stock).toBe(3)
  expect(d().accounts).toHaveLength(1)
  expect(d().accounts[0].status).toBe('paid')
  expect(o().costing).toBeUndefined()
  expect(view().sold?.lines).toMatchObject([
    {
      moveId: moves[0].id,
      saleId: o().saleId,
      journalId: j.id,
      eventId: event[0].id,
      qty: 1,
      amount: 250000000n,
      unit: 250,
      productId: x.id,
    },
  ])
  expect(view()).toMatchObject({ cashIn: 300000000n, flow: 300000000n, due: 0n, orderProfit: 50000000n })
  const metrics = { revenue: 300000000n, actual: 250000000n, profit: 50000000n, margin: 1667n }
  expect(view().consolidated).toMatchObject({ ...metrics, complete: true })
  expect(report()).toHaveLength(1)
  expect(summarize(report())).toMatchObject({ ...metrics, due: 0n, missing: 0 })
  expect(JSON.stringify(d())).toBe(after)
  const loaded = parseBackup(after)
  if (!loaded.ok) throw Error(loaded.error)
  x.ref.current = hydrateStore(JSON.stringify(loaded.data))
  expect(view().consolidated).toMatchObject(metrics)
  expect(inventory().stock).toBe(3)
  expect(net(d(), 'cogs')).toBe(250000000n)
  expect(d().ledger.journal.map((j) => j.id)).toEqual(JSON.parse(after).ledger.journal.map((j: { id: string }) => j.id))
})
test('inventory basis freezes at approval and survives reopening, the actual issue is valued at sale', () => {
  const x = productOrder(false, 'USDC', 247, 1, 310, 10)
  const { inventory, view, d, move, o, orderId, store } = x
  inventory().cost = 250
  const before = d()
  move('approved')
  expect(d().ledger).toEqual(before.ledger)
  expect(d().moves).toEqual(before.moves)
  const approved = structuredClone(o().inventoryEstimate)
  inventory().cost = 260
  expect(store().moveWorkOrder(orderId, 'canceled', 'QA canceled')).toBeTrue()
  expect(store().moveWorkOrder(orderId, 'approved', 'QA reopened')).toBeTrue()
  expect(o().inventoryEstimate).toEqual(approved)
  expect(view().consolidated).toMatchObject({ estimate: 250000000n, expected: 50000000n })
  x.complete()
  x.sell()
  inventory().cost = 300
  expect(view().consolidated).toMatchObject({
    revenue: 300000000n,
    estimate: 250000000n,
    actual: 260000000n,
    variance: 10000000n,
    profit: 40000000n,
  })
  expect(parseBackup(JSON.stringify(d())).ok).toBeTrue()
  for (const patch of [
    { orderId: 'wrong' },
    { orgId: 'wrong' },
    { at: 'wrong' },
    { currency: 'BRL' },
    { lines: [] },
    { lines: [{ ...approved!.lines[0], qty: 2 }] },
  ]) {
    const backup = structuredClone(d())
    Object.assign(backup.workOrders[0].inventoryEstimate!, patch)
    expect(parseBackup(JSON.stringify(backup)).ok).toBeFalse()
  }
})
test('mixed work order: inventory plus reviewed labor and transportation, payroll and cash independent', () => {
  const x = productOrder(true)
  const { d, move, run, draft, post, view, report } = x
  expect(view().consolidated.preliminary).toBeTrue()
  run({ kind: 'save', draft: draft('estimate', '55', { actual: false }) })
  move('approved')
  expect(view().consolidated).toMatchObject({ estimate: 305000000n, expected: 95000000n })
  post(draft('work', '40', { source: 'labor', employeeId: d().employees[0].id, quantity: '60', category: 'labor' }))
  post(draft('trip', '10'))
  x.complete()
  x.sell()
  expect(view().consolidated).toMatchObject({ result: 100000000n, profit: null, margin: null, complete: false })
  expect(summarize(report()).profit).toBeNull()
  run({ kind: 'review' })
  expect(view()).toMatchObject({
    product: 300000000n,
    productCost: 250000000n,
    recognized: 100000000n,
    actual: 50000000n,
    orderProfit: 100000000n,
    cashIn: 0n,
    flow: 0n,
    pending: 10000000n,
  })
  const totals = { revenue: 400000000n, estimate: 305000000n, actual: 300000000n, profit: 100000000n, margin: 2500n }
  expect(view().consolidated).toMatchObject({ ...totals, variance: -5000000n })
  expect(summarize(report())).toMatchObject({ ...totals, due: 400000000n })
  expect(net(d(), 'cogs')).toBe(250000000n)
  expect(d().accounts.filter((a) => a.kind === 'payable')).toHaveLength(1)
  expect(d().ledger.events.some((e) => e.type === 'payroll.accrued')).toBeFalse()
})
test('two inventory items and quantities retain line identities and atomic valuation', () => {
  const x = productOrder(false, 'USDC', 0.000001, 3, 1)
  x.items.push({ productId: x.sold, name: 'Product QA', price: 10, qty: 2, discount: 1 })
  x.save()
  x.move('approved')
  expect(x.view().consolidated.estimate).toBe(8000003n)
  x.complete()
  x.sell()
  const v = x.view()
  expect(v.sold?.lines.map((l) => [l.productId, l.qty, l.amount])).toEqual([
    [x.id, 3, 3n],
    [x.sold, 2, 8000000n],
  ])
  expect(new Set(v.sold?.lines.map((l) => l.moveId)).size).toBe(2)
  expect(v.consolidated).toMatchObject({ revenue: 22000000n, profit: 13999997n, actual: 8000003n })
  expect(net(x.d(), 'cogs')).toBe(8000003n)
  expect(x.inventory().stock).toBe(1)
})
test('BRL cents, negative margin and insufficient stock stay in the existing sales engine', () => {
  const x = productOrder(false, 'BRL', 10.07, 3, 10)
  x.move('approved')
  x.complete()
  x.inventory().stock = 2
  const before = JSON.stringify(x.d())
  expect(x.store().recordSale(x.bill).ok).toBeFalse()
  expect(JSON.stringify(x.d())).toBe(before)
  x.inventory().stock = 4
  x.sell()
  expect(x.view().consolidated).toMatchObject({
    revenue: 3000n,
    actual: 3021n,
    estimate: 3021n,
    profit: -21n,
    margin: -70n,
  })
  expect(net(x.d(), 'cogs')).toBe(3021n)
})

test('old sale is still traceable by its unique stock reference, without reconstructing an estimate', () => {
  const x = productOrder()
  x.move('approved')
  x.complete()
  x.sell()
  const old = x.d()
  delete x.o().inventoryEstimate
  x.inventory().cost = 950
  const m = old.moves.find((m) => m.kind === 'out')!
  delete m.saleId
  for (const label of ['Sale ', 'Venda ']) {
    m.note = label + old.sales[0].id
    const json = JSON.stringify(old)
    expect(parseBackup(json).ok).toBeTrue()
    const loaded = hydrateStore(json)
    expect(servicePerformance(loaded, loaded.workOrders[0]).consolidated).toMatchObject({
      estimate: null,
      expected: null,
      actual: 250000000n,
      profit: 50000000n,
    })
    expect(x.report()[0].profit).toBe(50000000n)
    expect(JSON.stringify(old)).toBe(json)
  }
  m.note = 'random-reference'
  expect(x.view().productCost).toBeNull()
  expect(summarize(x.report())).toMatchObject({ actual: null, profit: null, margin: null, missing: 1 })
})
test('do not combine missing currency or missing costs with a valid margin, even after re-pricing', () => {
  for (const basis of ['unknown', 'missing', 'foreign'] as const) {
    const x = productOrder()
    if (basis === 'unknown') x.inventory().costCurrency = null
    if (basis === 'missing') x.inventory().cost = 0
    if (basis === 'foreign') x.inventory().costCurrency = 'BRL'
    expect(x.view().stockEstimate?.total).toBeNull()
    x.move('approved')
    x.complete()
    x.sell()
    x.inventory().cost = 200
    x.inventory().costCurrency = 'USDC'
    expect(x.view().consolidated).toMatchObject({
      estimate: null,
      expected: null,
      actual: null,
      profit: null,
      margin: null,
    })
    expect(x.inventory().stock).toBe(3)
    expect(x.d().accounts).toHaveLength(1)
  }
})
test('documented FX stays with the estimate and the actual line, missing evidence is pending', () => {
  const x = productOrder()
  x.inventory().costCurrency = 'BRL'
  x.d().ledger.fxRates.push({
    id: 'fx-evidence',
    from: 'BRL',
    to: 'USDC',
    at: ctx.now,
    recordedBy: ctx.actor,
    source: 'QA document',
    rate: '0.2',
  })
  x.move('approved')
  x.complete()
  x.sell()
  expect(x.view().consolidated).toMatchObject({ estimate: 50000000n, actual: 50000000n, profit: 250000000n })
  expect(x.view().sold?.lines[0].fxId).toBe('fx-evidence')
  expect(x.o().inventoryEstimate?.lines[0].fxId).toBe('fx-evidence')
  x.d().ledger.fxRates = []
  expect(x.view().consolidated).toMatchObject({ estimate: null, actual: null, profit: null })
})
test('existing documented COGS adjustment or zero review is reused without reposting', async () => {
  const { documentSaleCosts } = await import('../src/lib/accounting/documented-cogs')
  for (const value of ['0', '250']) {
    const x = productOrder()
    x.inventory().costCurrency = null
    x.move('approved')
    x.complete()
    x.sell()
    expect(x.view().sold).toBeUndefined()
    const sale = x.d().sales[0]
    const outcome = documentSaleCosts(
      x.d(),
      {
        saleId: sale.id,
        accountingDate: day,
        reason: 'QA acquisition record',
        evidence: [{ productId: x.id, quantity: 1, unitCost: value, currency: 'USDC', document: 'QA history' }],
      },
      ctx,
    )
    if (!outcome) throw Error('documented recovery')
    x.ref.current = outcome.data
    const after = JSON.stringify(x.d())
    expect(x.view().sold?.total).toBe(BigInt(value) * 1000000n)
    expect(x.view().consolidated.estimate).toBeNull()
    expect(x.view().orderProfit).toBe(300000000n - BigInt(value) * 1000000n)
    const reviewed = x.d().sales[0].cogsZeroReview
    if (value === '0') {
      expect(reviewed?.key).toBe(outcome.entryId)
      expect(x.view().sold?.lines[0].journalId).toBe(reviewed!.originalEntry)
    } else expect(x.view().sold?.lines[0].journalId).toBe(outcome.entryId)
    expect(JSON.stringify(x.d())).toBe(after)
  }
})
test('ambiguous, reversed, unbalanced, cross-tenant or inconsistent sale evidence stays incomplete', () => {
  const x = productOrder()
  x.move('approved')
  x.complete()
  x.sell()
  const base = x.d()
  const proof = x.view().sold!.lines[0]
  for (const mutate of [
    (d: AppData) => {
      d.moves = d.moves.filter((m) => m.kind !== 'out')
    },
    (d: AppData) => {
      d.moves.push({ ...d.moves.find((m) => m.kind === 'out')!, id: 'another-issue' })
    },
    (d: AppData) => {
      d.moves.find((m) => m.kind === 'out')!.qty++
    },
    (d: AppData) => {
      d.moves.find((m) => m.kind === 'out')!.date = later
    },
    (d: AppData) => {
      d.moves.find((m) => m.kind === 'out')!.environment = 'testnet'
    },
    (d: AppData) => {
      d.moves.find((m) => m.kind === 'out')!.saleId = 'another-sale'
    },
    (d: AppData) => {
      d.sales[0].cogs = 0
    },
    (d: AppData) => {
      d.sales[0].items[0].cost = 10
    },
    (d: AppData) => {
      d.sales[0].customerId = 'wrong'
    },
    (d: AppData) => {
      d.sales[0].currency = 'BRL'
    },
    (d: AppData) => {
      d.sales[0].canceledAt = day
    },
    (d: AppData) => {
      d.workOrders[0].inventoryEstimate!.orgId = 'foreign'
    },
    (d: AppData) => {
      d.ledger.events.find((e) => e.id === proof.eventId)!.orgId = 'other'
    },
    (d: AppData) => {
      d.ledger.events.find((e) => e.id === proof.eventId)!.payload.cogsMinor = '1'
    },
    (d: AppData) => {
      d.ledger.journal.find((j) => j.id === proof.journalId)!.links.saleId = 'other'
    },
    (d: AppData) => {
      d.ledger.journal.find((j) => j.id === proof.journalId)!.lines[0].amountMinor = '100'
    },
    (d: AppData) => {
      d.ledger.journal.find((j) => j.id === proof.journalId)!.lines[2].accountCode = '5100'
    },
    (d: AppData) => {
      d.ledger.journal.push({
        ...d.ledger.journal.find((j) => j.id === proof.journalId)!,
        id: 'reversal',
        reversalOf: proof.journalId,
      })
    },
  ]) {
    const copy = structuredClone(base)
    mutate(copy)
    const result = servicePerformance(copy, copy.workOrders[0])
    expect(result.productCost).toBeNull()
    expect(result.orderProfit).toBeNull()
    expect(result.sold).toBeUndefined()
  }
})
test('equal descriptions and amounts do not imply identity. Explicit attribution is audited, scoped and idempotent', () => {
  const x = productOrder()
  const { d, move, run, post, draft, store, view, o, request } = x
  move('approved')
  const a = post(draft('duplicate', '250', { description: 'Screen QA', category: 'part' }))
  x.complete()
  x.sell()
  run({ kind: 'review' })
  expect(view().orderProfit).toBe(-200000000n)
  const link = {
    kind: 'reconcileStock',
    id: a.id,
    choice: 'included',
    moveId: view().sold!.lines[0].moveId,
    note: 'QA evidence one part',
  } as const
  const command = request(link)
  expect(applyCost(d(), command, { ...ctx, actor: { ...ctx.actor, role: 'auditor' } })).toMatchObject({
    error: 'access',
  })
  expect(store().manageOrder({ ...command, orgId: 'foreign' })).toBe('access')
  expect(x.doIt({ ...link, note: '' })).toBe('evidence')
  expect(x.doIt({ ...link, moveId: 'foreign' })).toBe('ledger')
  const snapshot = structuredClone(d())
  expect(store().manageOrder(command)).toBeNull()
  expect(store().manageOrder(command)).toBeNull()
  expect(store().manageOrder({ ...command, action: { ...link, choice: 'separate' } })).toBe('stale')
  expect(o().costing!.audit.filter((h) => h.action === 'reconcileStock')).toHaveLength(1)
  expect(view().consolidated).toMatchObject({ profit: null, actual: 250000000n })
  run({ kind: 'review' })
  expect(view()).toMatchObject({ orderProfit: 50000000n, paid: 0n, pending: 250000000n })
  expect(x.report()[0].actual).toBe(250000000n)
  const forged = structuredClone(d())
  forged.workOrders[0].costing!.audit.find((h) => h.stock)!.stock!.moveId = 'no-such-issue'
  expect(parseBackup(JSON.stringify(forged)).ok).toBeFalse()
  expect(servicePerformance(forged, forged.workOrders[0]).orderProfit).toBeNull()
  expect(parseBackup(JSON.stringify(d())).ok).toBeTrue()
  x.ref.current = hydrateStore(JSON.stringify(d()))
  expect(view().orderProfit).toBe(50000000n)
  run({ ...link, choice: 'separate', note: 'Another independent document' })
  run({ kind: 'review' })
  expect(view().orderProfit).toBe(-200000000n)
  const history = d().ledger.audit
  expect(history.slice(snapshot.ledger.audit.length).map((a) => a.action)).toEqual(Array(4).fill('record.classified'))
  expect({ ...d().ledger, audit: history.slice(0, snapshot.ledger.audit.length) }).toEqual(snapshot.ledger)
  for (const key of ['sales', 'accounts', 'products', 'moves', 'entries'] as const)
    expect(d()[key]).toEqual(snapshot[key])
})
test('payable with an explicit movement reference: no double charge before review, partial cash remains real', () => {
  const x = productOrder()
  x.move('approved')
  x.complete()
  x.sell()
  const issue = x.view().sold!.lines[0].moveId
  const accountId = x.store().addAccount({
    kind: 'payable',
    description: 'Parts',
    contactName: 'QA',
    amount: 250,
    dueDate: later,
    category: 'Outras despesas',
    documentNumber: issue,
  })
  x.store().settleAccountPartial(accountId, 60)
  const before = structuredClone(x.d())
  const row = x.post(x.draft('bill', '', { source: 'bill', accountId, category: 'part' }))
  expect(row.reference).toBe(issue)
  expect(x.view().overlap.pending.has(row.id)).toBeTrue()
  expect(x.view().consolidated.actual).toBeNull()
  const link = {
    kind: 'reconcileStock',
    id: row.id,
    moveId: issue,
    choice: 'included',
    note: 'QA matched bill',
  } as const
  x.run(link)
  x.run({ kind: 'review' })
  expect(x.view()).toMatchObject({ orderProfit: 50000000n, paid: 60000000n, pending: 190000000n, flow: -60000000n })
  const history = x.d().ledger.audit
  expect(history.slice(before.ledger.audit.length).map((a) => a.action)).toEqual(Array(4).fill('record.classified'))
  expect({ ...x.d().ledger, audit: history.slice(0, before.ledger.audit.length) }).toEqual(before.ledger)
  expect(x.d().accounts).toEqual(before.accounts)
  const extra = x.post(x.draft('other', '250', { category: 'material' }))
  expect(x.doIt({ ...link, id: extra.id })).toBe('duplicate')
  const wrong = x.post(x.draft('difference', '20', { category: 'part' }))
  expect(x.doIt({ ...link, id: wrong.id })).toBe('allocation')
})
test('separate currencies never consolidate into a margin or a payment', () => {
  const x = productOrder()
  x.move('approved')
  x.post(x.draft('other-unit', '10', { currency: 'BRL' }))
  x.complete()
  x.sell()
  x.run({ kind: 'review' })
  expect(x.view().currencies).toMatchObject([
    { currency: 'USDC', actual: 250000000n },
    { currency: 'BRL', actual: 1000n },
  ])
  expect(x.view().consolidated).toMatchObject({ profit: null, actual: null, margin: null })
  expect(summarize(x.report()).actual).toBeNull()
})

const { allocationCosts, commercialTotals, pendingWarranty, validPurposes } =
  await import('../src/lib/order-builder')

function repair(mode: 'included' | 'billed' | 'free' = 'billed', extra = true, currency: 'BRL' | 'USDC' = 'USDC') {
  const x = setup(false, mode === 'included' ? 350 : 80, 0, currency)
  const screen = x.product('Panel QA', 250),
    guard = x.product('Accessory QA', 3)
  const serviceId = x.input.items[0].serviceId!
  const material: WorkOrderLine = {
    productId: screen,
    qty: 1,
    price: mode === 'billed' ? 300 : 0,
    name: 'Panel QA',
    use: { id: 'a-material', mode, unit: 'un', forService: serviceId },
  }
  const accessory: WorkOrderLine = {
    productId: guard,
    qty: 1,
    price: 5,
    name: 'Accessory QA',
    use: { id: 'b-addon', mode: 'extra', unit: 'un' },
  }
  const items = [...x.input.items, material, ...(extra ? [accessory] : [])]
  const edit = (lines: WorkOrderLine[], fields = {}) =>
    x.store().saveWorkOrder({ ...x.input, items: lines, ...fields }, x.orderId)
  expect(edit(items)).toBeTrue()
  const checkout = (patch = {}) => x.store().recordSale({ ...x.bill, items: x.o().items, ...patch })
  const quantity = (id = screen) => x.d().products.find((p) => p.id === id)!.stock
  const start = () => {
    x.move('approved')
    x.move('in_progress')
  }
  return { ...x, screen, guard, material, accessory, items, edit, checkout, quantity, start, serviceId }
}
for (const [mode, retail, total, cost, services, goods] of [
  ['billed', true, 385, 253, 80, 305],
  ['included', true, 355, 253, 350, 5],
  ['billed', false, 380, 250, 80, 300],
  ['included', false, 350, 250, 350, 0],
  ['free', true, 85, 253, 80, 5],
] as const)
  test('builder: ' + mode + ' / ' + total + ' single ledger and physical source', () => {
    const x = repair(mode, retail)
    const minor = (n: number) => BigInt(n) * 1000000n
    const unchanged = structuredClone(x.d().moves)
    expect(x.o().total).toBe(total)
    expect(commercialTotals(x.o().items, 'USDC')).toMatchObject({
      services: minor(services),
      materials: mode === 'billed' ? 300000000n : 0n,
      extras: retail ? 5000000n : 0n,
    })
    expect(x.view().consolidated).toMatchObject({
      estimate: minor(cost),
      expected: minor(total - cost),
      actual: null,
    })
    x.start()
    x.move('completed')
    expect(x.d().moves).toEqual(unchanged)
    expect(x.d().accounts).toHaveLength(0)
    expect(x.checkout().ok).toBeTrue()
    const snap = JSON.stringify(x.d())
    expect(x.checkout().ok).toBeFalse()
    expect(JSON.stringify(x.d())).toBe(snap)
    const d = x.d()
    expect(d.sales).toHaveLength(1)
    expect(d.sales[0]).toMatchObject({ total, cogs: cost, workOrderId: x.orderId })
    expect(d.sales[0].items[1].use).toEqual(x.material.use)
    expect(d.moves.filter((m) => m.kind === 'out')).toHaveLength(retail ? 2 : 1)
    expect(x.quantity()).toBe(3)
    expect(x.quantity(x.guard)).toBe(retail ? 3 : 4)
    expect(d.accounts.map((a) => [a.kind, a.amount])).toEqual([['receivable', total]])
    expect(d.ledger.events.filter((e) => e.type === 'sale.recorded')).toHaveLength(1)
    const j = d.ledger.journal.find((j) => j.links.saleId === d.sales[0].id)!
    for (const [code, value] of [
      ['1100', total],
      ['4100', -services],
      ['4000', -goods],
      ['5000', cost],
      ['1200', -cost],
    ] as const) {
      expect(
        j.lines
          .filter((l) => l.accountCode === code)
          .reduce((n, l) => n + BigInt(l.amountMinor) * (l.side === 'debit' ? 1n : -1n), 0n),
      ).toBe(minor(value))
    }
    expect(x.view().consolidated).toMatchObject({ actual: minor(cost), result: minor(total - cost), profit: null })
    expect(x.view().sold?.lines.map((l) => l.journalId)).toEqual(x.view().sold!.lines.map(() => j.id))
    expect(parseBackup(snap).ok).toBeTrue()
    x.run({ kind: 'review' })
    expect(x.view().consolidated).toMatchObject({
      profit: minor(total - cost),
      margin: marginBps(minor(total - cost), minor(total)),
      complete: true,
    })
    expect(net(x.d(), 'cogs')).toBe(minor(cost))
    expect(x.d().ledger.journal).toEqual(d.ledger.journal)
    expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
  })
test('shared SKU allocated by job and retail, one combined issue, one full reversal', () => {
  const x = repair('included', false)
  expect(
    x.store().saveService({ name: 'Second QA', active: true, category: 'Service', price: 20, pricing: 'fixed' }),
  ).toBeTrue()
  const serviceId = x.d().services.find((s) => s.id !== x.serviceId)!.id
  const lines: WorkOrderLine[] = [
    ...x.items,
    { serviceId, qty: 1, price: 20, name: 'Second QA' },
    {
      ...x.material,
      qty: 2,
      use: { id: 'second-job', unit: 'un', forService: serviceId, mode: 'billed' },
      price: 301,
    },
    { ...x.accessory, productId: x.screen },
  ]
  expect(x.edit(lines)).toBeTrue()
  x.start()
  x.run({ kind: 'progress', serviceId, completed: 1 })
  expect(x.doIt({ kind: 'progress', serviceId, completed: 1 })).toBe('state')
  x.move('completed')
  expect(x.o().inventoryEstimate!.lines).toHaveLength(1)
  expect(x.checkout().ok).toBeTrue()
  expect(x.quantity()).toBe(0)
  expect(
    x
      .d()
      .moves.filter((m) => m.kind === 'out')
      .map((m) => m.qty),
  ).toEqual([4])
  expect(x.d().sales[0]).toMatchObject({ total: 977, cogs: 1000 })
  expect(x.view().consolidated.result).toBe(-23000000n)
  expect([...allocationCosts(x.o().items, x.view().sold!.lines).values()]).toEqual([
    250000000n,
    500000000n,
    250000000n,
  ])
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
  const id = x.o().saleId!
  x.store().cancelSale(id)
  x.store().cancelSale(id)
  expect(x.quantity()).toBe(4)
  expect(net(x.d(), 'cogs')).toBe(0n)
  expect(x.view().consolidated.profit).toBeNull()
  expect(x.checkout().ok).toBeFalse()
})
test('allocation totals validate against stock at commit. No partial financial effects', () => {
  const x = repair('included', false)
  expect(x.edit([...x.items, { ...x.accessory, productId: x.screen, qty: 4 }])).toBeTrue()
  x.start()
  x.move('completed')
  const snap = JSON.stringify(x.d())
  expect(x.checkout().ok).toBeFalse()
  expect(JSON.stringify(x.d())).toBe(snap)
})
test('customer provided material meets required role without a stock item or COGS', () => {
  const x = repair()
  const role = { id: 'slot', label: 'Compatible part', qty: 2, required: true, compatibility: 'Fit check' }
  const task = { provided: [{ id: 'supplied', roleId: role.id, qty: 1, name: 'Supplied QA' }], roles: [role] }
  const lines = [{ ...x.items[0], task }]
  expect(x.edit(lines)).toBeTrue()
  expect(x.store().moveWorkOrder(x.orderId, 'approved')).toBeFalse()
  expect(x.edit([{ ...lines[0], task: { ...task, provided: [{ ...task.provided[0], qty: 2 }] } }])).toBeTrue()
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  expect(x.d().moves.filter((m) => m.kind === 'out')).toBeEmpty()
  expect(x.d().sales[0]).toMatchObject({ total: 80, cogs: 0 })
  expect(net(x.d(), 'cogs')).toBe(0n)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
test('warranty: explicit partial consumption, reversal, retry and no sale or payable', () => {
  const x = repair('free', false)
  const lines = [
    { ...x.items[0], discount: 80 },
    { ...x.material, qty: 2 },
  ]
  expect(x.edit(lines)).toBeFalse()
  expect(x.edit(lines, { noCharge: 'Documented warranty' })).toBeTrue()
  x.start()
  const consume = { kind: 'consume' as const, id: 'part-qa-first', line: 'a-material', quantity: 1 }
  x.run(consume)
  x.run(consume)
  expect(x.quantity()).toBe(3)
  expect(pendingWarranty(x.o(), x.o().items[1])).toBe(1)
  expect(x.store().moveWorkOrder(x.orderId, 'completed')).toBeFalse()
  expect(x.store().moveWorkOrder(x.orderId, 'canceled', 'reason')).toBeFalse()
  expect(x.doIt({ ...consume, id: 'second-invalid', quantity: 2 })).not.toBeNull()
  x.run({ kind: 'reverse', id: consume.id, note: 'Returned intact' })
  expect(x.quantity()).toBe(4)
  x.run({ ...consume, quantity: 2, id: 'second-valid' })
  x.move('completed')
  expect(x.checkout().ok).toBeFalse()
  expect(x.quantity()).toBe(2)
  expect(x.d().sales).toBeEmpty()
  expect(x.d().accounts).toBeEmpty()
  expect(x.d().entries).toBeEmpty()
  expect(x.view().consolidated.result).toBe(-500000000n)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
test('draft labor and travel, exact internal hourly cost distinct from service revenue', () => {
  const x = repair('included')
  const worker = x.d().employees[0]
  const labor = x.draft('labor', '45.000001', {
    actual: false,
    source: 'labor',
    category: 'labor',
    employeeId: worker.id,
    quantity: '30',
  })
  expect(x.edit(x.items, { estimates: [labor, x.draft('travel', '10', { actual: false })] })).toBeTrue()
  expect(x.d().accounts).toBeEmpty()
  expect(x.view().consolidated.estimate).toBe(285500001n)
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  x.post({ ...labor, id: 'completed-hours', actual: true })
  expect(x.d().accounts.map((a) => a.kind)).toEqual(['receivable'])
  expect(x.view().consolidated.actual).toBe(275500001n)
  expect(x.view().consolidated.profit).toBeNull()
})
test('approved amendment, customer deposit and protected original. Supplement independent of final receipt', () => {
  const x = repair('included', false)
  expect(
    x
      .store()
      .submitReceipt({
        kind: 'advance',
        id: x.orderId,
        expected: '350000000',
        approve: true,
        operationId: 'deposit-qa',
        receipt: receipt('150000000', 'DEP-17'),
      }).ok,
  ).toBeTrue()
  const approval = structuredClone(x.o().inventoryEstimate!)
  expect(x.edit([...x.items, x.accessory])).toBeFalse()
  expect(x.edit([{ ...x.items[0], price: 149 }], { amendment: 'lower' })).toBeFalse()
  expect(x.edit([...x.items, x.accessory], { amendment: 'Add guard' })).toBeTrue()
  expect(x.o().amendments![0]).toMatchObject({ prior: { total: 350 }, estimate: approval })
  expect(x.o().total).toBe(355)
  x.move('in_progress')
  x.move('completed')
  expect(x.checkout({ terms: { expectedAdvance: '150000000' } }).ok).toBeTrue()
  expect(x.view().due).toBe(205000000n)
  const settle = {
    kind: 'receivable' as const,
    id: x.d().accounts[0].id,
    expected: '205000000',
    operationId: 'final-17',
    receipt: receipt('205000000', 'REC-17'),
  }
  expect(x.store().submitReceipt(settle).ok).toBeTrue()
  const before = structuredClone(x.o())
  x.store().cancelSale(x.o().saleId!)
  expect(x.edit(x.items, { amendment: 'late edit' })).toBeFalse()
  expect(
    x
      .store()
      .recordSale({
        customerId: x.customerId,
        items: [{ qty: 1, productId: x.guard, price: 20 }],
        method: 'pix',
        intentId: 'separate-addon',
      }).ok,
  ).toBeTrue()
  expect(x.o()).toEqual(before)
  expect(x.quantity(x.guard)).toBe(2)
  expect(x.view().due).toBe(0n)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})

test('builder role templates are opt-in inventory suggestions and required only on approval', () => {
  const x = setup()
  const role = { id: 'panel', label: 'Compatible display', compatibility: 'A or B', qty: 2, required: true }
  expect(x.store().saveService({ name: 'Panel work', price: 30, active: true, materials: [role] })).toBeTrue()
  const serviceId = x.d().services.find((s) => s.name === 'Panel work')!.id
  const line = { serviceId, name: 'Panel work', price: 30, qty: 1 }
  const task = { roles: [role], provided: [] }
  expect(x.store().saveWorkOrder({ ...x.input, items: [line] }, x.orderId)).toBeFalse()
  expect(x.store().saveWorkOrder({ ...x.input, items: [{ ...line, task }] }, x.orderId)).toBeTrue()
  expect(
    x
      .store()
      .submitReceipt({
        kind: 'advance',
        id: x.orderId,
        expected: '30000000',
        approve: true,
        operationId: 'no-role-dep',
        receipt: receipt('1000000', 'DEP'),
      }).ok,
  ).toBeFalse()
  expect(x.d().entries).toBeEmpty()
  const use = { id: 'screen-id', mode: 'included' as const, unit: 'un', forService: serviceId, roleId: 'panel' }
  const picked = { productId: x.part, price: 0, name: 'Component QA', qty: 2, use }
  const replace = (productId: string) =>
    x.store().saveWorkOrder(
      {
        ...x.input,
        items: [
          { ...line, task },
          { ...picked, productId },
        ],
      },
      x.orderId,
    )
  expect(replace(x.part)).toBeTrue()
  expect(replace(x.sold)).toBeTrue()
  x.move('approved')
  expect(x.o().inventoryEstimate?.lines[0].productId).toBe(x.sold)
  expect(x.store().moveWorkOrder(x.orderId, 'canceled', 'before issue')).toBeTrue()
  expect(x.d().moves.filter((m) => m.kind === 'out')).toBeEmpty()
  expect(x.d().accounts).toBeEmpty()
  expect(x.d().sales).toBeEmpty()
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
test('builder fails closed on orphan use, duplicate identities, duplicate purpose and hidden bundle charges', () => {
  const x = repair('included')
  const u = { ...x.material.use!, forService: x.serviceId, mode: 'included' as const }
  for (const change of [
    { price: 300 },
    { discount: 1 },
    { use: { ...u, id: x.accessory.use!.id } },
    { use: { ...u, unit: 'kg' } },
    { use: { ...u, forService: 'absent' } },
    { use: { ...u, roleId: 'other' } },
    { qty: 0 },
  ]) {
    expect(x.edit([x.items[0], { ...x.material, ...change }, x.accessory])).toBeFalse()
  }
  expect(validPurposes([...x.items, { ...x.material, use: { ...u, id: 'different' } }], true)).toBeFalse()
  expect(
    x.edit(x.items, { estimates: [x.draft('orphan', '30', { actual: false, jobServiceId: 'unknown' })] }),
  ).toBeFalse()
  expect(x.edit(x.items, { estimates: [x.draft('external', '30', { actual: true, payment: 'paid' })] })).toBeFalse()
  expect(x.o().costing).toBeUndefined()
  expect(x.d().entries).toHaveLength(0)
  expect(x.d().sales).toHaveLength(0)
})
test('builder cross-currency pending, no replacement by retail, no stock issue while pricing', () => {
  const x = repair('included')
  x.d().products.find((p) => p.id === x.screen)!.costCurrency = 'BRL'
  x.start()
  expect(x.view().consolidated.expected).toBeNull()
  expect(x.o().inventoryEstimate?.lines[0].unit).toBeNull()
  x.move('completed')
  expect(x.quantity()).toBe(4)
  expect(x.checkout().ok).toBeTrue()
  expect(x.quantity()).toBe(3)
  expect(x.view().consolidated.actual).toBeNull()
  expect(x.view().consolidated.profit).toBeNull()
  expect(x.doIt({ kind: 'review' })).toBe('pending')
  expect(net(x.d(), 'cogs')).toBe(0n)
})
test('builder BRL quote, add-on courtesy and price revision keep approved estimate separate from actual', () => {
  const x = repair('billed', true, 'BRL')
  expect(x.edit([x.items[0], { ...x.material, price: 300.001 }, x.accessory])).toBeFalse()
  expect(x.edit([x.items[0], { ...x.material, price: 300.01 }, { ...x.accessory, discount: 5 }])).toBeTrue()
  x.start()
  const q = structuredClone(x.o().inventoryEstimate)
  const p = x.d().products.find((p) => p.id === x.screen)!
  p.price = 900
  p.cost = 251
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  expect(x.o().total).toBe(380.01)
  expect(x.o().inventoryEstimate).toEqual(q)
  expect(x.view().consolidated).toMatchObject({
    actual: 25400n,
    estimate: 25300n,
    expected: 12701n,
    result: 12601n,
    variance: 100n,
  })
  expect(x.view().purposes).toMatchObject({ services: 8000n, materials: 30001n, extras: 0n, discount: 500n })
  expect(x.quantity(x.guard)).toBe(3)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
test('mixed order: exact six decimals, post-checkout labor, one service charge and separate cost tracking', () => {
  const x = repair('included')
  expect(x.edit([{ ...x.items[0], price: 350.000001 }, x.material, x.accessory])).toBeTrue()
  x.start()
  x.move('completed')
  expect(x.checkout({ method: 'pix' }).ok).toBeTrue()
  const { accounts, ledger, sales, moves } = structuredClone(x.d())
  const worker = x.d().employees[0]
  const row = x.post(
    x.draft('internal', '11.000001', {
      jobServiceId: x.serviceId,
      employeeId: worker.id,
      source: 'labor',
      category: 'labor',
      quantity: '60',
    }),
  )
  expect(row.jobServiceId).toBe(x.serviceId)
  expect(
    x.doIt({
      kind: 'save',
      draft: x.draft('duplicate', '0', { source: 'stock', productId: x.screen, category: 'part' }),
    }),
  ).toBe('sold')
  x.run({ kind: 'review' })
  expect(x.view().consolidated.profit).toBe(91000000n)
  expect(x.d().ledger.journal).toEqual(ledger.journal)
  expect(x.d().accounts).toEqual(accounts)
  expect(x.d().sales).toEqual(sales)
  expect(x.d().moves).toEqual(moves)
  expect(summarize(serviceRows(x.d(), 'mainnet', period, day))).toMatchObject({
    revenue: 355000001n,
    actual: 264000001n,
    profit: 91000000n,
  })
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
test('legacy item relationships stay unspecified after editing the description and reloading', () => {
  const x = setup(true)
  const original = structuredClone(x.o().items)
  expect(x.store().saveWorkOrder({ ...x.input, description: 'Corrected notes' }, x.orderId)).toBeTrue()
  x.move('approved')
  const reloaded = hydrateStore(JSON.stringify(x.d())).workOrders[0]
  expect(reloaded.items).toEqual(original)
  expect(reloaded.items[1].use).toBeUndefined()
  expect(commercialTotals(reloaded.items, 'USDC')).toMatchObject({ legacy: 38000000n, extras: 0n, materials: 0n })
  expect(x.view().purposes).toBeNull()
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})

const { consumptionOptions, clarifyMaterial } = await import('../src/lib/service-costs')

for (const retail of [false, true])
  test('commercial review: screen and case / retail=' + retail, () => {
    const x = repair('included')
    const items = [
      { ...x.items[0], price: 300 },
      x.material,
      retail
        ? x.accessory
        : {
            ...x.accessory,
            price: 0,
            use: { id: 'second-included', mode: 'included' as const, unit: 'un', forService: x.serviceId },
          },
    ]
    const revenue = retail ? 305000000n : 300000000n
    const result = retail ? 52000000n : 47000000n
    const margin = retail ? 1705n : 1567n
    expect(x.edit(items)).toBeTrue()
    expect(x.view().commercial).toMatchObject({
      services: 300000000n,
      materials: 0n,
      extras: retail ? 5000000n : 0n,
    })
    expect(x.view().consolidated).toMatchObject({
      estimate: 253000000n,
      expected: result,
      expectedMargin: margin,
      actual: null,
    })
    const initial = structuredClone(x.d().moves)
    x.start()
    x.move('completed')
    expect(x.d().moves).toEqual(initial)
    expect(x.checkout().ok).toBeTrue()
    expect(x.checkout().ok).toBeFalse()
    expect(x.view().consolidated).toMatchObject({ result, profit: null, complete: false })
    expect(x.view().resultMargin).toBe(margin)
    x.run({ kind: 'review' })
    const original = structuredClone(x.d())
    x.ref.current = hydrateStore(JSON.stringify(original))
    expect(parseBackup(JSON.stringify(original)).ok).toBeTrue()
    for (let i = 0; i < 3; i++) {
      expect(x.view().consolidated).toMatchObject({
        revenue,
        profit: result,
        margin,
        actual: 253000000n,
        variance: 0n,
      })
      expect(summarize(serviceRows(x.d(), 'mainnet', period, day))).toMatchObject({ profit: result, margin })
    }
    expect(x.d().accounts).toHaveLength(1)
    expect(x.d().accounts[0].amount).toBe(Number(revenue / 1000000n))
    expect(x.d().moves.filter((m) => m.kind === 'out')).toHaveLength(2)
    expect(x.d().moves).toEqual(original.moves)
    expect(x.d().ledger.journal).toEqual(original.ledger.journal)
    expect(x.d().sales).toEqual(original.sales)
    expect(x.o().items).toEqual(original.workOrders[0].items)
    expect([x.quantity(), x.quantity(x.guard)]).toEqual([3, 3])
  })

test('documented gift uses retail identity, does not change service revenue, includes issued COGS', () => {
  const x = repair('included')
  const gift = { ...x.accessory, price: 0 }
  expect(x.edit([x.items[0], x.material, gift])).toBeFalse()
  const use = { id: 'gift-line', mode: 'extra' as const, unit: 'un', gift: true as const }
  expect(x.edit([x.items[0], x.material, { ...x.accessory, use }])).toBeFalse()
  expect(x.edit([x.items[0], x.material, { ...gift, use }])).toBeTrue()
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  expect(x.view().consolidated).toMatchObject({ result: 97000000n, revenue: 350000000n })
  expect(x.d().sales[0].items[2].use).toEqual(use)
  expect(x.d().moves.filter((m) => m.kind === 'out')).toHaveLength(2)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})

test('workshop: quoted tire realized once, brake pads, payable settlement changes cash only', () => {
  const x = repair('billed', false)
  const pads = x.product('Brake QA', 20)
  expect(
    x.edit([
      { ...x.items[0], price: 300 },
      { ...x.material, name: 'Brake QA', productId: pads, qty: 2, price: 30 },
    ]),
  ).toBeTrue()
  const plan = x.draft('tyre-plan', '100', { actual: false, category: 'part', description: 'Tire QA' })
  x.run({ kind: 'save', draft: plan })
  expect(x.view().consolidated).toMatchObject({ expected: 220000000n, estimate: 140000000n, actual: null })
  x.start()
  const quote = structuredClone(x.o().costing!.rows[0])
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  const next = startRealization(x.o(), plan.id, day)!
  const charge = { ...next, inventoryIntent: 'external' as const, payment: 'later' as const, due: later }
  expect(x.doIt({ kind: 'save', draft: next, confirm: true })).toBe('origin')
  const req = x.request({ kind: 'save', draft: charge, confirm: true })
  expect(x.store().manageOrder(req)).toBeNull()
  expect(x.store().manageOrder(req)).toBeNull()
  const row = x.o().costing!.rows[1]
  expect(row.estimateId).toBe(plan.id)
  expect(x.o().costing!.rows[0]).toEqual(quote)
  x.run({ kind: 'review' })
  const verify = () => {
    const p = x.view()
    expect(p.costsByOrigin).toEqual([{ key: 'parts', estimate: 100000000n, actual: 100000000n }])
    expect(p.commercial).toMatchObject({ services: 300000000n, materials: 60000000n, extras: 0n })
    expect(p.consolidated).toMatchObject({
      revenue: 360000000n,
      profit: 220000000n,
      actual: 140000000n,
      margin: 6111n,
      variance: 0n,
    })
    expect(p.revenueVariance).toBe(0n)
    expect(p.productCost).toBe(40000000n)
    expect(summarize(serviceRows(x.d(), 'mainnet', period, day))).toMatchObject({
      profit: 220000000n,
      margin: 6111n,
      actual: 140000000n,
    })
    expect(x.quantity(pads)).toBe(2)
    expect(x.d().moves.filter((m) => m.kind === 'out')).toHaveLength(1)
    expect(x.d().accounts.filter((a) => a.kind === 'payable')).toHaveLength(1)
    expect(x.d().ledger.events.filter((e) => e.type === 'payable.created')).toHaveLength(1)
    for (const j of x.d().ledger.journal)
      expect(
        j.lines.reduce((n, l) => n + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n),
      ).toEqual(0n)
  }
  verify()
  expect(x.view().pending).toBe(100000000n)
  x.store().settleAccount(row.accountId!)
  expect(x.view().paid).toBe(100000000n)
  verify()
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})

test('new inventory clarification: pending draft, reference only, retry, role, tenant and restore', () => {
  const x = repair('included')
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  const source = consumptionOptions(x.d(), x.o()).find((v) => v.source.productId === x.screen)!.source
  const draft = x.draft('potential', '250', { inventoryIntent: 'pending', category: 'part' })
  expect(clarifyMaterial(x.o(), draft)).toBeTrue()
  expect(clarifyMaterial(x.o(), { ...draft, category: 'transport' })).toBeFalse()
  expect(x.doIt({ kind: 'save', draft, confirm: true })).toBe('origin')
  x.run({ kind: 'save', draft })
  expect(x.doIt({ kind: 'post', id: draft.id })).toBe('origin')
  const snapshot = structuredClone(x.d())
  const action = { kind: 'referenceStock' as const, id: draft.id, moveId: source.moveId }
  const cmd = x.request(action)
  expect(x.store().manageOrder({ ...cmd, orgId: 'foreign' })).toBe('access')
  expect(applyCost(x.d(), cmd, { ...ctx, actor: { ...ctx.actor, role: 'operator' } })).toMatchObject({
    error: 'access',
  })
  expect(x.doIt({ ...action, moveId: 'invented' })).toBe('ledger')
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.doIt({ ...action, id: 'different' })).toBe('duplicate')
  expect(x.o().costing!.audit.filter((h) => h.consumption)).toHaveLength(1)
  expect(x.o().costing!.rows[0].state).toBe('discarded')
  expect(x.doIt({ kind: 'post', id: draft.id })).toBe('duplicate')
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
  const bad = structuredClone(x.d())
  bad.workOrders[0].costing!.audit.find((h) => h.consumption)!.consumption!.journalId = 'fabricated'
  expect(parseBackup(JSON.stringify(bad)).ok).toBeFalse()
  x.ref.current = hydrateStore(JSON.stringify(x.d()))
  for (const reference of [source.journalId, source.eventId, source.moveId, source.saleId!]) {
    const shadow = { ...draft, id: 'separate-intent', reference, inventoryIntent: 'external' as const }
    expect(x.doIt({ kind: 'save', draft: shadow, confirm: true })).toBe('duplicate')
  }
  expect(x.view().consolidated.actual).toBe(253000000n)
  for (const k of ['sales', 'products', 'accounts', 'entries', 'moves'] as const)
    expect(x.d()[k]).toEqual(snapshot[k])
  expect(x.d().ledger.events).toEqual(snapshot.ledger.events)
  expect(x.d().ledger.journal).toEqual(snapshot.ledger.journal)
})

test('independent receipt allowed even when price and name coincide, source key blocked', () => {
  const x = repair('included')
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  const item = x.draft('external', '250', {
    category: 'part',
    description: x.material.name,
    inventoryIntent: 'external',
  })
  const cmd = x.request({ kind: 'save', draft: item, confirm: true })
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.view().consolidated.actual).toBe(503000000n)
  const [a] = x.d().accounts.filter((v) => v.kind === 'payable')
  expect(x.doIt({ kind: 'save', confirm: true, draft: { ...item, id: 'different', reference: a.id } })).toBe(
    'duplicate',
  )
  expect(x.d().accounts.filter((v) => v.kind === 'payable')).toHaveLength(1)
})

test('a reference from an estimate keeps the approved budget without locking out a subsequent distinct invoice', () => {
  const x = repair('included')
  const plan = x.draft('estimate', '10', { category: 'part', actual: false })
  x.run({ kind: 'save', draft: plan })
  x.start()
  x.move('completed')
  expect(x.checkout().ok).toBeTrue()
  const approved = structuredClone(x.o().costing!.rows[0])
  const initial = startRealization(x.o(), plan.id, day)!
  const moveId = x.view().sold!.lines[0].moveId
  const cmd = x.request({ kind: 'referenceStock', id: initial.id, estimateId: plan.id, moveId })
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.view().consolidated.actual).toBe(253000000n)
  expect(x.o().costing!.rows).toEqual([approved])
  const other = startRealization(x.o(), plan.id, day)!
  expect(other.id).not.toEqual(initial.id)
  x.run({
    kind: 'save',
    draft: { ...other, inventoryIntent: 'external', reference: 'SECOND' },
    confirm: true,
  })
  expect(x.o().costing!.rows[0]).toEqual(approved)
  expect(x.view().consolidated.actual).toBe(263000000n)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})

test('manual consumption can be linked without repeating its expense, survives a controlled stock reversal', () => {
  const x = setup()
  x.move('approved')
  const r = x.post(x.draft('internal', '', { source: 'stock', category: 'material', productId: x.part }))
  const before = structuredClone(x.d())
  const cmd = x.request({ kind: 'referenceStock', id: 'reference-manual', moveId: r.moveId! })
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.store().manageOrder(cmd)).toBeNull()
  expect(x.view().costsByOrigin).toEqual([{ key: 'stock', estimate: null, actual: 60000000n }])
  expect(x.d().moves).toEqual(before.moves)
  expect(x.d().ledger.journal).toEqual(before.ledger.journal)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
  x.run({ kind: 'reverse', id: r.id, note: 'QA return' })
  expect(consumptionOptions(x.d(), x.o())).toHaveLength(0)
  expect(x.stock()).toBe(4)
  expect(parseBackup(JSON.stringify(x.d())).ok).toBeTrue()
})
