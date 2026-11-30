import { describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

try {
  GlobalRegistrator.register()
} catch {
  // já registrado
}

const { emptyData } = await import('../src/lib/store')
const { emptyLedger, postEvent } = await import('../src/lib/accounting/engine')
const { fromNumber } = await import('../src/lib/accounting/money')
const { planReconciliation, applyReconciliation } = await import('../src/lib/accounting/reconcile-missing')
import type { Account, AppData, PurchaseRef, Sale } from '../src/lib/types'

const NOW = '2026-11-22T10:00:00.000Z'
const ctx = { now: NOW, actor: { id: 'Dono', kind: 'user' as const } }

const sale = (over: Partial<Sale> = {}): Sale => ({ id: 's1', date: '2026-11-20', customerName: 'Ana', items: [], total: 100, cogs: 40, method: 'pix', ...over })

const cashEntry = (id = 'e1', sourceId = 's1') => ({ id, date: '2026-11-20', type: 'in' as const, category: 'Vendas', description: 'Venda', amount: 100, sourceKind: 'sale' as const, sourceId, environment: 'mainnet' as const })

/** Posta a obrigação (payable/receivable.created) para que a liquidação seja `ready`. */
function postObligation(ledger: ReturnType<typeof emptyLedger>, a: Account): ReturnType<typeof emptyLedger> {
  const cur = a.currency ?? 'USDC'
  const minor = fromNumber(a.amount, cur)
  return postEvent(
    ledger,
    {
      orgId: ledger.orgId,
      idempotencyKey: `account:${a.id}:created:r0`,
      type: a.kind === 'payable' ? 'payable.created' : 'receivable.created',
      source: { module: a.kind === 'payable' ? 'payables' : 'receivables', recordId: a.id },
      occurredAt: NOW,
      accountingDate: '2026-11-20',
      currency: cur,
      amountMinor: minor?.toString() ?? '0',
      payload: { accountId: a.id, category: a.category, description: a.description, revision: 0 },
      confirmation: 'confirmed',
      environment: 'mainnet',
    },
    ctx,
  ).ledger
}

const settledAccount = (over: Partial<Account> = {}): Account => ({
  id: 'a1',
  kind: 'payable',
  description: 'Aluguel',
  contactName: 'Imob',
  amount: 500,
  dueDate: '2026-12-01',
  category: 'Aluguel',
  status: 'paid',
  source: 'manual',
  currency: 'USDC',
  paidAt: '2026-11-21',
  settlements: [{ id: 'st1', sequence: 1, amount: 500, date: '2026-11-21' }],
  ...over,
})

describe('RECONCILIATION 1.0 — detecção (dry-run)', () => {
  test('venda sem sale.recorded é detectada como ready', () => {
    const d: AppData = { ...emptyData(), sales: [sale()], entries: [cashEntry()] }
    const plan = planReconciliation(d)
    const item = plan.find((i) => i.kind === 'sale')!
    expect(item).toBeTruthy()
    expect(item.status).toBe('ready')
    expect(item.drafts).toHaveLength(1)
  })

  test('venda já postada é ignorada', () => {
    const base: AppData = { ...emptyData(), sales: [sale()], entries: [cashEntry()] }
    const ledger = postEvent(base.ledger, { orgId: 'local', idempotencyKey: 'sale:s1:recorded', type: 'sale.recorded', source: { module: 'sales', recordId: 's1' }, occurredAt: NOW, accountingDate: '2026-11-20', currency: 'USDC', amountMinor: '100000000', payload: { paidNow: true, settleIn: 'cash', cogsMinor: '40000000' }, confirmation: 'confirmed' }, ctx).ledger
    const plan = planReconciliation({ ...base, ledger })
    const item = plan.find((i) => i.kind === 'sale')!
    expect(item.status).toBe('posted')
  })

  test('compra sem purchase.recorded é detectada', () => {
    const purchase: PurchaseRef = { id: 'PUR-0001', date: '2026-11-20', supplierName: 'Forn', items: [{ productId: 'p1', name: 'Café', sku: '', qty: 10, cost: 5 }], total: 50, stockPosted: true, createdAt: NOW }
    const account: Account = { id: 'ap1', kind: 'payable', description: 'Compra de mercadorias - Forn', contactName: 'Forn', amount: 50, dueDate: '2026-12-20', category: 'Compra de mercadorias', status: 'open', source: 'purchase', sourceId: 'PUR-0001', currency: 'USDC' }
    const d: AppData = { ...emptyData(), purchases: [purchase], accounts: [account] }
    const plan = planReconciliation(d)
    const item = plan.find((i) => i.kind === 'purchase')!
    expect(item).toBeTruthy()
    expect(item.status).toBe('ready')
  })

  test('liquidação sem obrigação no razão fica requires_review', () => {
    const d: AppData = { ...emptyData(), accounts: [settledAccount()] }
    const plan = planReconciliation(d)
    const item = plan.find((i) => i.kind === 'settlement')!
    expect(item.status).toBe('requires_review')
    expect(item.reason).toBe('obligation_missing')
  })

  test('liquidação com obrigação postada é ready', () => {
    const acc = settledAccount()
    const ledger = postObligation(emptyLedger(), acc)
    const d: AppData = { ...emptyData(), accounts: [acc], ledger }
    const plan = planReconciliation(d)
    const item = plan.find((i) => i.kind === 'settlement')!
    expect(item.status).toBe('ready')
    expect(item.drafts).toHaveLength(1)
  })
})

describe('RECONCILIATION 1.0 — aplicação segura e idempotente', () => {
  test('aplica venda e compra; reprocessar não duplica', () => {
    const purchase: PurchaseRef = { id: 'PUR-0001', date: '2026-11-20', supplierName: 'Forn', items: [{ productId: 'p1', name: 'Café', sku: '', qty: 10, cost: 5 }], total: 50, stockPosted: true, createdAt: NOW }
    const account: Account = { id: 'ap1', kind: 'payable', description: 'Compra de mercadorias - Forn', contactName: 'Forn', amount: 50, dueDate: '2026-12-20', category: 'Compra de mercadorias', status: 'open', source: 'purchase', sourceId: 'PUR-0001', currency: 'USDC' }
    const d: AppData = { ...emptyData(), sales: [sale()], entries: [cashEntry()], purchases: [purchase], accounts: [account] }
    const plan = planReconciliation(d).filter((i) => i.status === 'ready')

    const out = applyReconciliation(d.ledger, plan, ctx)
    expect(out.posted).toBe(2) // venda + compra

    const again = applyReconciliation(out.ledger, plan, ctx)
    expect(again.posted).toBe(0)
    expect(again.duplicates).toBe(2)

    const ledger = out.ledger
    expect(ledger.events.some((e) => e.idempotencyKey === 'sale:s1:recorded' && e.status === 'posted')).toBe(true)
    expect(ledger.events.some((e) => e.idempotencyKey === 'purchase:PUR-0001:recorded' && e.status === 'posted')).toBe(true)
  })

  test('aplica liquidação com obrigação; itens requires_review não são gravados', () => {
    const acc = settledAccount()
    const ledger = postObligation(emptyLedger(), acc)
    const d: AppData = { ...emptyData(), accounts: [acc], ledger }
    const plan = planReconciliation(d)
    const out = applyReconciliation(d.ledger, plan, ctx)
    expect(out.posted).toBe(1) // apenas a liquidação ready
    expect(out.ledger.events.some((e) => e.idempotencyKey === `account:${acc.id}:settle:1` && e.status === 'posted')).toBe(true)
  })

  test('não altera dados de negócio (apenas o razão)', () => {
    const d: AppData = { ...emptyData(), sales: [sale()], entries: [cashEntry()] }
    const plan = planReconciliation(d)
    const before = JSON.stringify({ sales: d.sales, entries: d.entries, purchases: d.purchases, accounts: d.accounts })
    applyReconciliation(d.ledger, plan, ctx)
    expect(JSON.stringify({ sales: d.sales, entries: d.entries, purchases: d.purchases, accounts: d.accounts })).toBe(before)
  })
})
