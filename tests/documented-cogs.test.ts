import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
GlobalRegistrator.register()
const { hydrateStore, storeCommands } = await import('../src/lib/store')
const { documentSaleCosts } = await import('../src/lib/accounting/documented-cogs')
const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
const { stockValue, kpis } = await import('../src/lib/selectors')
const { closePeriod, reverseEntry } = await import('../src/lib/accounting/engine')
const { parseBackup } = await import('../src/lib/backup')
const ctx = { now: new Date().toISOString(), actor: { kind: 'user' as const, id: 'synthetic-reviewer' } }

function fixture() {
  const original = hydrateStore(null)
  const ref = { current: original }
  const store = storeCommands(
    original,
    ref,
    (next) => {
      ref.current = next
    },
    () => Promise.resolve(undefined),
    () => {},
  )
  const known = store.addProduct({
    sku: 'D',
    name: 'Documented',
    unit: 'ea',
    cost: 0.1,
    price: 1,
    stock: 20,
    minStock: 0,
    category: 'test',
  })
  ref.current = {
    ...ref.current,
    products: [
      ...ref.current.products,
      { ...ref.current.products[0], id: 'legacy', unit: 'kg', saleByWeight: true, costCurrency: null },
    ],
  }
  const sold = store.recordSale({
    method: 'prazo',
    intentId: 'mixed',
    items: [
      { productId: 'legacy', qty: 0.125, price: 2 },
      { productId: known, qty: 2, price: 1 },
    ],
  })
  if (!sold.ok) throw Error('fixture sale failed')
  const sale = ref.current.sales[0]
  const review = {
    saleId: sale.id,
    accountingDate: sale.date,
    reason: 'Original cost documentation',
    evidence: [
      {
        productId: 'legacy',
        quantity: 0.125,
        currency: 'USDC' as const,
        unitCost: '0.08',
        document: 'Supplier invoice 1',
      },
    ],
  }
  return { data: ref.current, sale, review, store, ref }
}

test('documented mixed and fractional COGS posts once, preserves prior entries and physical quantities, and cancels with reversal', () => {
  const { data, sale, review, store, ref } = fixture()
  const out = documentSaleCosts(data, review, ctx)!
  expect(out.data.sales[0].cogs).toBe(0.21)
  expect(out.data.sales[0].cogsStatus).toBeUndefined()
  expect(out.data.products).toBe(data.products)
  expect(out.data.moves).toBe(data.moves)
  expect(out.data.accounts).toBe(data.accounts)
  expect(out.data.entries).toBe(data.entries)
  expect(out.data.ledger.journal.slice(0, -1)).toEqual(data.ledger.journal)
  expect(out.data.ledger.journal.at(-1)?.lines.map((l) => [l.accountCode, l.side, l.amountMinor])).toEqual([
    ['5000', 'debit', '210000'],
    ['1200', 'credit', '210000'],
  ])
  expect(buildReconciliation(out.data).find((r) => r.key === 'sale:' + sale.id)?.state).toBe('matched')
  expect(reverseEntry(out.data.ledger, out.entryId, 'standalone reversal', ctx).ok).toBe(false)
  expect(stockValue(out.data)).toBeNaN()
  expect(kpis(out.data, { from: sale.date, to: sale.date, label: 'fixture' }).cogs).toBe(0.21)
  expect(documentSaleCosts(out.data, review, ctx)?.data).toBe(out.data)
  expect(documentSaleCosts(out.data, { ...review, reason: 'different instruction' }, ctx)).toBeUndefined()
  const restored = parseBackup(JSON.stringify({ app: 'global-business-os', data: out.data }))
  expect(restored.ok && documentSaleCosts(restored.data, review, ctx)?.entryId).toBe(out.entryId)
  ref.current = out.data
  store.cancelSale(sale.id)
  expect(ref.current.sales[0].canceledAt).toBeTruthy()
  expect(ref.current.ledger.journal.some((j) => j.reversalOf === out.entryId)).toBe(true)
  expect(documentSaleCosts(ref.current, review, ctx)).toBeUndefined()
})

