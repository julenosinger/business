import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { FreightInput } from '../src/lib/trade-freight'
import type { AppData } from '../src/lib/types'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()
const { emptyData, storeCommands, hydrateStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { today } = await import('../src/lib/format')
const { journalNet } = await import('../src/lib/accounting/obligations')
const { allocateFreight, releaseShare, amount } = await import('../src/lib/trade-freight')
const { saleProof } = await import('../src/lib/sale-trace')
const { payments } = await import('../src/lib/service-payments')
const { postFreight } = await import('../src/lib/freight')
const { servicePerformance } = await import('../src/lib/service-profit')
const day = today()
const us = (n: number) => BigInt(n) * 1000000n
const freight = (partial: Partial<FreightInput> = {}): FreightInput => ({
  id: 'fixture-in',
  currency: 'USDC',
  amount: '30',
  payer: 'merchant',
  provider: 'other',
  providerName: 'QA carrier',
  payment: 'later',
  treatment: 'inventory',
  due: day,
  ...partial,
})
const delivery = (partial: Partial<FreightInput> = {}): FreightInput =>
  freight({
    id: 'fixture-out',
    amount: '7',
    charge: '10',
    role: 'principal',
    mode: 'charge',
    treatment: 'expense',
    ...partial,
  })
function fixture(stock = 0, currency: 'BRL' | 'USDC' = 'USDC') {
  setNetwork('mainnet')
  const ref = { current: emptyData() }
  const d = () => ref.current
  const api = () =>
    storeCommands(
      d(),
      ref,
      (n) => {
        ref.current = n
      },
      async () => undefined,
      () => {},
    )
  if (currency === 'BRL') api().updateSettings({ currency })
  const productId = api().addProduct({
    name: 'Tire QA',
    sku: 'QA-1',
    category: 'Parts',
    unit: 'un',
    stock,
    cost: 70,
    minStock: 0,
    price: 90,
  })
  const contact = (kind: 'supplier' | 'customer') => {
    const r = api().addContact({ name: 'QA ' + kind, kind, wallet: '', email: '', doc: '', phone: '' })
    if (!r.ok) throw Error()
    return r.id
  }
  const supplierId = contact('supplier'),
    customerId = contact('customer')
  const po = {
    items: [{ productId, qty: 10, cost: 70 }],
    paidNow: false,
    dueDate: day,
    supplierId,
    intentId: 'purchase-intent',
  }
  const sale = {
    items: [{ productId, qty: 1, price: 90 }],
    method: 'prazo' as const,
    dueDate: day,
    customerId,
    intentId: 'sale-intent',
  }
  const net = (key: Parameters<typeof journalNet>[2]) =>
    d().ledger.journal.reduce((n, j) => n + journalNet(d().ledger, j, key)!, 0n)
  const balanced = () => {
    for (const j of d().ledger.journal)
      expect(j.lines.reduce((n, l) => n + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n)).toBe(0n)
  }
  return { api, d, ref, po, sale, net, balanced, productId }
}
test('inbound carrier accrual, weighted valuation, no double COGS or cash', () => {
  const { api, d, po, sale, net, balanced, productId } = fixture()
  const input = { ...po, freight: freight() }
  expect(api().recordPurchase(input)).toBe(true)
  expect(d().accounts.map((a) => a.amount)).toEqual([700, 30])
  expect(d().products[0]).toMatchObject({ cost: 73, stock: 10 })
  expect(net('inventory')).toBe(us(730))
  expect(net('freight_transit')).toBe(0n)
  expect(net('payable')).toBe(-us(730))
  expect(net('expense_freight')).toBe(0n)
  expect(api().recordPurchase(input)).toBe(false)
  expect(api().recordPurchase({ ...input, intentId: 'new' })).toBe(false)
  const request = { ...sale, items: [{ productId, price: 90, qty: 2 }] }
  expect(api().recordSale(request).ok).toBe(true)
  expect(api().recordSale(request).ok).toBe(false)
  expect(d().products[0].stock).toBe(8)
  expect(d().moves).toHaveLength(2)
  expect(d().sales[0]).toMatchObject({ total: 180, cogs: 146 })
  expect(net('inventory')).toBe(us(584))
  expect(net('cash')).toBe(0n)
  expect(net('revenue_sales')).toBe(-us(180))
  expect(net('cogs')).toBe(us(146))
  expect(180 - d().sales[0].cogs).toBe(34)
  expect(postFreight(d(), d().shipments[0].id, { dueDate: day }, new Date().toISOString(), 'USDC', 'QA').ok).toBe(
    false,
  )
  balanced()
})
test('charge separate from a carrier bill and partial payout', () => {
  const { api, d, sale, net, balanced } = fixture(3)
  const input = { ...sale, delivery: delivery({ payment: 'partial', paid: '3' }) }
  expect(api().recordSale(input).ok).toBe(true)
  expect(d().accounts.map((a) => a.amount)).toEqual([100, 7])
  expect(saleProof(d(), d().sales[0])?.total).toBe(us(100))
  expect(net('revenue_sales')).toBe(-us(90))
  expect(net('revenue_other')).toBe(-us(10))
  expect(net('expense_freight')).toBe(us(7))
  expect(net('cash')).toBe(-us(3))
  expect(net('receivable')).toBe(us(100))
  expect(net('payable')).toBe(-us(4))
  const result = () => -(net('revenue_sales') + net('revenue_other') + net('cogs') + net('expense_freight'))
  expect(result()).toBe(us(23))
  api().settleAccount(d().accounts[1].id)
  expect(payments(d(), d().accounts[1])).toMatchObject({ open: 0n, admin: us(7) })
  expect(net('cash')).toBe(-us(7))
  expect(result()).toBe(us(23))
  balanced()
})
test('multiple partial deliveries release freight exactly once', () => {
  const { api, d, po, net, balanced } = fixture()
  expect(api().recordPurchase({ ...po, awaitReceipt: true, freight: freight({ payment: 'paid' }) })).toBe(true)
  expect(net('freight_transit')).toBe(us(30))
  expect(net('inventory')).toBe(0n)
  const s = d().shipments[0]

  for (const q of [4, 6]) {
    const input = {
      operationId: 'receive-' + q,
      previousReceiptId: d().receipts[0]?.id ?? null,
      notes: 'partial delivery',
      lines: [{ itemId: s.items[0].id, receivedQty: q, damagedQty: 0 }],
    }
    expect(api().receiveShipmentGoods(s.id, input)).toMatchObject({ ok: true })
    const snapshot = JSON.stringify(d())
    api().receiveShipmentGoods(s.id, input)
    expect(JSON.stringify(d())).toBe(snapshot)
    expect(d().products[0].cost).toBe(73)
    expect(d().receipts[0].freightMinor).toBe(String(us(3 * q)))
  }
  expect(net('freight_transit')).toBe(0n)
  expect(net('inventory')).toBe(us(730))
  expect(net('payable')).toBe(-us(700))
  expect(net('cash')).toBe(-us(30))
  balanced()
})

const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { parseBackup } = await import('../src/lib/backup')
const { setLang, getLang } = await import('../src/lib/i18n')
const { saleNote, purchaseNote } = await import('../src/lib/note')
const period = { label: 'QA', from: day, to: day }
const kpis = (d: AppData) => treasuryReportKpis(d, 'mainnet', period)
const restore = (d: AppData) => {
  const parsed = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: d }))
  if (!parsed.ok) throw Error(parsed.error)
  return hydrateStore(JSON.stringify(parsed.data))
}
for (const treatment of ['inventory', 'expense'] as const)
  for (const provider of ['supplier', 'other'] as const) {
    test('supplier and carrier, settlement independent of recognition ' + provider + ' ' + treatment, () => {
      const { api, po, d, net, balanced } = fixture()
      const combined = provider === 'supplier'
      const asset = treatment === 'inventory'
      expect(
        api().recordPurchase({
          ...po,
          freight: freight({ provider, treatment, payment: 'partial', paid: '12.50' }),
        }),
      ).toBe(true)
      expect(d().accounts.map((a) => a.amount)).toEqual(combined ? [730] : [700, 30])
      const f = d().purchases[0].inbound!
      const bill = () => d().accounts.find((a) => a.id === f.billId)!
      expect(payments(d(), bill())?.open).toBe(us(combined ? 730 : 30) - 12500000n)
      expect(net('cash')).toBe(-12500000n)
      expect(net('payable')).toBe(-717500000n)
      expect(net('inventory')).toBe(us(asset ? 730 : 700))
      expect(net('expense_freight')).toBe(us(asset ? 0 : 30))
      expect(d().products[0].cost).toBe(asset ? 73 : 70)
      expect(kpis(d()).opex).toBe(asset ? 0 : 30)
      api().settleAccount(bill().id)
      expect(bill().status).toBe('paid')
      expect(net('inventory')).toBe(us(asset ? 730 : 700))
      expect(kpis(d()).opex).toBe(asset ? 0 : 30)
      expect(net('cash')).toBe(-us(combined ? 730 : 30))
      expect(
        buildReconciliation(d())
          .filter((r) => r.key === 'purchase:' + d().purchases[0].id)
          .map((r) => r.state),
      ).toEqual(['matched'])
      const lng = getLang()
      for (const lang of ['pt', 'en'] as const) {
        setLang(lang)
        expect(purchaseNote(d().purchases[0], d().settings).includes(lang === 'pt' ? 'Frete' : 'Shipping')).toBe(
          combined,
        )
      }
      setLang(lng)
      expect(restore(d()).purchases).toEqual(JSON.parse(JSON.stringify(d().purchases)))
      balanced()
    })
  }
