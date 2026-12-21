import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData, WorkOrderInput } from '../src/lib/types'
import type { Store } from '../src/lib/store'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { journalNet } = await import('../src/lib/accounting/obligations')
const { closePeriod } = await import('../src/lib/accounting/engine')
const { parseBackup } = await import('../src/lib/backup')
const { parseMinor, fromNumber } = await import('../src/lib/accounting/money')
const { saleBreakdown, exactAmount } = await import('../src/lib/sale-pricing')
const { payrollTerms, payrollTotals, salaryPosting } = await import('../src/lib/payroll-review')
const { entrySale, traceSale } = await import('../src/lib/sale-trace')
const { saleNote } = await import('../src/lib/note')
const { getLang, setLang } = await import('../src/lib/i18n')
const { formatMinorCurrency } = await import('../src/lib/format')
const { verifiedFile } = await import('../src/components/WorkFiles')
const { sha } = await import('../src/lib/enterprise/actions')
const { setNetwork } = await import('../src/lib/network')

function setup(initial: AppData = emptyData()) {
  setNetwork('mainnet')
  const ref = { current: initial }
  const store = () =>
    storeCommands(
      ref.current,
      ref,
      (next) => {
        ref.current = next
      },
      async () => undefined,
      () => {},
    )
  return { store, d: () => ref.current }
}
const party = (s: Store, kind: 'customer' | 'supplier') => {
  const a = s.addContact({ kind, name: 'QA ' + kind, wallet: '', phone: '', doc: '', email: '' })
  if (!a.ok) throw Error('setup')
  return a.id
}
function seedOrder() {
  const { store, d } = setup()
  const customerId = party(store(), 'customer')
  const productId = store().addProduct({
    name: 'Part',
    sku: 'S1',
    unit: 'un',
    stock: 10,
    cost: 0.1,
    price: 0.2,
    minStock: 0,
    category: 'QA',
  })
  expect(store().saveService({ name: 'Setup', description: 'V1', price: 0.3, active: true })).toBe(true)
  const serviceId = d().services[0].id
  const input: WorkOrderInput = {
    requestId: 'draft-1',
    customerId,
    description: 'Install',
    priority: 'normal',
    scheduled: '2026-12-31',
    items: [
      { name: 'ignored', productId, qty: 2, price: 0.2, discount: 0.02 },
      { name: 'ignored', serviceId, qty: 1, price: 0.3, discount: 0.01 },
    ],
  }
  expect(store().saveWorkOrder(input)).toBe(true)
  const id = d().workOrders[0].id
  const complete = () => {
    for (const status of ['approved', 'in_progress', 'completed'] as const)
      expect(store().moveWorkOrder(id, status)).toBe(true)
  }
  const bill = {
    intentId: 'work-order:' + id,
    workOrderId: id,
    method: 'prazo' as const,
    customerId,
    dueDate: '2026-12-31',
    items: input.items,
  }
  return { store, d, customerId, serviceId, id, input, bill, complete }
}
function assertBalance(d: AppData) {
  for (const j of d.ledger.journal) {
    expect(j.lines.reduce((s, l) => s + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n)).toBe(0n)
  }
}
test('catalog validates currency precision, status and draft intent, without mutating approved history', () => {
  const { store, d, id, input, serviceId, complete } = seedOrder()
  expect(store().saveService({ name: '', active: true, price: 1 })).toBe(false)
  expect(store().saveService({ name: 'bad', active: true, price: 0.0000001 })).toBe(false)
  expect(store().saveWorkOrder(input)).toBe(false)
  expect(store().saveWorkOrder({ ...input, requestId: 'other', customerId: 'missing' })).toBe(false)
  expect(store().saveWorkOrder({ ...input, requestId: 'other', employeeId: 'missing' })).toBe(false)
  expect(store().saveWorkOrder({ ...input, requestId: 'other', scheduled: '2026-02-30' })).toBe(false)
  expect(store().saveWorkOrder({ ...input, requestId: 'other', items: [input.items[0], input.items[0]] })).toBe(false)
  expect(store().moveWorkOrder(id, 'completed')).toBe(false)
  complete()
  const previous = JSON.stringify(d().workOrders)
  expect(store().saveService({ name: 'V2', active: false, price: 20 }, serviceId)).toBe(true)
  expect(store().saveWorkOrder({ ...input, requestId: 'other' })).toBe(false)
  expect(store().saveWorkOrder(input, id)).toBe(false)
  expect(JSON.stringify(d().workOrders)).toBe(previous)
  expect(d().workOrders[0].items[1]).toMatchObject({ name: 'Setup', description: 'V1', price: 0.3 })
})
test('controlled reopen cannot edit the approved snapshot or rebill a sale', () => {
  const { store, d, id, complete, bill } = seedOrder()
  complete()
  expect(store().moveWorkOrder(id, 'in_progress')).toBe(false)
  expect(store().moveWorkOrder(id, 'in_progress', 'Recheck')).toBe(true)
  expect(store().moveWorkOrder(id, 'canceled', 'Pause')).toBe(true)
  expect(store().moveWorkOrder(id, 'draft', 'Modify')).toBe(false)
  expect(store().moveWorkOrder(id, 'approved', 'Resume')).toBe(true)
  expect(store().moveWorkOrder(id, 'in_progress')).toBe(true)
  expect(store().moveWorkOrder(id, 'completed')).toBe(true)
  expect(store().recordSale(bill).ok).toBe(true)
  expect(store().moveWorkOrder(id, 'in_progress', 'Retry')).toBe(false)
  expect(d().workOrders[0].history?.at(-1)?.status).toBe('invoiced')
})
test('mixed credit invoice posts once at sale, not on completion. Reload and retry keep stock, COGS, AR and receipts', () => {
  const { store, d, bill, complete } = seedOrder()
  const start = d()
  complete()
  expect(d().ledger.journal).toEqual(start.ledger.journal)
  expect(d().accounts).toEqual([])
  expect(d().moves).toEqual(start.moves)
  expect(store().recordSale(bill).ok).toBe(true)
  const s = d().sales[0],
    a = d().accounts[0]
  expect(s).toMatchObject({ cogs: 0.2, total: 0.67, accountId: a.id })
  expect(a).toMatchObject({ amount: 0.67, kind: 'receivable', status: 'open', sourceId: s.id })
  expect(d().entries).toEqual([])
  expect(d().products[0].stock).toBe(8)
  expect(d().moves.length).toBe(start.moves.length + 1)
  const trace = traceSale(d(), s)!
  expect(trace.kind).toBe('mixed')
  expect(trace.net.subtotals).toEqual([380000n, 290000n])
  expect(trace.gross.total).toBe(0.7)
  expect(trace.event).toMatchObject({
    status: 'posted',
    amountMinor: '670000',
    payload: { serviceMinor: '290000', cogsMinor: '200000' },
  })
  const html = saleNote(s, d().settings)
  expect(html).toContain(formatMinorCurrency(290000n, 'USDC'))
  expect(html).toContain(formatMinorCurrency(380000n, 'USDC'))
  assertBalance(d())
  const backup = parseBackup(JSON.stringify(d()))
  if (!backup.ok) throw Error('invalid backup')
  const reload = setup(hydrateStore(JSON.stringify(backup.data)))
  const before = JSON.stringify(reload.d())
  expect(reload.store().recordSale(bill).ok).toBe(false)
  expect(reload.store().recordSale({ ...bill, intentId: 'second' }).ok).toBe(false)
  expect(JSON.stringify(reload.d())).toBe(before)
  reload.store().settleAccount(a.id)
  expect(reload.d().entries).toHaveLength(1)
  expect(entrySale(reload.d(), reload.d().entries[0])?.id).toBe(s.id)
  expect(reload.d().ledger.events.filter((e) => e.type === 'sale.recorded')).toHaveLength(1)
  assertBalance(reload.d())
})
test('missing or ambiguous evidence never attributes a cash entry using a matching name or amount', () => {
  const { d, store, bill, complete } = seedOrder()
  complete()
  store().recordSale({ ...bill, method: 'pix' })
  const sale = d().sales[0],
    entry = d().entries[0]
  expect(entrySale(d(), entry)).toEqual(sale)
  expect(entrySale(d(), { ...entry, sourceId: undefined })).toBeUndefined()
  expect(entrySale(d(), { ...entry, environment: 'testnet' })).toBeUndefined()
  expect(entrySale({ ...d(), sales: [sale, sale] }, entry)).toBeUndefined()
  expect(traceSale(d(), { ...sale, items: [] })).toBeUndefined()
  expect(traceSale(d(), { ...sale, currency: undefined })).toBeUndefined()
  expect(traceSale({ ...d(), ledger: { ...d().ledger, orgId: 'another' } }, sale)?.event).toBeUndefined()
})
test('catalog services reusable across orders with no inventory consumption', () => {
  const { d, store, input, bill, id } = seedOrder()
  const draft = { ...input, items: [input.items[1]] }
  expect(store().saveWorkOrder(draft, id)).toBe(true)
  expect(store().saveWorkOrder({ ...draft, requestId: 'next' })).toBe(true)
  const start = d()
  for (const order of start.workOrders) {
    for (const state of ['approved', 'in_progress', 'completed'] as const) store().moveWorkOrder(order.id, state)
    expect(store().recordSale({ ...bill, workOrderId: order.id, intentId: 'work-order:' + order.id }).ok).toBe(true)
  }
  expect(d().sales).toHaveLength(2)
  expect(traceSale(d(), d().sales[0])?.kind).toBe('service')
  expect(d().moves).toEqual(start.moves)
  expect(d().entries).toHaveLength(0)
  expect(d().accounts).toHaveLength(2)
  assertBalance(d())
})
test('delayed purchasing receipt and sale preserve units and post product cost just once', () => {
  const { store, d } = setup()
  const supplierId = party(store(), 'supplier')
  const productId = store().addProduct({
    name: 'Motor',
    sku: 'KA',
    unit: 'un',
    stock: 0,
    cost: 0,
    price: 0.2,
    minStock: 0,
    category: 'QA',
  })
  const purchase = {
    supplierId,
    paidNow: false,
    awaitReceipt: true,
    intentId: 'buy-29',
    dueDate: '2026-12-31',
    items: [{ productId, qty: 10, cost: 0.1 }],
  }
  expect(store().recordPurchase(purchase)).toBe(true)
  expect(store().recordPurchase(purchase)).toBe(false)
  expect(d().products[0].stock).toBe(0)
  const shipment = d().shipments[0]
  const receipt = {
    notes: 'QA',
    closeWithDifference: false,
    lines: [{ itemId: shipment.items[0].id, receivedQty: 10, damagedQty: 0 }],
  }
  expect(store().receiveShipmentGoods(shipment.id, receipt).ok).toBe(true)
  expect(store().receiveShipmentGoods(shipment.id, receipt).ok).toBe(false)
  expect(d().products[0].stock).toBe(10)
  expect(store().recordSale({ method: 'prazo', items: [{ productId, price: 0.2, qty: 2 }] }).ok).toBe(true)
  expect(d().products[0].stock).toBe(8)
  expect(d().sales[0].cogs).toBe(0.2)
  expect(traceSale(d(), d().sales[0])?.kind).toBe('product')
  expect(d().entries).toEqual([])
  assertBalance(d())
})