test('missing evidence, wrong quantity, FX, closed periods, returns and read-only reviewers leave COGS unresolved', () => {
  const { data, sale, review } = fixture()
  const row = review.evidence[0]
  for (const evidence of [
    [{ ...row, quantity: 2 }],
    [{ ...row, document: '' }],
    [{ ...row, currency: 'EUR' as const }],
    [],
  ]) {
    expect(documentSaleCosts(data, { ...review, evidence }, ctx)).toBeUndefined()
  }
  expect(documentSaleCosts(data, review, { ...ctx, actor: { ...ctx.actor, role: 'auditor' } })).toBeUndefined()
  const closed = closePeriod(data.ledger, sale.date.slice(0, 7), 'mainnet', ctx)
  expect(closed.ok).toBe(true)
  expect(documentSaleCosts({ ...data, ledger: closed.ledger }, review, ctx)).toBeUndefined()
  expect(
    documentSaleCosts(
      { ...data, returns: [{ saleId: sale.id, status: 'requested' } as (typeof data.returns)[number]] },
      review,
      ctx,
    ),
  ).toBeUndefined()
  expect(data.sales[0].cogsStatus).toBe('pending_review')
})

test('original sale date selects documented FX and retains the immutable rate reference', () => {
  const { data, review, sale } = fixture()
  const rate = {
    id: 'FX-original',
    from: 'EUR' as const,
    to: 'USDC' as const,
    rate: '2',
    source: 'Synthetic rate document',
    at: sale.date + 'T00:00:00Z',
  }
  const later = { ...rate, id: 'FX-later', at: '2099-01-01T00:00:00Z', rate: '1' }
  const doc = { ...review, evidence: [{ ...review.evidence[0], currency: 'EUR' as const }] }
  const out = documentSaleCosts({ ...data, ledger: { ...data.ledger, fxRates: [rate, later] } }, doc, ctx)!
  expect(out.data.sales[0].cogs).toBe(0.22)
  expect(out.data.sales[0].items.find((i) => i.productId === 'legacy')?.costFxId).toBe('FX-original')
  const event = out.data.ledger.events.find((e) => e.journalEntryId === out.entryId)!
  expect(JSON.parse(String(event.payload.fxEvidence))).toEqual([rate])
})

test('a documented zero-cost sale closes its review with an audit record and no fictitious journal', () => {
  const { data, review, sale } = fixture()
  const zero = { ...sale, items: sale.items.filter((i) => i.costPending) }
  // Use an actual isolated zero-cost sale so the posted revenue and basket still agree.
  const ref = {
    current: {
      ...data,
      sales: [] as typeof data.sales,
      accounts: [] as typeof data.accounts,
      ledger: hydrateStore(null).ledger,
    },
  }
  const store = storeCommands(
    ref.current,
    ref,
    (next) => {
      ref.current = next
    },
    () => Promise.resolve(undefined),
    () => {},
  )
  const result = store.recordSale({ items: [{ productId: 'legacy', qty: 0.125, price: 2 }], method: 'prazo' })
  expect(result.ok).toBe(true)
  const current = ref.current.sales[0]
  const doc = {
    ...review,
    saleId: current.id,
    evidence: [{ ...review.evidence[0], quantity: zero.items[0].qty, unitCost: '0.00' }],
  }
  const out = documentSaleCosts(ref.current, doc, ctx)!
  expect(out.data.ledger.journal).toBe(ref.current.ledger.journal)
  expect(out.data.ledger.audit.length).toBe(ref.current.ledger.audit.length + 1)
  expect(out.data.sales[0].cogsZeroReview?.reviewer).toBe(ctx.actor.id)
  expect(documentSaleCosts(out.data, doc, ctx)?.data).toBe(out.data)
})
