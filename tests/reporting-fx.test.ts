import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { CurrencyCode, Sale } from '../src/lib/types'
import type { StoredFxRate } from '../src/lib/accounting/types'
GlobalRegistrator.register()
const { emptyData } = await import('../src/lib/store')
const { reportingContext, displayProjection } = await import('../src/lib/reporting-fx')
const { kpisForEnvironment } = await import('../src/lib/selectors')
const { parseBackup } = await import('../src/lib/backup')
const { snapshotReport } = await import('../src/lib/business-snapshot')
const { currentScope } = await import('../src/lib/ai-profile')
const { scopes } = await import('../src/lib/ai-contract')
const day = '2026-04-30'
const period = { from: day, to: day, label: 'fixture' }
function quote(overrides: Partial<StoredFxRate> = {}): StoredFxRate {
  return {
    id: 'fx-fixture',
    from: 'USDC',
    to: 'BRL',
    rate: '5',
    source: 'Documented fixture',
    at: day,
    recordedBy: { id: 'fixture', kind: 'user' },
    ...overrides,
  }
}
function sale(id: string, currency?: CurrencyCode): Sale {
  return {
    id,
    currency,
    date: day,
    total: 10,
    cogs: 1,
    method: 'prazo',
    items: [],
    customerName: 'fixture',
    environment: 'mainnet',
  }
}
function fixture() {
  const d = emptyData()
  d.ledger.orgId = 'fixture-org'
  d.settings.currency = 'BRL'
  d.settings.accountingTimeZone = 'America/Sao_Paulo'
  d.settings.usdcRate = 99
  d.sales = [sale('foreign', 'USDC'), sale('domestic', 'BRL')]
  return d
}
test('Same currency and missing FX keep complete, partial and original amounts distinct', () => {
  const d = fixture()
  const p = kpisForEnvironment(d, 'mainnet', period).projections.revenue
  expect(p.completeMinor).toBeNull()
  expect(p.partialMinor).toBe(1000n)
  expect(displayProjection(p)).toBeNaN()
  expect(p.breakdown).toEqual({ USDC: 10000000n, BRL: 1000n })
  expect(p.lines[0]).toMatchObject({ id: 'foreign', issue: 'missing_rate', minor: 10000000n })
  expect(p.lines[1]).toMatchObject({ id: 'domestic', converted: 1000n })
  for (const tool of ['sales', 'intelligence', 'executive'] as const) {
    const workspace = currentScope(d)
    const q = {
      version: 1 as const,
      id: 'fixture',
      agent: 'template:' + tool,
      tool,
      org: d.ledger.orgId,
      workspace,
      currency: d.settings.currency,
      from: day,
      to: day,
    }
    const run = () => snapshotReport(d, q, workspace, scopes[tool]).rows.find((r) => r.key === 'revenue')
    expect(run()).toMatchObject({ quality: 'incomplete', value: null, currency: 'BRL' })
    d.ledger.fxRates.push(quote())
    expect(run()).toMatchObject({
      quality: 'available',
      value: '6000',
      refs: expect.arrayContaining(['fx-fixture', 'foreign', 'domestic']),
    })
    d.ledger.fxRates = []
  }
})
test('Invalid, ambiguous, inverse, cross-currency and future evidence never supplies a rate', () => {
  const d = fixture()
  const line = () => kpisForEnvironment(d, 'mainnet', period).projections.revenue.lines[0]
  for (const rate of ['0', '-5', 'NaN', '0/0', '']) {
    d.ledger.fxRates = [quote({ rate })]
    expect(line()?.issue).toBe('invalid_rate')
  }
  d.ledger.fxRates = [quote({ at: 'invalid' })]
  expect(line()?.issue).toBe('invalid_rate')
  d.ledger.fxRates = [quote(), quote({ id: 'other', rate: '7' })]
  expect(line()?.issue).toBe('invalid_rate')
  d.ledger.fxRates = [
    quote({ from: 'BRL', to: 'USDC', rate: '0.2' }),
    quote({ from: 'USD' }),
    quote({ at: '2026-05-01' }),
  ]
  expect(line()?.issue).toBe('missing_rate')
})
test('Business-day effective dates, latest applicable quote and documented source survive backup restoration', () => {
  const d = fixture()
  d.ledger.fxRates = [
    quote({ at: '2026-04-01', rate: '3' }),
    quote({ at: '2026-05-01T01:00:00Z', id: 'month-end' }),
    quote({ at: '2026-05-01T04:00:00Z', rate: '99' }),
  ]
  const before = JSON.stringify(d)
  const read = (data: typeof d) => kpisForEnvironment(data, 'mainnet', period).projections.revenue
  for (let i = 0; i < 2; i++) {
    expect(read(d).completeMinor).toBe(6000n)
    expect(read(d).lines[0]?.rate?.id).toBe('month-end')
  }
  const restored = parseBackup(JSON.stringify({ app: 'global-business-os', version: 1, data: d }))
  expect(restored.ok).toBe(true)
  if (!restored.ok) throw Error('invalid backup')
  expect(read(restored.data)).toEqual(read(d))
  expect(JSON.stringify(d)).toBe(before)
})
test('Signed amounts, half-away rounding, six decimals and large atomic amounts retain exact precision', () => {
  const d = fixture()
  d.settings.currency = 'USDC'
  d.ledger.fxRates = [quote({ from: 'EUR', to: 'USDC', rate: '0.00005' })]
  const ctx = reportingContext(d)
  const read = (currency: CurrencyCode, n: bigint) => ctx.convert('ref', day, { currency, refs: ['ref'] }, n)
  expect(read('EUR', 1n).converted).toBe(1n)
  expect(read('EUR', -1n).converted).toBe(-1n)
  expect(read('USD', 1n).issue).toBe('missing_rate')
  expect(read('USDC', 90071992547409931234567n).converted).toBe(90071992547409931234567n)
})
test('Changing reporting currency, legacy provenance, scope, cancellation and period boundaries', () => {
  const d = fixture()
  d.sales.push(
    { ...sale('prior', 'EUR'), date: '2026-04-29' },
    { ...sale('next', 'EUR'), date: '2026-05-01' },
    { ...sale('void', 'EUR'), canceledAt: day },
    { ...sale('other-env', 'EUR'), environment: 'unassigned' },
    sale('legacy'),
  )
  d.settings.currency = 'USD'
  d.ledger.fxRates = [quote({ from: 'BRL', to: 'USD', rate: '0.2' })]
  const read = () => kpisForEnvironment(d, 'mainnet', period).projections.revenue
  expect(read().lines.map((l) => [l.id, l.issue])).toEqual([
    ['foreign', 'missing_rate'],
    ['domestic', undefined],
    ['legacy', 'unknown_currency'],
  ])
  d.settings.currency = 'BRL'
  expect(read().lines[2]?.issue).toBe('unknown_currency')
  const other = fixture()
  other.ledger.orgId = 'other-org'
  const workspace = currentScope(other)
  expect(() =>
    snapshotReport(
      d,
      {
        version: 1,
        id: 'fixture',
        agent: 'template:sales',
        tool: 'sales',
        org: 'other-org',
        workspace,
        currency: 'BRL',
        from: day,
        to: day,
      },
      workspace,
      scopes.sales,
    ),
  ).toThrow('forbidden')
})

test('Conflicting linked evidence is unresolved and an unrelated wallet environment cannot supply the currency', () => {
  const d = fixture()
  const legacy = sale('legacy')
  d.sales = [legacy]
  d.accounts = [
    {
      id: 'invoice',
      kind: 'receivable',
      source: 'sale',
      sourceId: 'legacy',
      currency: 'USDC',
      environment: 'unassigned',
      contactName: 'fixture',
      category: 'Vendas',
      description: 'fixture',
      dueDate: day,
      amount: 10,
      status: 'open',
    },
  ]
  const source = () => reportingContext(d).saleSource(legacy)
  expect(source().currency).toBeNull()
  d.accounts[0]!.environment = 'mainnet'
  expect(source()).toMatchObject({ currency: 'USDC', refs: ['invoice'] })
  legacy.currency = 'EUR'
  const row = kpisForEnvironment(d, 'mainnet', period).projections.revenue
  expect(row.completeMinor).toBeNull()
  expect(row.lines[0]?.issue).toBe('conflicting_currency')
})