test('combined supplier invoice with prepayment is released only at goods receipt', () => {
  const { api, d, po, net, balanced } = fixture()
  expect(
    api().recordPurchase({
      ...po,
      awaitReceipt: true,
      freight: freight({ provider: 'supplier', payment: 'paid' }),
    }),
  ).toBe(true)
  expect(d().accounts).toHaveLength(1)
  expect(net('supplier_advance')).toBe(us(30))
  expect(net('inventory')).toBe(0n)
  const shipment = d().shipments[0]
  expect(
    api().receiveShipmentGoods(shipment.id, {
      notes: 'delivered',
      lines: [{ itemId: shipment.items[0].id, receivedQty: 10, damagedQty: 0 }],
    }).ok,
  ).toBe(true)
  expect(net('supplier_advance')).toBe(0n)
  expect(net('inventory')).toBe(us(730))
  expect(net('payable')).toBe(-us(700))
  expect(net('cash')).toBe(-us(30))
  balanced()
})
test('four allocation policies, stable remainders and multi-SKU partial receipt cursor', () => {
  const rows = [
    { productId: 'A', qty: 2, cost: 70 },
    { productId: 'B', qty: 1, cost: 70 },
    { productId: 'A', qty: 1, cost: 140 },
  ]
  for (const [allocation, bases, target] of [
    ['value', undefined, ['400001', '200000', '400000']],
    ['quantity', undefined, ['500001', '250000', '250000']],
    ['weight', ['1.11', '1.11', '1.11'], ['333334', '333334', '333333']],
    ['manual', ['0', '0,123456', '0.876545'], ['0', '123456', '876545']],
  ] as const) {
    const x = freight({ allocation, bases: bases && [...bases] })
    const r = allocateFreight(rows, x, 1000001n)!
    expect(r.map((l) => l.freight)).toEqual([...target])
    expect(r.reduce((n, l) => n + BigInt(l.freight), 0n)).toBe(1000001n)
    const first = releaseShare(r, 'A', 0n, 1000000n)!
    const last = releaseShare(r, 'A', 1000000n, 2000000n)!
    expect(first.goods + last.goods).toBe(us(280))
    expect(first.freight + last.freight).toBe(BigInt(target[0]) + BigInt(target[2]))
    expect(releaseShare(r, 'A', 3000000n, 1n)).toBeNull()
  }
  expect(allocateFreight(rows, freight({ allocation: 'manual', bases: ['1', '0', '0'] }), 1000001n)).toBeNull()
  expect(allocateFreight(rows, freight({ allocation: 'weight', bases: ['1', '0', '1'] }), 1000001n)).toBeNull()
})
test('multi-lot moving average preserves prior sales and stock', () => {
  const { api, po, sale, d, net, balanced } = fixture(11)
  expect(api().recordSale(sale).ok).toBe(true)
  const original = JSON.stringify(d().sales)
  expect(api().recordPurchase({ ...po, freight: freight() })).toBe(true)
  expect(d().products[0]).toMatchObject({ cost: 71.5, stock: 20 })
  expect(api().recordSale({ ...sale, intentId: 'later' }).ok).toBe(true)
  expect(JSON.stringify(d().sales.slice(1))).toBe(original)
  expect(net('cogs')).toBe(141500000n)
  expect(d().sales[0].cogs).toBe(71.5)
  balanced()
})
for (const currency of ['USDC', 'BRL'] as const)
  test(currency + ' residual clears exactly on three consecutive sales', () => {
    const { api, po, d, net, sale, productId, balanced } = fixture(0, currency)
    const micro = currency === 'USDC' ? '0.000001' : '0.01'
    expect(
      api().recordPurchase({
        ...po,
        items: [{ productId, cost: 10, qty: 3 }],
        freight: freight({ currency, amount: micro }),
      }),
    ).toBe(true)
    const total = currency === 'USDC' ? 30000001n : 3001n
    for (let i = 0; i < 3; i++) {
      expect(api().recordSale({ ...sale, intentId: String(i) }).ok).toBe(true)
      expect(net('inventory') + net('cogs')).toBe(total)
    }
    expect(net('inventory')).toBe(0n)
    expect(net('cogs')).toBe(total)
    expect(d().products[0].stock).toBe(0)
    expect(amount(micro + '1', currency)).toBeNull()
    balanced()
  })