// Structurally equivalent payroll. No owner data or exported identifiers are fixtures.
function payroll() {
  const h = setup()
  for (const [i, salary] of [0.01, 0.02, 0.04].entries()) {
    expect(
      h
        .store()
        .addEmployee({
          name: 'QA ' + i,
          registration: 'A' + i,
          role: 'QA',
          salary,
          wallet: '',
          admission: '2026-01-01',
          active: true,
        }).ok,
    ).toBe(true)
  }
  return h
}
const month = '2026-12',
  due = '2027-01-05'
test('structured payroll reaches payables with payroll flag off, survives reload, refuses retries and flag toggles', () => {
  const h = payroll()
  expect(h.d().ledger.flags.adapters).toMatchObject({ payroll: false, payables: true })
  expect(h.store().runPayroll(month, due)).toBe(3)
  expect(h.d().entries).toHaveLength(0)
  expect(h.d().accounts).toHaveLength(3)
  expect(h.d().ledger.journal).toHaveLength(3)
  expect(payrollTotals(h.d().employees, 'USDC')?.get('USDC')).toBe(70000n)
  for (const a of h.d().accounts) {
    const posting = salaryPosting(h.d(), a)!
    expect(posting.event.status).toBe('posted')
    expect(journalNet(h.d().ledger, posting.journal, 'expense_payroll')).toBe(fromNumber(a.amount, 'USDC'))
    expect(journalNet(h.d().ledger, posting.journal, 'payroll_payable')).toBe(-fromNumber(a.amount, 'USDC')!)
  }
  const retry = setup(hydrateStore(JSON.stringify(h.d())))
  const a = retry.d().accounts[0]
  expect(retry.store().updateAccount(a.id, { amount: 20 })).toBe(false)
  expect(retry.store().updateAccount(a.id, { competence: '2027-02' })).toBe(false)
  retry.store().removeAccount(a.id)
  for (const on of [true, false, true]) {
    retry.store().setLedgerAdapter('payroll', on)
    expect(retry.store().runPayroll(month, due)).toBe(0)
    expect(retry.d().accounts).toEqual(h.d().accounts)
    expect(retry.d().ledger.journal).toEqual(h.d().ledger.journal)
    expect(retry.d().ledger.events).toEqual(h.d().ledger.events)
  }
})
test('monthly selection honors eligibility, changed salary, employment status, currencies and confirmation boundaries', () => {
  const { d, store } = payroll()
  const [a, b, c] = d().employees
  const review = [a, b].map((e) => ({ id: e.id, terms: payrollTerms(e, 'USDC') }))
  store().updateEmployee(a.id, { salary: 20, salaryCurrency: 'BRL' })
  expect(store().runPayroll(month, due, review)).toBe(0)
  expect(d().accounts.length).toBe(0)
  expect(store().runPayroll(month, due, [review[1], review[1]])).toBe(0)
  expect(store().runPayroll(month, due, [review[1]])).toBe(1)
  expect(d().accounts[0].employeeId).toBe(b.id)
  store().updateEmployee(c.id, { active: false })
  expect(store().runPayroll(month, due)).toBe(1)
  expect(d().accounts[0].currency).toBe('BRL')
  expect(d().accounts[0].amount).toBe(20)
  expect(d().accounts).toHaveLength(2)
  expect(store().runPayroll('2025-12', due)).toBe(0)
  expect(store().runPayroll('2027-01', '2027-02-30')).toBe(0)
  assertBalance(d())
})
test('blocked periods and explicitly disabled integrations never leave unposted salary accounts', () => {
  const { d, store } = payroll()
  d().ledger = closePeriod(d().ledger, month, 'mainnet', {
    actor: { id: 'qa', kind: 'user' },
    now: new Date().toISOString(),
  }).ledger
  expect(store().runPayroll(month, due)).toBe(0)
  expect(d().accounts).toHaveLength(0)
  expect(d().ledger.journal).toHaveLength(0)
  store().setLedgerAdapter('payables', false)
  expect(store().runPayroll('2026-11', due)).toBe(0)
  store().setLedgerAdapter('payroll', true)
  expect(store().runPayroll('2026-11', due)).toBe(3)
  expect(d().ledger.events).toHaveLength(3)
})
test('legacy salary descriptions remain readable without replacing explicit month or employee identity', () => {
  const { d, store } = payroll()
  store().runPayroll(month, due)
  delete d().accounts[0].competence
  d().accounts[1].description = 'Legacy title'
  expect(store().runPayroll(month, due)).toBe(0)
  const parsed = parseBackup(JSON.stringify(d()))
  if (!parsed.ok) throw Error('backup')
  expect(parsed.data.accounts).toEqual(d().accounts)
  expect(parsed.data.ledger.journal).toEqual(d().ledger.journal)
})
test('a preceding environment or inactive employee cannot be silently selected for this organization', () => {
  const { d, store } = payroll()
  d().employees[1].environment = 'testnet'
  d().employees[2].active = false
  expect(store().runPayroll(month, due)).toBe(1)
  expect(d().accounts[0].employeeId).toBe(d().employees[0].id)
  const other = { ...d(), ledger: { ...d().ledger, orgId: 'foreign' } }
  expect(salaryPosting(other, other.accounts[0])).toBeUndefined()
})
test('PT/EN money entry, discount allocation, invalid precision and preserved historical average cost', () => {
  const old = getLang()
  try {
    for (const lang of ['pt', 'en'] as const) {
      setLang(lang)
      for (const val of ['0.01', '0.02', '0.03', '0.07', '0.20', '0.30', '0.80', '1.20', '20.00', '0.000001']) {
        const price = exactAmount(lang === 'pt' ? val.replace('.', ',') : val, 'USDC')
        expect(parseMinor(String(price), 'USDC')).toBe(parseMinor(val, 'USDC'))
        const rows = Array.from({ length: 10 }, () => ({ price, qty: 3, discount: price }))
        expect(saleBreakdown(rows, 'USDC')?.subtotals.reduce((x, v) => x + v, 0n)).toBe(20n * parseMinor(val, 'USDC')!)
      }
      expect(formatMinorCurrency(70000n, 'USDC')).toContain(lang === 'pt' ? '0,07' : '0.07')
    }
  } finally {
    setLang(old)
  }
  for (const x of ['1e4', '1,2.3', '0.0000001', '-0.1', '1 2', ''])
    expect(Number.isNaN(exactAmount(x, 'USDC'))).toBe(true)
  expect(Number.isNaN(exactAmount('0,001', 'BRL'))).toBe(true)
  expect(saleBreakdown([{ price: 0.01, qty: 2, discount: 0.03 }], 'USDC')).toBeNull()
  const evidence = { cost: 0.20000000000000004 }
  expect(fromNumber(evidence.cost, 'USDC')).toBe(200000n)
  expect(String(evidence.cost)).toBe('0.20000000000000004')
})
test('attachments retain bytes and SHA-256. Corrupt or substituted data cannot be downloaded', async () => {
  const file = { name: 'example.txt', content: btoa('demo'), size: 4, id: await sha('demo') }
  expect((await verifiedFile(file)).size).toBe(4)
  await expect(verifiedFile({ ...file, content: btoa('test') })).rejects.toThrow()
  await expect(verifiedFile({ ...file, name: 'doc.exe' })).rejects.toThrow()
})

test('documented cost residue rounds at aggregate boundaries without replacing the source', () => {
  const { store, d } = setup()
  const cost = 0.20000000000000004
  const productId = store().addProduct(
    {
      name: 'Previous',
      sku: 'Old',
      category: 'QA',
      cost,
      costCurrency: 'USDC',
      price: 0.8,
      stock: 10,
      minStock: 0,
      unit: 'un',
    },
    false,
  )
  expect(store().recordSale({ method: 'prazo', items: [{ productId, qty: 3, price: 0.8 }] }).ok).toBe(true)
  expect(d().sales[0].cogs).toBe(0.6)
  expect(d().sales[0].total).toBe(2.4)
  expect(d().products[0].cost).toBe(cost)
  assertBalance(d())
})
test('stopped sales adapter never commits a partial invoice or consumes the stock', () => {
  const { store, d, bill, complete } = seedOrder()
  complete()
  store().setLedgerAdapter('sales', false)
  const frozen = JSON.stringify(d())
  expect(store().recordSale(bill).ok).toBe(false)
  expect(JSON.stringify(d())).toBe(frozen)
})
