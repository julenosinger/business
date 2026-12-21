import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData, ReceiptInput } from '../src/lib/types'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { parseBackup } = await import('../src/lib/backup')
const { billing, division, balances } = await import('../src/lib/service-billing')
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
function prepare(price = 250) {
  const h = harness()
  const { store, d } = h
  const r = store().addContact({ kind: 'customer', name: 'Client QA', doc: '', wallet: '', phone: '', email: '' })
  if (!r.ok) throw Error()
  expect(store().saveService({ name: 'Repair QA', active: true, pricing: 'quote' })).toBe(true)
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

const { closePeriod } = await import('../src/lib/accounting/engine')
const { exactAmount } = await import('../src/lib/sale-pricing')
const { accountOutstandingMinor } = await import('../src/lib/account-balances')
const { receiptIssue } = await import('../src/lib/admin-receipts')
const { finalizedPrices } = await import('../src/lib/work-orders')

function invoice(parts = 1) {
  const h = prepare()
  const { store, id, d, bill, complete } = h
  const deposit = {
    kind: 'advance' as const,
    operationId: 'deposit',
    id,
    expected: '250000000',
    approve: true,
    receipt: receipt('125', 'QA-D'),
  }
  const paid = store().submitReceipt(deposit)
  expect(paid.ok).toBe(true)
  expect(store().submitReceipt(deposit)).toEqual({ ...paid, replayed: true })
  expect(net(d(), 'customer_advance')).toBe(-125000000n)
  expect(net(d(), 'revenue_services')).toBe(0n)
  complete()
  const terms = { expectedAdvance: '125000000', installments: division(125000000n, parts, bill.dueDate) }
  expect(store().recordSale({ ...bill, terms }).ok).toBe(true)
  const input = {
    kind: 'receivable' as const,
    operationId: 'final',
    id: d().accounts[0].id,
    expected: '125000000',
    receipt: receipt('125.000000', 'QA-F'),
  }
  return { ...h, input, deposit }
}

test('quotation, 250 invoice, 125 applied, 125 Pix, one durable proof even if the acknowledgment is lost', () => {
  const { store, d, input, bill, deposit } = invoice()
  const snapshot = structuredClone(d())
  expect(snapshot.services[0].price).toBeUndefined()
  expect(snapshot.workOrders[0].items[0].pricing).toBe('quote')
  expect(snapshot.entries).toHaveLength(1)
  expect(snapshot.accounts[0].dueDate).toBe(bill.dueDate)
  expect(snapshot.accounts[0].settlements![0].advanceId).toBeTruthy()
  expect(net(snapshot, 'customer_advance')).toBe(0n)
  expect(net(snapshot, 'receivable')).toBe(125000000n)
  expect(net(snapshot, 'cash')).toBe(125000000n)
  expect(net(snapshot, 'revenue_services')).toBe(-250000000n)
  const result = store().submitReceipt(input)
  if (!result.ok) throw Error(result.code)
  expect(result.replayed).toBe(false)
  const after = d()
  expect(after.accounts).toHaveLength(1)
  expect(after.sales).toEqual(snapshot.sales)
  expect(after.workOrders).toEqual(snapshot.workOrders)
  expect(after.accounts[0].amount).toBe(250)
  expect(after.accounts[0].status).toBe('paid')
  expect(accountOutstandingMinor(after.accounts[0])).toBe(0n)
  expect(after.accounts[0].settlements![0]).toEqual(snapshot.accounts[0].settlements![0])
  expect(after.accounts[0].settlements).toHaveLength(2)
  expect(after.accounts[0].settlements![1]).toMatchObject({
    id: result.receiptId,
    sequence: 2,
    amount: 125,
    administrative: input.receipt,
  })
  expect(after.accounts[0].settlements![1].verified).toBeUndefined()
  expect(after.entries).toHaveLength(2)
  expect(after.entries[0].settlementId).toBe(result.receiptId)
  expect(after.ledger.events.filter((e) => e.id !== result.eventId)).toEqual(snapshot.ledger.events)
  expect(after.ledger.journal.filter((e) => e.id !== result.journalId)).toEqual(snapshot.ledger.journal)
  expect(after.ledger.events.find((e) => e.id === result.eventId)).toMatchObject({
    type: 'receivable.settled',
    amountMinor: '125000000',
    accountingDate: today(),
    status: 'posted',
    idempotencyKey: 'account:' + input.id + ':settle:2',
  })
  expect(net(after, 'customer_advance')).toBe(0n)
  expect(net(after, 'receivable')).toBe(0n)
  expect(net(after, 'cash')).toBe(250000000n)
  expect(net(after, 'revenue_services')).toBe(-250000000n)
  expect(
    after.ledger.journal.every(
      (j) => j.lines.reduce((v, l) => v + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n) === 0n,
    ),
  ).toBe(true)
  expect(buildReconciliation(after).filter((i) => ['mismatch', 'review'].includes(i.state))).toEqual([])
  expect(after.treasuryOps).toHaveLength(0)
  const parsed = parseBackup(JSON.stringify(after))
  if (!parsed.ok) throw Error('backup')
  const reboot = harness(hydrateStore(JSON.stringify(parsed.data)))
  const saved = reboot.d()
  expect(saved.services[0].price).toBeUndefined()
  expect(billing(saved, saved.workOrders[0]).state).toBe('paid')
  expect(reboot.store().submitReceipt(input)).toEqual({ ...result, replayed: true })
  expect(reboot.store().submitReceipt(deposit)).toMatchObject({ ok: true, replayed: true })
  expect(reboot.store().submitReceipt({ ...input, operationId: 'different' })).toEqual({ ok: false, code: 'paid' })
  expect(reboot.store().submitReceipt({ ...input, receipt: receipt('125', 'different') })).toEqual({
    ok: false,
    code: 'conflict',
  })
  expect(reboot.d()).toBe(saved)
})

test('multiple installments, stale snapshots, same reference, micro residual, duplicate with changed payload', () => {
  const { input, d, store } = invoice(2)
  const p = { ...input, operationId: 'part', receipt: receipt('62.499999', 'one') }
  const got = store().submitReceipt(p)
  expect(got.ok).toBe(true)
  expect(balances(d().accounts[0]).map((s) => s.balance)).toEqual([1n, 62500000n])
  expect(store().submitReceipt(input)).toEqual({ ok: false, code: 'stale' })
  const x = { ...input, expected: '62500001' }
  expect(store().submitReceipt({ ...x, receipt: receipt('0.01', '  ＯＮＥ ') })).toEqual({
    ok: false,
    code: 'duplicate',
  })
  expect(store().submitReceipt({ ...x, receipt: receipt('0.01', 'qa-d') })).toEqual({ ok: false, code: 'duplicate' })
  expect(store().submitReceipt({ ...x, receipt: receipt('62.500001', 'ok') })).toMatchObject({ ok: true })
  const end = d()
  expect(store().submitReceipt(p)).toEqual({ ...got, replayed: true })
  expect(d()).toBe(end)
  expect(net(end, 'receivable')).toBe(0n)
  expect(net(end, 'cash')).toBe(250000000n)
  expect(end.entries).toHaveLength(3)
})

test('invalid amounts, canceled records, closed periods and posting conflicts return distinct safe refusals with zero mutations', () => {
  const { input, d, store } = invoice()
  const before = d()
  for (const [value, reason] of [
    ['0', 'amount'],
    ['-1', 'amount'],
    ['125.000001', 'excess'],
    ['1.0000001', 'precision'],
    ['1.2.3', 'precision'],
  ]) {
    expect(store().submitReceipt({ ...input, receipt: receipt(value) })).toEqual({ ok: false, code: reason })
  }
  expect(store().submitReceipt({ ...input, receipt: receipt('1', ' ') })).toEqual({ ok: false, code: 'reference' })
  expect(store().submitReceipt({ ...input, receipt: { ...input.receipt, date: addDays(today(), 1) } })).toEqual({
    ok: false,
    code: 'date',
  })
  expect(d()).toBe(before)
  function reject(code: string, change: (v: AppData) => void) {
    const h = harness(structuredClone(before))
    change(h.d())
    const state = structuredClone(h.d())
    expect(h.store().submitReceipt(input)).toEqual({ ok: false, code })
    expect(h.d()).toEqual(state)
  }
  reject('adapter', (s) => {
    s.ledger.flags.adapters.payables = false
  })
  reject('access', (s) => {
    s.accounts[0].environment = 'unassigned'
  })
  reject('source', (s) => {
    s.sales[0].customerId = 'elsewhere'
  })
  reject('canceled', (s) => {
    s.accounts[0].canceledAt = new Date().toISOString()
  })
  reject('integrity', (s) => {
    s.ledger.orgId = 'unrelated'
  })
  reject('integrity', (s) => {
    s.accounts[0].settlements![0].sequence = 0
  })
  reject('integrity', (s) => {
    s.ledger.journal = s.ledger.journal.filter(
      (j) => j.id !== s.ledger.events.find((e) => e.type === 'sale.recorded')!.journalEntryId,
    )
  })
  reject('integrity', (s) => {
    s.accounts[0].installments![0].dueDate = 'invalid'
  })
  reject('closed', (s) => {
    s.ledger = closePeriod(s.ledger, today().slice(0, 7), 'mainnet', {
      actor: { kind: 'user', id: 'QA' },
      now: new Date().toISOString(),
    }).ledger
  })
  reject('pending', (s) => {
    s.requests = [{ status: 'open', paymentRail: 'gateway_direct', accountId: input.id } as AppData['requests'][number]]
  })
})

test('a historical advance without operationId remains applicable without replacing the original journal', () => {
  const { d, input, store } = invoice()
  delete d().workOrders[0].advances![0].operationId
  const before = structuredClone(d().ledger.journal)
  expect(store().submitReceipt(input)).toMatchObject({ ok: true })
  expect(d().ledger.journal).toEqual(expect.arrayContaining(before))
  expect(d().workOrders[0].advances![0].operationId).toBeUndefined()
})

test('negotiated quote does not become zero, cannot bypass POS and survives subsequent repricing', () => {
  const { store, d, bill, complete } = prepare()
  const service = d().services[0]
  expect(service.price).toBeUndefined()
  expect(store().saveService({ ...service, price: 0 }, service.id)).toBe(false)
  expect(store().recordSale({ items: bill.items, method: 'pix' }).ok).toBe(false)
  for (const price of [0, NaN, -1, 1.0000001]) {
    expect(
      store().saveWorkOrder({ description: 'QA', customerId: bill.customerId, items: [{ ...bill.items[0], price }] }),
    ).toBe(false)
  }
  complete()
  expect(store().saveService({ ...service, pricing: 'fixed', price: 20 }, service.id)).toBe(true)
  expect(finalizedPrices(d().workOrders[0])).toBe(true)
  expect(store().recordSale(bill).ok).toBe(true)
  expect(d().sales[0].items[0].price).toBe(250)
  expect(d().accounts[0].amount).toBe(250)
})

test('minimum price supports higher negotiated amount and explicit discount, legacy fixed prices unchanged', () => {
  const { store, d, bill } = prepare()
  const id = d().services[0].id
  expect(store().saveService({ name: 'Fixed', price: 0.07, active: true })).toBe(true)
  expect(store().saveService({ name: 'Min', pricing: 'starting', active: true }, id)).toBe(false)
  expect(store().saveService({ name: 'Min', pricing: 'starting', active: true, price: 20 }, id)).toBe(true)
  expect(store().recordSale({ method: 'pix', items: [{ serviceId: id, qty: 1, price: 20 }] }).ok).toBe(false)
  const order = { customerId: bill.customerId, description: 'Test', items: [{ ...bill.items[0], price: 19 }] }
  expect(store().saveWorkOrder(order)).toBe(false)
  expect(store().saveWorkOrder({ ...order, items: [{ ...bill.items[0], price: 20.000001, discount: 0.01 }] })).toBe(
    true,
  )
  const old = harness(hydrateStore(JSON.stringify(d()))).d()
  expect(old.services[1].price).toBe(0.07)
  expect(old.services[1].pricing).toBeUndefined()
  expect(old.workOrders[1].total).toBe(19.990001)
})

test('decimal parser uses minor units and rejects unsupported precision', () => {
  for (const text of ['125.000000', '125,000000', '0.000001', '0.30', '0,07', '20', '17']) {
    expect(Number.isFinite(exactAmount(text, 'USDC'))).toBe(true)
  }
  for (const text of ['0.0000001', '1.123,01', '1e-6', '--2', ''])
    expect(Number.isNaN(exactAmount(text, 'USDC'))).toBe(true)
  expect(receiptIssue(receipt('0.000001'), 'USDC', today(), today(), 1n)).toBeUndefined()
  expect(receiptIssue({ ...receipt('1'), amountMinor: '125.000000' }, 'USDC', today(), today(), 125000000n)).toBe(
    'precision',
  )
})

test('price on order from appointment must be linked once and cannot be billed again by POS', () => {
  const { store, d, bill } = prepare()
  const { customerId, items } = bill
  expect(
    store().saveAppointment({
      customerId,
      serviceId: items[0].serviceId,
      startsAt: '2027-01-05T09:00',
      durationMinutes: 25,
    }),
  ).toBe('ok')
  const appointmentId = d().appointments[0].id
  const source = { items, customerId, appointmentId, description: 'Appointment quote' }
  expect(store().saveWorkOrder(source)).toBe(false)
  expect(store().closeAppointment(appointmentId, 'completed')).toBe(true)
  expect(store().saveWorkOrder(source)).toBe(true)
  expect(store().saveWorkOrder(source)).toBe(false)
  const workOrderId = d().workOrders[1].id
  for (const status of ['approved', 'in_progress', 'completed'] as const)
    expect(store().moveWorkOrder(workOrderId, status)).toBe(true)
  expect(store().saveService({ name: 'New terms', active: true, price: 250 }, items[0].serviceId)).toBe(true)
  expect(store().recordSale({ items, customerId, appointmentId, method: 'prazo' }).ok).toBe(false)
  expect(store().recordSale({ ...bill, workOrderId, intentId: 'work-order:' + workOrderId }).ok).toBe(true)
  expect(d().appointments[0].saleId).toBe(d().sales[0].id)
  expect(d().sales[0].appointmentId).toBe(appointmentId)
  expect(store().recordSale({ items, customerId, appointmentId, method: 'prazo' }).ok).toBe(false)
  expect(d().sales).toHaveLength(1)
})

test('a receipt reference is local to the billing source and cannot prove an external transfer', () => {
  const { input, d, store } = invoice()
  const original = d().accounts[0]
  const method = { ...input.receipt, verified: true, rail: 'usdc_gateway', treasuryTx: 'untrusted' }
  expect(store().submitReceipt({ ...input, receipt: method })).toMatchObject({ ok: true })
  const evidence = d().accounts[0].settlements![1]
  expect(evidence.administrative).toEqual(input.receipt)
  expect(evidence.verified).toBeUndefined()
  expect(evidence.treasuryTx).toBeUndefined()
  expect(evidence.rail).toBeUndefined()
  expect(store().saveService({ name: 'Unrelated fixed', active: true, price: 125 })).toBe(true)
  expect(
    store().recordSale({
      items: [{ serviceId: d().services[1].id, qty: 1, price: 125 }],
      customerId: original.contactId,
      method: 'prazo',
    }).ok,
  ).toBe(true)
  const id = d().accounts[0].id
  expect(store().submitReceipt({ ...input, id })).toEqual({ ok: false, code: 'conflict' })
  expect(store().submitReceipt({ ...input, id, operationId: 'independent' })).toMatchObject({ ok: true })
  expect(net(d(), 'receivable')).toBe(0n)
  expect(d().treasuryOps).toHaveLength(0)
})

test('a torn proof or unmatched schedule never creates or confirms another entry', () => {
  const { input, d, store } = invoice()
  const stale = harness(structuredClone(d()))
  stale.d().accounts[0].installments![0].amountMinor = '125000001'
  expect(stale.store().submitReceipt(input)).toEqual({ ok: false, code: 'integrity' })
  expect(store().submitReceipt(input)).toMatchObject({ ok: true })
  const damaged = harness(structuredClone(d()))
  damaged.d().entries.shift()
  const original = structuredClone(damaged.d())
  expect(damaged.store().submitReceipt(input)).toEqual({ ok: false, code: 'integrity' })
  expect(damaged.d()).toEqual(original)
})

test('unpriced or mutated quote snapshot cannot be approved or invoiced', () => {
  const { d, store, id, bill, complete } = prepare()
  const line = d().workOrders[0].items[0]
  line.price = 0
  expect(store().moveWorkOrder(id, 'approved')).toBe(false)
  line.price = 250
  complete()
  d().workOrders[0].items[0].price = 249
  expect(store().recordSale(bill).ok).toBe(false)
  expect(d().ledger.events).toHaveLength(0)
})