test('included or external freight and pickup have no merchant debt or double billing', () => {
  for (const option of [
    { included: true },
    { payer: 'supplier' },
    { payer: 'third' },
    { payer: 'customer' },
    { amount: '0' },
  ] as Partial<FreightInput>[]) {
    const { api, d, po, net, sale, balanced } = fixture()
    expect(api().recordPurchase({ ...po, freight: freight(option) })).toBe(true)
    expect(d().accounts.map((a) => a.amount)).toEqual([700])
    expect(net('inventory')).toBe(us(700))
    expect(net('expense_freight')).toBe(0n)
    expect(api().recordSale(sale).ok).toBe(true)
    expect(d().shipments).toHaveLength(1)
    expect(d().sales[0].delivery).toBeUndefined()
    balanced()
  }
})
for (const mode of ['free', 'included', 'direct', 'charge'] as const)
  test('delivery invoice ' + mode + ' recognized before carrier settlement', () => {
    const { api, sale, d, net, balanced } = fixture(2)
    const extra = mode === 'charge' ? 10 : 0
    const expense = mode === 'direct' ? 0 : 7
    const input = {
      ...sale,
      delivery: delivery({ mode, charge: String(extra), payer: mode === 'direct' ? 'customer' : 'merchant' }),
    }
    expect(api().recordSale(input).ok).toBe(true)
    const s = d().sales[0]
    expect(s.total).toBe(90 + extra)
    expect(s.cogs).toBe(70)
    expect(d().accounts[0].amount).toBe(90 + extra)
    expect(net('expense_freight')).toBe(us(expense))
    expect(net('revenue_other')).toBe(-us(extra))
    expect(net('cash')).toBe(0n)
    expect(kpis(d()).profit).toBe(20 + extra - expense)
    const lng = getLang()
    for (const lang of ['pt', 'en'] as const) {
      setLang(lang)
      expect(saleNote(s, d().settings).includes(lang === 'pt' ? 'Frete' : 'Shipping')).toBe(!!extra)
    }
    setLang(lng)
    expect(
      buildReconciliation(d())
        .filter((r) => r.key === 'sale:' + s.id)
        .map((r) => r.state),
    ).toEqual(['matched'])
    if (expense) api().settleAccount(d().accounts[1].id)
    expect(kpis(d()).profit).toBe(20 + extra - expense)
    expect(kpis(d()).outflow).toBe(expense)
    expect(saleProof(d(), s)?.total).toBe(us(90 + extra))
    const copy = restore(d())
    expect(copy.sales[0].delivery).toEqual(JSON.parse(JSON.stringify(s.delivery)))
    expect(copy.ledger.journal).toEqual(JSON.parse(JSON.stringify(d().ledger.journal)))
    balanced()
  })

test('service execution transport, advance, carrier invoice, partial and final settlement are independent', () => {
  const { api, d, net, sale, balanced, productId } = fixture(2)
  const customerId = sale.customerId
  expect(api().saveService({ name: 'Repair QA', category: 'QA', pricing: 'quote', active: true })).toBe(true)
  const items = [
    { serviceId: d().services[0].id, name: 'Repair QA', qty: 1, price: 300 },
    { productId, name: 'Tire QA', qty: 1, price: 90, discount: 10 },
  ]
  expect(api().saveWorkOrder({ items, customerId, description: 'QA service', scheduled: day })).toBe(true)
  const o = () => d().workOrders[0]
  const id = o().id
  const receipt = (n: number, ref: string) => ({
    amountMinor: String(us(n)),
    method: 'pix' as const,
    date: day,
    reference: ref,
  })
  expect(
    api().submitReceipt({
      kind: 'advance',
      id,
      expected: String(us(380)),
      approve: true,
      operationId: 'advance-qa',
      receipt: receipt(100, 'qa-deposit'),
    }).ok,
  ).toBe(true)
  expect(api().moveWorkOrder(id, 'in_progress')).toBe(true)
  const command = (action: import('../src/lib/service-costs').CostAction) =>
    api().manageOrder({
      orderId: id,
      orgId: d().ledger.orgId,
      currency: o().currency,
      action,
      revision: o().costing?.audit.length ?? 0,
    })
  const draft = {
    id: 'cost-id-transport',
    actual: true,
    date: day,
    due: day,
    quantity: '1',
    unit: '5',
    category: 'transport' as const,
    source: 'expense' as const,
    reference: 'EX-QA',
    description: 'Workshop travel',
  }
  expect(command({ kind: 'save', draft })).toBeNull()
  expect(command({ kind: 'post', id: draft.id })).toBeNull()
  expect(api().moveWorkOrder(id, 'completed')).toBe(true)
  expect(command({ kind: 'review' })).toBeNull()
  const before = JSON.stringify(o().items)
  const terms = {
    expectedAdvance: String(us(100)),
    receipt: receipt(40, 'qa-pos'),
    installments: [{ amountMinor: String(us(250)), dueDate: day }],
  }
  const input = { ...sale, workOrderId: id, items, terms, delivery: delivery({ reference: 'OUT-QA' }) }
  expect(api().recordSale(input).ok).toBe(true)
  expect(api().recordSale({ ...input, intentId: 'new-attempt' }).ok).toBe(false)
  expect(JSON.stringify(o().items)).toBe(before)
  expect(o().total).toBe(380)
  expect(net('revenue_services')).toBe(-us(300))
  expect(net('revenue_sales')).toBe(-us(80))
  expect(net('revenue_other')).toBe(-us(10))
  expect(net('expense_freight')).toBe(us(12))
  expect(net('customer_advance')).toBe(0n)
  const view = () => servicePerformance(d(), o())
  expect(view()).toMatchObject({
    due: us(250),
    cashIn: us(140),
    product: us(80),
    consolidated: { shipping: us(10), delivery: us(7), revenue: us(390), actual: us(82), profit: us(308) },
  })
  const final = {
    kind: 'receivable' as const,
    id: d().sales[0].accountId!,
    operationId: 'qa-final',
    expected: String(us(250)),
    receipt: receipt(250, 'qa-final'),
  }
  expect(api().submitReceipt(final).ok).toBe(true)
  expect(api().submitReceipt(final)).toMatchObject({ ok: true, replayed: true })
  api().settleAccount(d().sales[0].delivery!.billId!)
  expect(view()).toMatchObject({ due: 0n, flow: us(383), consolidated: { profit: us(308) } })
  const restored = restore(d())
  expect(servicePerformance(restored, restored.workOrders[0]).consolidated).toEqual(view().consolidated)
  balanced()
})
test('invalid charges, unknown role, bad reference, wrong currency and failed ledger are atomic', () => {
  const { api, sale, po, d } = fixture(5)
  const snap = JSON.stringify(d())
  for (const change of [
    { amount: '-1' },
    { amount: '1e-6' },
    { amount: '90.0000001' },
    { currency: 'BRL' },
    { provider: 'carrier', carrierId: 'invalid' },
    { payment: 'partial', paid: '30' },
    { payment: 'partial', paid: '0' },
    { payment: 'existing', existingId: 'missing' },
    { due: 'bad' },
  ] as Partial<FreightInput>[]) {
    expect(api().recordPurchase({ ...po, freight: freight(change) })).toBe(false)
    expect(api().recordSale({ ...sale, delivery: delivery(change) }).ok).toBe(false)
  }
  expect(api().recordPurchase({ ...po, freight: freight({ treatment: 'pending' }) })).toBe(false)
  for (const change of [
    { mode: 'free' },
    { mode: 'included' },
    { role: 'agent' },
    { role: 'pending' },
    { charge: '-9' },
    { charge: 'bad' },
    { charge: '0' },
  ] as Partial<FreightInput>[]) {
    expect(api().recordSale({ ...sale, delivery: delivery(change) }).ok).toBe(false)
  }
  expect(JSON.stringify(d())).toBe(snap)
  d().ledger.flags.adapters.payables = false
  const stopped = JSON.stringify(d())
  expect(api().recordSale({ ...sale, delivery: delivery() }).ok).toBe(false)
  expect(api().recordPurchase({ ...po, freight: freight() })).toBe(false)
  expect(JSON.stringify(d())).toBe(stopped)
})
test('one existing carrier bill can support one sale without re-posting', () => {
  const { api, d, net, sale, balanced } = fixture(4)
  const id = api().addAccount({
    description: 'QA freight',
    category: 'Logística',
    contactName: 'QA carrier',
    amount: 7,
    kind: 'payable',
    dueDate: day,
    currency: 'USDC',
    environment: 'mainnet',
  })
  const x = delivery({ payment: 'existing', existingId: id })
  expect(net('expense_freight')).toBe(us(7))
  expect(api().recordSale({ ...sale, delivery: x }).ok).toBe(true)
  const saved = JSON.stringify(d())
  expect(api().recordSale({ ...sale, intentId: 'try-again', delivery: { ...x, id: 'attempt-2' } }).ok).toBe(false)
  expect(JSON.stringify(d())).toBe(saved)
  expect(d().accounts).toHaveLength(2)
  expect(kpis(d()).profit).toBe(23)
  api().settleAccount(id)
  expect(kpis(d()).profit).toBe(23)
  expect(net('expense_freight')).toBe(us(7))
  balanced()
})
test('registered carrier, partial initial admin payout and installments', () => {
  const { api, d, net, po } = fixture()
  const created = api().createCarrier({
    name: 'QA transport',
    countries: [],
    methods: [],
    contactName: '',
    email: '',
    phone: '',
    trackingUrlTemplate: '',
    serviceLevels: [],
    active: true,
  })
  if (!created.ok) throw Error(created.errors.join(','))
  const x = freight({
    provider: 'carrier',
    carrierId: created.value.id,
    payment: 'partial',
    paid: '5',
    count: 3,
    reference: 'QA-INV',
  })
  expect(api().recordPurchase({ ...po, freight: x })).toBe(true)
  const bill = d().accounts[1]
  expect(bill.installments?.map((i) => i.amountMinor)).toEqual(['8333334', '8333333', '8333333'])
  expect(net('cash')).toBe(-us(5))
  expect(d().shipments[0].carrierId).toBe(created.value.id)
  expect(d().shipments[0].freight?.postedAccountId).toBe(bill.id)
  expect(api().recordPurchase({ ...po, intentId: 'next', freight: { ...x, id: 'retry' } })).toBe(false)
  expect(d().products[0].stock).toBe(10)
})
test('credited delivery can be canceled before dispatch, carrier expenses and paid records require reconciliation', () => {
  const { api, d, sale, net } = fixture(2)
  expect(api().recordSale({ ...sale, delivery: delivery({ amount: '0' }) }).ok).toBe(true)
  const s = d().sales[0]
  api().cancelSale(s.id)
  expect(d().shipments[0].status).toBe('cancelled')
  expect(d().products[0].stock).toBe(2)
  expect(net('revenue_other')).toBe(0n)
  expect(net('cogs')).toBe(0n)
  expect(
    api().recordSale({
      ...sale,
      method: 'pix',
      intentId: 'qa-b',
      delivery: delivery({ id: 'qa-b', payment: 'paid' }),
    }).ok,
  ).toBe(true)
  const saved = JSON.stringify(d())
  api().cancelSale(d().sales[0].id)
  expect(JSON.stringify(d())).toBe(saved)
})
test('unknown own delivery keeps direct result pending, no fake payable', async () => {
  const { sale, api, d } = fixture(1)
  const { saleDirect } = await import('../src/lib/trade-freight')
  expect(
    api().recordSale({ ...sale, delivery: delivery({ provider: 'own', amount: '0', unknown: true }) }).ok,
  ).toBe(true)
  expect(saleDirect(d(), d().sales[0])).toBeNull()
  expect(d().accounts).toHaveLength(1)
})
test('legacy supplier orders and sale survive upgrade, no freight assigned', () => {
  const { api, d, po, sale, productId } = fixture()
  expect(api().recordPurchase({ ...po, intentId: 'old-a', items: [{ productId, cost: 75, qty: 10 }] })).toBe(true)
  expect(api().recordPurchase({ ...po, intentId: 'old-b' })).toBe(true)
  expect(api().recordSale(sale).ok).toBe(true)
  const history = JSON.stringify([d().purchases, d().sales, d().ledger.journal])
  expect(api().recordPurchase({ ...po, freight: freight() })).toBe(true)
  const copy = restore(d())
  expect(copy.purchases.slice(1).map((p) => [p.id, p.total, p.inbound])).toEqual([
    ['PUR-0002', 700, undefined],
    ['PUR-0001', 750, undefined],
  ])
  expect(
    JSON.stringify([
      copy.purchases.slice(1),
      copy.sales,
      copy.ledger.journal.filter(
        (j) => !j.idempotencyKey.includes('PUR-0003') && !j.idempotencyKey.includes('freight-'),
      ),
    ]),
  ).toBe(history)
})

test('pending carrier charge blocks posting, later freight-only invoice before receipt is auditable and unique', () => {
  const { api, d, po, net, balanced } = fixture()
  const draft = freight({
    deferred: true,
    treatment: 'pending',
    payment: undefined,
    amount: '22',
    reference: 'estimate',
  })
  expect(api().recordPurchase({ ...po, freight: draft })).toBe(false)
  expect(api().recordPurchase({ ...po, awaitReceipt: true, freight: draft })).toBe(true)
  const p = d().purchases[0],
    s = d().shipments[0]
  expect(d().accounts.map((a) => a.amount)).toEqual([700])
  expect(d().moves).toHaveLength(0)
  const input = { notes: 'Received', lines: [{ itemId: s.items[0].id, receivedQty: 10, damagedQty: 0 }] }
  expect(api().receiveShipmentGoods(s.id, input)).toEqual({ ok: false, errors: ['freight_review'] })
  const initial = JSON.stringify(d())
  expect(api().confirmInbound(p.id, freight({ id: 'wrong' }))).toBe(false)
  expect(api().confirmInbound(p.id, freight({ provider: 'supplier' }))).toBe(false)
  expect(JSON.stringify(d())).toBe(initial)
  const invoice = freight({ reference: 'carrier-new' })
  expect(api().confirmInbound(p.id, invoice)).toBe(true)
  expect(api().confirmInbound(p.id, invoice)).toBe(false)
  expect(d().purchases[0].inbound?.review?.proposal.amount).toBe('22')
  expect(d().shipments).toHaveLength(1)
  expect(d().shipments[0].id).toBe(s.id)
  expect(d().moves).toHaveLength(0)
  expect(net('freight_transit')).toBe(us(30))
  expect(api().receiveShipmentGoods(s.id, input).ok).toBe(true)
  expect(d().products[0].cost).toBe(73)
  expect(net('inventory')).toBe(us(730))
  expect(net('freight_transit')).toBe(0n)
  expect(net('expense_freight')).toBe(0n)
  expect(api().confirmInbound(p.id, freight({ amount: '99' }))).toBe(false)
  expect(d().accounts.map((a) => a.amount)).toEqual([700, 30])
  balanced()
})

test('reject altered freight evidence in a backup without touching the live state', () => {
  const { d, api, sale, po } = fixture()
  expect(api().recordPurchase({ ...po, freight: freight() })).toBe(true)
  expect(api().recordSale({ ...sale, delivery: delivery() }).ok).toBe(true)
  const snapshot = JSON.stringify(d())
  const restored = restore(d())
  expect(restored.sales[0].delivery).toEqual(JSON.parse(snapshot).sales[0].delivery)
  for (const tamper of [
    (r: AppData) => {
      r.sales[0].delivery!.charge = '1'
    },
    (r: AppData) => {
      r.sales[0].delivery!.org = 'foreign'
    },
    (r: AppData) => {
      r.sales[0].delivery!.billId = r.purchases[0].inbound!.billId
    },
    (r: AppData) => {
      r.purchases[0].inbound!.shares![0].freight = '999'
    },
    (r: AppData) => {
      r.purchases[0].inbound!.terms.currency = 'BRL'
    },
    (r: AppData) => {
      r.purchases[0].inbound!.cost = 'bad'
    },
  ]) {
    const r = JSON.parse(snapshot)
    tamper(r)
    expect(parseBackup(JSON.stringify(r)).ok).toBe(false)
    expect(JSON.stringify(d())).toBe(snapshot)
  }
})
test('two SKUs and receipt lots use original weights and do not lose the sixth decimal', () => {
  const { api, d, po, net, productId, balanced } = fixture()
  const other = api().addProduct({
    name: 'Tube QA',
    sku: 'Tube',
    category: 'Accessory',
    unit: 'un',
    stock: 0,
    cost: 5,
    minStock: 0,
    price: 15,
  })
  const items = [
    { productId, qty: 3, cost: 70 },
    { productId: other, qty: 2, cost: 5 },
  ]
  expect(
    api().recordPurchase({
      ...po,
      items,
      awaitReceipt: true,
      freight: freight({ amount: '1.000001', allocation: 'weight', bases: ['2', '1'] }),
    }),
  ).toBe(true)
  const s = d().shipments[0]
  for (const [i, q] of [
    [0, 1],
    [1, 2],
  ]) {
    const input = {
      operationId: 'qa-gr-' + i,
      previousReceiptId: d().receipts[0]?.id ?? null,
      notes: 'partial',
      lines: s.items.map((it) => ({
        itemId: it.id,
        receivedQty: it.productId === productId ? q : 1,
        damagedQty: 0,
      })),
    }
    expect(api().receiveShipmentGoods(s.id, input).ok).toBe(true)
    expect(api().receiveShipmentGoods(s.id, input).ok).toBe(false)
  }
  expect(net('freight_transit')).toBe(0n)
  expect(net('inventory')).toBe(221000001n)
  expect(d().moves.reduce((n, m) => n + BigInt(m.costAddedMinor!), 0n)).toBe(1000001n)
  expect(d().receipts.reduce((n, r) => n + BigInt(r.landedMinor!), 0n)).toBe(221000001n)
  expect(
    d()
      .products.map((p) => p.stock)
      .sort(),
  ).toEqual([2, 3])
  expect(restore(d()).receipts).toHaveLength(2)
  balanced()
})
for (const method of ['pix', 'dinheiro', 'cartao', 'usdc', 'prazo'] as const)
  test('single invoice and unchanged COGS via ' + method, () => {
    const { api, d, sale, net, balanced } = fixture(4)
    const input = { ...sale, method, delivery: delivery({ charge: '9.999999', payment: 'paid' }) }
    expect(api().recordSale(input).ok).toBe(true)
    const ar = method === 'prazo' || method === 'usdc'
    expect(d().accounts.filter((a) => a.kind === 'receivable')).toHaveLength(ar ? 1 : 0)
    expect(net('receivable')).toBe(ar ? 99999999n : 0n)
    expect(net('cash')).toBe(ar ? -us(7) : 92999999n)
    expect(net('revenue_sales')).toBe(-us(90))
    expect(net('revenue_other')).toBe(-9999999n)
    expect(net('cogs')).toBe(us(70))
    expect(d().treasuryOps).toHaveLength(0)
    expect(d().requests).toHaveLength(0)
    expect(d().sales[0].total).toBe(99.999999)
    expect(api().recordSale({ ...input, intentId: 'another' }).ok).toBe(false)
    expect(d().sales).toHaveLength(1)
    balanced()
  })
