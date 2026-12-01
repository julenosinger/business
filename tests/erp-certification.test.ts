import { settleVerified } from './gateway-proof-fixture'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

try {
  GlobalRegistrator.register()
} catch {
  // já registrado
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { setNetwork } = await import('../src/lib/network')
const { kpisForEnvironment, monthPeriod } = await import('../src/lib/selectors')
const { trialBalance } = await import('../src/lib/accounting/engine')

let captured: Store | null = null
function Capture(): null {
  const store = useStore()
  React.useEffect(() => {
    captured = store
  })
  return null
}
function renderStore(): { store: () => Store; unmount: () => void } {
  captured = null
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  return {
    store: () => captured!,
    unmount: () => {
      React.act(() => root.unmount())
      container.remove()
      captured = null
    },
  }
}
function commit<T>(store: () => Store, op: (s: Store) => T): T {
  let out: T = undefined as unknown as T
  React.act(() => {
    out = op(store())
  })
  return out
}

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
})
afterEach(() => {
  localStorage.clear()
})

describe('ERP-CERTIFICATION 1.0 — fluxo integral de ponta a ponta', () => {
  test('compra (aguardar) → recebimento parcial/total → venda → liquidação → razão balanceado', () => {
    const { store, unmount } = renderStore()

    // 1. Produto
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))

    // 2. Compra com "Aguardar recebimento" (10 un @ 8, a prazo)
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', awaitReceipt: true, items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const purchaseId = store().data.purchases[0]!.id
    const shipment = store().data.shipments.find((s) => s.orderRef?.kind === 'purchase' && s.orderRef.id === purchaseId)!
    expect(shipment).toBeTruthy()
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(0) // ainda não recebeu
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded`)).toBe(false)

    // 3. Recebimento parcial (4 de 10)
    const r1 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: 4, damagedQty: 0 })), notes: 'Parcial' }))
    expect(r1.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(4)
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)

    // 4. Recebimento do restante (6 de 10)
    const r2 = commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: shipment.items.map((i) => ({ itemId: i.id, receivedQty: 6, damagedQty: 0 })), notes: '' }))
    expect(r2.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(10)
    // Custo médio ponderado: 10 un @ 8 → custo 8
    expect(store().data.products.find((p) => p.id === pid)!.cost).toBeCloseTo(8, 10)

    // 5. Venda à vista (2 un @ 8)
    const sale = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2, price: 8 }] }))
    expect(sale.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(8)
    if (!sale.ok) return
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `sale:${sale.saleId}:recorded` && e.status === 'posted')).toBe(true)

    // 6. Liquidação da conta a pagar da compra
    const payable = store().data.accounts.find((a) => a.kind === 'payable' && a.source === 'purchase')
    expect(payable).toBeTruthy()
    expect(payable!.status).toBe('open')
    commit(store, (s) => s.settleAccount(payable!.id))
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `account:${payable!.id}:settle:1` && e.status === 'posted')).toBe(true)

    // 7. Partida dobrada balanceada
    const tb = trialBalance(store().data.ledger)[0]
    expect(tb?.balanced).toBe(true)
    // Estoque físico coerente (10 - 2 = 8)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(8)
    unmount()
  })

  test('compra sem aguardar → estoque + custo + razão balanceado', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, dueDate: '2026-12-31', items: [{ productId: pid, qty: 10, cost: 8 }] }))
    const purchaseId = store().data.purchases[0]!.id
    const product = store().data.products.find((p) => p.id === pid)!
    expect(product.stock).toBe(10)
    expect(product.cost).toBeCloseTo(8, 10)
    expect(store().data.ledger.events.some((e) => e.idempotencyKey === `purchase:${purchaseId}:recorded` && e.status === 'posted')).toBe(true)

    // Liquida a conta a pagar e confere o balanço.
    const payable = store().data.accounts.find((a) => a.kind === 'payable' && a.source === 'purchase')!
    commit(store, (s) => s.settleAccount(payable.id))
    expect(trialBalance(store().data.ledger)[0]?.balanced).toBe(true)
    unmount()
  })

  test('venda e cancelamento restauram estoque e mantêm razão balanceado', () => {
    const { store, unmount } = renderStore()
    const pid = commit(store, (s) => s.addProduct({ sku: 'P1', name: 'Produto', category: 'Geral', unit: 'un', cost: 5, price: 8, stock: 20, minStock: 0 }))
    const sale = commit(store, (s) => s.recordSale({ method: 'pix', items: [{ productId: pid, qty: 2, price: 8 }] }))
    expect(sale.ok).toBe(true)
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(18)
    if (!sale.ok) return
    // Cancela a venda: estoque volta.
    commit(store, (s) => s.cancelSale(sale.saleId))
    expect(store().data.products.find((p) => p.id === pid)!.stock).toBe(20)
    expect(trialBalance(store().data.ledger)[0]?.balanced).toBe(true)
    unmount()
  })
})

describe('ERP 2.0.1A — reconhecimento financeiro no Store', () => {
  for (const opening of [false, true]) {
    test(`Arc Mainnet, reconhecimento antes e depois da evidência (abertura ${opening ? 100 : 0})`, () => {
      const { store, unmount } = renderStore()
      const s = () => store().data
      const balance = (code: string) => trialBalance(s().ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === code)?.balance ?? 0n
      const product = commit(store, (api) => api.addProduct({
        sku: 'ARC', name: 'Item', category: 'Geral', unit: 'un', cost: 0.5, price: 1, stock: opening ? 200 : 0, minStock: 0,
      }, opening))
      const extra = commit(store, (api) => api.addProduct({
        sku: 'B', name: 'Item B', category: 'Geral', unit: 'un', cost: 0, price: 1, stock: 0, minStock: 0,
      }))
      const openingMinor = opening ? 100_000_000n : 0n
      expect(balance('1200')).toBe(openingMinor)
      expect(balance('3900')).toBe(openingMinor)
      for (const [id, cost] of [[product, 0.5], [extra, 0.2]] as const) {
        expect(commit(store, (api) => api.recordPurchase({ paidNow: true, dueDate: '2026-12-31', items: [{ productId: id, qty: 1, cost }] }))).toBe(true)
      }
      const sale = commit(store, (api) => api.recordSale({ method: 'usdc', items: [{ productId: product, qty: 1, price: 1 }] }))
      expect(sale.ok).toBe(true)
      expect(balance('4000')).toBe(1_000_000n)
      expect(balance('5000')).toBe(500_000n)
      expect(balance('1100')).toBe(1_000_000n)
      expect(balance('2000')).toBe(700_000n)
      expect(balance('1010')).toBe(0n)
      expect(balance('1020')).toBe(0n)
      expect(balance('1200')).toBe(openingMinor + 200_000n)
      for (const [i, account] of s().accounts.entries()) {
        const hash = '0x' + String(i + 1).padStart(64, '0')
        const ref = 'https://explorer.example/tx/' + hash
        const beforeProof = s()
        commit(store, (api) => api.settleAccount(account.id, ref))
        const key = `account:${account.id}:settle:1`
        expect(s().ledger.events.find((e) => e.idempotencyKey === key)?.status).toBe('pending')
        const review = { itemKey: 'event:' + key, decision: 'confirmed' as const, note: 'Conciliado com comprovante institucional simulado', evidence: { txHash: hash } }
        expect(commit(store, (api) => api.reviewLedgerItem(review)).ok).toBe(false)
        expect(s().ledger.events.find((e) => e.idempotencyKey === key)?.status).toBe('pending')
        commit(store, (api) => api.importData(beforeProof))
        expect(commit(store, (api) => settleVerified(api, account, hash)).ok).toBe(true)
        expect(s().ledger.events.find((e) => e.idempotencyKey === key)?.status).toBe('posted')
        expect(commit(store, (api) => api.reviewLedgerItem(review)).ok).toBe(false)
      }
      expect(balance('1100')).toBe(0n)
      expect(balance('2000')).toBe(0n)
      expect(balance('1010')).toBe(0n)
      expect(balance('1020')).toBe(300_000n)
      expect(balance('4000') - balance('5000')).toBe(500_000n)
      expect(s().ledger.journal.filter((j) => j.lines.some((l) => l.accountCode === '4000'))).toHaveLength(1)
      expect(s().entries.reduce((sum, e) => sum + Math.round(e.amount * 100) * (e.type === 'in' ? 1 : -1), 0)).toBe(30)
      expect(kpisForEnvironment(s(), 'mainnet', monthPeriod())).toMatchObject({
        revenue: 1, cogs: 0.5, grossProfit: 0.5, profit: 0.5, inflow: 1, outflow: 0.7,
      })
      const snapshot = JSON.parse(JSON.stringify(s())) as ReturnType<typeof s>
      commit(store, (api) => api.importData(snapshot))
      expect(store().data.ledger.journal).toEqual(snapshot.ledger.journal)
      unmount()
      const again = renderStore()
      expect(again.store().data.ledger.journal).toEqual(snapshot.ledger.journal)
      again.unmount()
    })
  }

  test('adiantamento realocado por recebimento e duas baixas concorrentes contra o mesmo saldo', () => {
    const { store, unmount } = renderStore()
    const product = commit(store, (s) => s.addProduct({ sku: 'AP', name: 'A', category: 'Geral', unit: 'un', cost: 0, price: 3, stock: 0, minStock: 0 }))
    commit(store, (s) => s.recordPurchase({ paidNow: false, awaitReceipt: true, dueDate: '2026-12-31', items: [{ productId: product, qty: 5, cost: 2 }] }))
    const account = store().data.accounts[0]!
    const shipment = store().data.shipments[0]!
    const balance = (code: string) => trialBalance(store().data.ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === code)?.balance ?? 0n
    React.act(() => {
      const api = store()
      api.settleAccountPartial(account.id, 7)
      api.settleAccountPartial(account.id, 7)
    })
    expect(store().data.accounts[0]?.settlements).toHaveLength(1)
    expect(balance('1300')).toBe(7_000_000n)
    expect(balance('2000')).toBe(0n)
    const receive = (qty: number) => commit(store, (s) => s.receiveShipmentGoods(shipment.id, { lines: [{ itemId: shipment.items[0]!.id, receivedQty: qty, damagedQty: 0 }], notes: 'Conferido' }))
    expect(receive(2).ok).toBe(true)
    expect(balance('1300')).toBe(3_000_000n)
    expect(balance('1200')).toBe(4_000_000n)
    expect(receive(3).ok).toBe(true)
    expect(balance('1300')).toBe(0n)
    expect(balance('1200')).toBe(10_000_000n)
    expect(balance('2000')).toBe(3_000_000n)
    commit(store, (s) => s.settleAccount(account.id))
    expect(balance('2000')).toBe(0n)
    expect(balance('1000')).toBe(-10_000_000n)
    unmount()
  })
})

test('venda histórica USDC: diagnóstico, período fechado, rollback atômico e correção autorizada uma vez', async () => {
  const { store, unmount } = renderStore()
  const { emptyLedger, postEvent, closePeriod } = await import('../src/lib/accounting/engine')
  const { saleRepairPlans } = await import('../src/lib/accounting/sale-repair')
  const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
  const product = commit(store, (s) => s.addProduct({ sku: 'A', name: 'A', unit: 'un', category: 'Geral', cost: 0.5, price: 1, minStock: 0, stock: 2 }))
  commit(store, (s) => s.recordSale({ method: 'usdc', items: [{ productId: product, qty: 1, price: 1 }] }))
  const live = store().data
  const sale = live.sales[0]!
  const correct = live.ledger.events.find((e) => e.type === 'sale.recorded')!
  const ctx = { now: correct.occurredAt, actor: { id: 'owner', kind: 'user' as const } }
  const legacy = postEvent(emptyLedger(), { ...correct, payload: { ...correct.payload, paidNow: true, settleIn: 'usdc_wallet' } }, ctx).ledger
  const data = { ...live, ledger: legacy }
  const id = legacy.journal[0]!.id
  expect(buildReconciliation(data).find((i) => i.key === 'sale:' + sale.id)?.reason).toBe('economic_mismatch')
  expect(saleRepairPlans(data)).toHaveLength(1)
  const badSettlement = { ...correct, idempotencyKey: 'bad', type: 'receivable.settled' as const,
    source: { module: 'receivables' as const, recordId: sale.accountId! }, payload: { accountId: sale.accountId!, settleIn: 'usdc_gateway' } }
  expect(postEvent(legacy, badSettlement, ctx).ok).toBe(false)
  const closed = closePeriod(legacy, sale.date.slice(0, 7), 'mainnet', ctx).ledger
  commit(store, (s) => s.importData({ ...data, ledger: closed }))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  const disabled = { ...legacy, chart: legacy.chart.map((a) => a.subtype === 'receivable' ? { ...a, active: false } : a) }
  commit(store, (s) => s.importData({ ...data, ledger: disabled }))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  expect(store().data.ledger.journal).toEqual(legacy.journal)
  commit(store, (s) => s.importData(data))
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(true)
  expect(commit(store, (s) => s.correctSaleRecognition(id))).toBe(false)
  expect(store().data.ledger.journal[1]?.reversalOf).toBe(id)
  expect(store().data.ledger.journal[2]?.links.correctsEntryId).toBe(id)
  const repaired = store().data
  expect(buildReconciliation(repaired).find((i) => i.key === 'sale:' + sale.id)?.reason).toBe('corrected')
  expect(postEvent(repaired.ledger, { ...badSettlement, currency: 'EUR' }, ctx).ok).toBe(false)
  expect(postEvent(repaired.ledger, { ...badSettlement, amountMinor: '1000001' }, ctx).ok).toBe(false)
  expect(repaired.sales).toEqual(live.sales)
  expect(repaired.entries).toEqual(live.entries)
  expect(repaired.moves).toEqual(live.moves)
  expect(repaired.treasuryOps).toEqual(live.treasuryOps)
  unmount()
})

test('reconciliação de pagamento Gateway exige comprovante e preserva parcela de seis casas', () => {
  const { store, unmount } = renderStore()
  const accountId = commit(store, (s) => s.addAccount({ kind: 'payable', description: 'Serviço', contactName: 'Fornecedor', amount: 1, dueDate: '2026-12-31', category: 'Aluguel' }))
  const hash = '0x' + '3'.repeat(64)
  const recipient = '0x' + '4'.repeat(40)
  const op = { id: 'verified-payment', kind: 'spend' as const, accountId, amount: '0.000001', recipient, txHash: hash,
    chain: 'Arc', destChain: 'Arc', date: new Date().toISOString(), status: 'confirmed' as const, note: '' }
  const state = store().data
  commit(store, (s) => s.importData({ ...state, treasuryOps: [op] }))
  for (let i = 0; i < 2; i++) {
    expect(commit(store, (s) => s.reconcileAccounting(op.id))).toEqual({ ok: true, status: 'requires_review' })
    expect(store().data.accounts[0]?.settlements?.length ?? 0).toBe(0)
  }
  const receiptEvidence = { chainId: 5042, txHash: hash, accountId, amountMinor: '1', blockNumber: '100', to: recipient }
  commit(store, (s) => s.importData({ ...state, treasuryOps: [{ ...op, receiptEvidence }] }))
  expect(commit(store, (s) => s.reconcileAccounting(op.id))).toEqual({ ok: true, status: 'partially_settled' })
  commit(store, (s) => s.reconcileAccounting(op.id))
  expect(store().data.accounts[0]?.settlements).toHaveLength(1)
  const tb = trialBalance(store().data.ledger, { currency: 'USDC' })[0]!
  expect(tb.rows.find((row) => row.code === '1020')!.balance).toBe(-1n)
  expect(tb.rows.find((row) => row.code === '2000')!.balance).toBe(999999n)
  unmount()
})

for (const deliveries of [[10], [4, 6]]) {
  test('ERP 2.0.1A.1 · backup operacional, recebimentos ' + deliveries.join('+'), async () => {
    const { store, unmount } = renderStore()
    const data = () => store().data
    const balance = (code: string) => trialBalance(data().ledger, { currency: 'USDC' })[0]?.rows.find((r) => r.code === code)?.balance ?? 0n
    const product = commit(store, (s) => s.addProduct({ sku: 'REF', name: 'Item', unit: 'un', category: 'Geral', stock: 100, cost: 0.10, price: 0.20, minStock: 0 }))
    expect(balance('1200')).toBe(10_000_000n)
    expect(balance('3900')).toBe(10_000_000n)
    expect(commit(store, (s) => s.recordSale({ method: 'usdc', items: [{ productId: product, qty: 2, price: 0.20 }] })).ok).toBe(true)
    expect(balance('1100')).toBe(400000n)
    expect(balance('1020')).toBe(0n)
    const hash = '0x' + '11'.repeat(32)
    expect(commit(store, (s) => settleVerified(s, data().accounts[0]!, hash, '0.400274')).ok).toBe(true)
    expect(balance('1020')).toBe(400274n)
    expect(balance('2300')).toBe(274n)
    commit(store, (s) => s.recordPurchase({ paidNow: false, awaitReceipt: true, dueDate: '2026-12-31', items: [{ productId: product, qty: 10, cost: 0.1 }] }))
    expect(commit(store, (s) => settleVerified(s, data().accounts.find((a) => a.kind === 'payable')!, '0x' + '22'.repeat(32))).ok).toBe(true)
    expect(balance('1300')).toBe(1000000n)
    expect(data().products[0]!.stock).toBe(98)
    const ship = data().shipments[0]!
    for (const qty of deliveries) {
      const input = { lines: [{ itemId: ship.items[0]!.id, receivedQty: qty, damagedQty: 0 }], notes: 'Conferido', operationId: 'gr-' + qty, previousReceiptId: data().shipments[0]!.receiptId ?? null }
      commit(store, (s) => {
        expect(s.receiveShipmentGoods(ship.id, input).ok).toBe(true)
        expect(s.receiveShipmentGoods(ship.id, input).ok).toBe(false)
      })
      if (qty === 4) {
        expect(balance('1200')).toBe(10200000n)
        expect(balance('1300')).toBe(600000n)
        expect(data().products[0]?.stock).toBe(102)
        expect(data().shipments[0]?.status).toBe('ready')
      }
    }
    expect(data().products[0]?.stock).toBe(108)
    expect(data().products[0]!.cost * 108).toBeCloseTo(10.80, 8)
    expect(balance('1200')).toBe(10800000n)
    expect(balance('1020')).toBe(-599726n)
    for (const code of ['1010','1100','1300','2000']) expect(balance(code)).toBe(0n)
    expect(balance('4000')).toBe(400000n)
    expect(balance('5000')).toBe(200000n)
    expect(data().shipments[0]?.status).toBe('delivered')
    expect(data().shipments[0]?.events.filter((e) => e.toStatus === 'delivered')).toHaveLength(1)
    expect(kpisForEnvironment(data(), 'mainnet', monthPeriod())).toMatchObject({ revenue: .4, cogs: .2, grossProfit: .2, profit: .2, inflow: .4, outflow: 1 })
    expect(trialBalance(data().ledger)[0]?.balanced).toBe(true)
    const saved = data()
    const { parseBackup } = await import('../src/lib/backup')
    const backup = parseBackup(JSON.stringify(saved))
    expect(backup.ok).toBe(true)
    if (backup.ok) commit(store, (s) => s.importData(backup.data))
    unmount()
    const restored = renderStore()
    expect(restored.store().data.ledger.journal).toEqual(saved.ledger.journal)
    expect(restored.store().data.receipts).toEqual(saved.receipts)
    restored.unmount()
  })
}

test('restauração histórica exige documento original, bloqueia período encerrado e não repete abertura', async () => {
  const { store, unmount } = renderStore()
  const { closePeriod } = await import('../src/lib/accounting/engine')
  const { openingCandidates } = await import('../src/lib/accounting/opening-stock')
  const id = commit(store, (s) => s.addProduct({ name: 'A', sku: 'a', cost: 300, price: 10, minStock: 0, stock: 100, category: 'Geral', unit: 'un' }, false))
  const snapshot = store().data
  const move = snapshot.moves[0]!
  expect(openingCandidates(snapshot).map((m) => m.productId)).toEqual([id])
  expect(commit(store, (s) => s.recoverOpeningStock(move.id, '', 'USDC', 'invoice'))).toBe(false)
  const ctx = { now: new Date().toISOString(), actor: { id: 'owner', kind: 'user' as const } }
  commit(store, (s) => s.importData({ ...snapshot, ledger: closePeriod(snapshot.ledger, move.date.slice(0, 7), move.environment!, ctx).ledger }))
  expect(commit(store, (s) => s.recoverOpeningStock(move.id, '0.10', 'USDC', 'Opening register'))).toBe(false)
  commit(store, (s) => s.importData(snapshot))
  expect(commit(store, (s) => s.recoverOpeningStock(move.id, '0.10', 'USDC', 'Opening register'))).toBe(true)
  expect(commit(store, (s) => s.recoverOpeningStock(move.id, '0.10', 'USDC', 'Opening register'))).toBe(false)
  expect(store().data.ledger.journal[0]?.lines[0]?.amountMinor).toBe('10000000')
  expect(store().data.products).toEqual(snapshot.products)
  expect(store().data.moves).toEqual(snapshot.moves)
  unmount()
})

test('reprocessamento do recibo após falha contábil não repete caixa nem baixa', async () => {
  const { store, unmount } = renderStore()
  const { depositFixture, institution, operator } = await import('./gateway-proof-fixture')
  const { needsReceiptVerification } = await import('../src/lib/accounting/direct-receipt')
  const { buildReconciliation } = await import('../src/lib/accounting/reconcile-center')
  const accountId = commit(store, (s) => s.addAccount({ kind: 'receivable', description: 'Charge', contactName: 'Customer', amount: .4, dueDate: '2026-12-31', category: 'Vendas' }))
  const orig = store().data
  commit(store, (s) => s.importData({ ...orig, ledger: { ...orig.ledger, chart: orig.ledger.chart.map((c) => c.code === '1020' ? { ...c, active: false } : c) } }))
  const hash = '0x' + 'ee'.repeat(32)
  commit(store, (s) => settleVerified(s, s.data.accounts.find((a) => a.id === accountId)!, hash, '0.400274'))
  const broken = store().data
  const req = broken.requests[0]!
  expect(req.status).toBe('paid')
  expect(needsReceiptVerification(broken, req)).toBe(true)
  expect(buildReconciliation(broken).find((i) => i.key === 'credit:' + req.id)?.state).toBe('review')
  const repaired = { ...broken, ledger: { ...broken.ledger, chart: orig.ledger.chart } }
  commit(store, (s) => s.importData(repaired))
  const proof = depositFixture(hash, institution, operator, req.amount)
  for (let i = 0; i < 2; i++) expect(commit(store, (s) => s.receiveGatewayDirect(req.id, hash, operator, req.explorerUrl!, proof)).ok).toBe(true)
  expect(store().data.entries).toEqual(broken.entries)
  expect(store().data.accounts).toEqual(broken.accounts)
  expect(store().data.ledger.journal.filter((j) => j.lines.some((l) => l.accountCode === '1020'))).toHaveLength(2)
  expect(needsReceiptVerification(store().data, store().data.requests[0]!)).toBe(false)
  unmount()
})

test('itens distintos, avaria e excedente exigem revisão da remessa e só reconhecem mercadoria aceita', () => {
  const { store, unmount } = renderStore()
  const product = (sku: string) => commit(store, (s) => s.addProduct({ sku, name: sku, unit: 'un', category: 'Geral', cost: .1, price: .2, stock: 0, minStock: 0 }))
  const a = product('A'), b = product('B')
  commit(store, (s) => s.recordPurchase({ items: [{ productId: a, qty: 4, cost: .1 }, { productId: b, qty: 6, cost: .1 }], awaitReceipt: true, paidNow: false, dueDate: '2026-12-31' }))
  const ship = store().data.shipments[0]!
  const input = (qa: number, qb: number, damage: number) => ({ notes: 'Physical inspection', lines: [
    { itemId: ship.items[0]!.id, receivedQty: qa, damagedQty: damage }, { itemId: ship.items[1]!.id, receivedQty: qb, damagedQty: 0 },
  ] })
  expect(commit(store, (s) => s.receiveShipmentGoods(ship.id, input(5, 5, 0))).ok).toBe(false)
  expect(commit(store, (s) => s.receiveShipmentGoods(ship.id, input(4, 6, 1))).ok).toBe(true)
  expect(store().data.receipts[0]?.acquisitionValue).toBeCloseTo(.9)
  expect(store().data.purchases[0]?.receivedQty).toBe(9)
  expect(commit(store, (s) => s.receiveShipmentGoods(ship.id, input(1, 0, 0))).ok).toBe(true)
  expect(store().data.purchases[0]?.receivedQty).toBe(10)
  expect(store().data.shipments[0]?.status).toBe('ready')
  expect(commit(store, (s) => s.syncReceivedShipment(ship.id))).toBe(false)
  unmount()
})

test('A.2 · a classificação exige documento, vínculo ativo e data contábil aberta', async () => {
  const {store,unmount} = renderStore()
  const {recoverOperation,differencePlan} = await import('../src/lib/accounting/operational-recovery')
  const {closePeriod} = await import('../src/lib/accounting/engine')
  const id = commit(store,s => s.addAccount({kind:'receivable',description:'Documented receipt',contactName:'Customer',amount:.4,dueDate:'2026-11-30',category:'Vendas'}))
  expect(commit(store,s=>settleVerified(s,s.data.accounts.find(a=>a.id===id)!, '0x'+'11'.repeat(32),'0.400274')).ok).toBe(true)
  const d = store().data, req = d.requests[0]!
  const action = {kind:'difference' as const,id:req.id,document:'Document for isolated test',credit:'tax_payable' as const}
  const ctx = {now:'2026-12-01T09:00:00Z',actor:{id:'accountant',kind:'user' as const}}
  expect(recoverOperation(d,{...action,document:''},ctx)).toBe(d)
  const closed = {...d,ledger:closePeriod(d.ledger,'2026-12','mainnet',ctx).ledger}
  expect(recoverOperation(closed,action,ctx)).toBe(closed)
  const outcome = recoverOperation(d,action,ctx)
  expect(outcome.ledger.journal.length).toBe(d.ledger.journal.length+1)
  expect(differencePlan(outcome,req.id)?.resolved).toBe(true)
  expect(recoverOperation(outcome,action,ctx)).toBe(outcome)
  expect(outcome.accounts).toBe(d.accounts)
  expect(outcome.entries).toBe(d.entries)
  unmount()
})
test('A.3 · Store separates own-wallet principal from independent supplier settlement',async()=>{
  const {store,unmount}=renderStore()
  const {institution,operator}=await import('./gateway-proof-fixture')
  const accountId=commit(store,s=>s.addAccount({kind:'payable',description:'Supplier',contactName:'Vendor',amount:.2,dueDate:'2026-12-01',category:'Compras'}))
  commit(store,s=>s.updateSettings({treasuryDepositors:{mainnet:institution}}))
  const hash='0x'+'42'.repeat(32)
  const op={id:'historical',kind:'spend' as const,status:'confirmed' as const,chain:'Arc',destChain:'Arc',wallet:institution,recipient:institution,
    note:'Purchase',date:new Date().toISOString(),amount:'0.2',accountId,txHash:hash,
    receiptEvidence:{chainId:5042,txHash:hash,blockNumber:'100',to:institution,amountMinor:'200000',accountId}}
  commit(store,s=>s.importData({...s.data,treasuryOps:[op]}))
  commit(store,s=>s.reconcileAccounting(op.id))
  expect(store().data.accounts.find(a=>a.id===accountId)?.status).toBe('open')
  expect(store().data.treasuryOps[0].reviewReason).toBe('owned_recipient')
  expect(store().data.entries).toHaveLength(0)
  const independent={...op,id:'vendor',recipient:operator,txHash:'0x'+'43'.repeat(32),
    receiptEvidence:{...op.receiptEvidence,to:operator,txHash:'0x'+'43'.repeat(32)}}
  commit(store,s=>s.importData({...s.data,treasuryOps:[independent,...s.data.treasuryOps]}))
  commit(store,s=>s.reconcileAccounting(independent.id))
  expect(store().data.accounts.find(a=>a.id===accountId)?.status).toBe('paid')
  expect(store().data.entries).toHaveLength(1)
  unmount()
})

test('A.3 · prospective documented refund policy posts only the tagged excess and survives replay',async()=>{
  const {store,unmount}=renderStore()
  const {institution,operator,depositFixture}=await import('./gateway-proof-fixture')
  const {newPaymentTag}=await import('../src/lib/payment-tag')
  const {gatewayConfigFor}=await import('../src/lib/gateway-config')
  const {recoverOperation}=await import('../src/lib/accounting/operational-recovery')
  const accountId=commit(store,s=>s.addAccount({kind:'receivable',description:'Sale',contactName:'Customer',amount:.6,dueDate:'2026-12-01',category:'Vendas'}))
  commit(store,s=>s.updateSettings({treasuryDepositors:{mainnet:institution}}))
  commit(store,s=>s.importData(recoverOperation(s.data,{kind:'tag_policy',enable:true,document:'Board-approved refund terms'},
    {now:'2025-01-01T12:00:00Z',actor:{id:'owner',kind:'user',role:'owner'}})))
  const id=commit(store,s=>s.addRequest({accountId,description:'sale',fiatAmount:.6,amount:'0.600421',paymentTag:newPaymentTag(600000n,600421n),
    quotedUsdcMinor:'600000',paymentRail:'gateway_direct',chainKey:'Arc',chainId:5042,depositor:institution,recipient:gatewayConfigFor('mainnet').gatewayWallet,fromBlock:'0'}))
  const hash='0x'+'84'.repeat(32),proof=depositFixture(hash,institution,operator,'0.600421')
  for(let i=0;i<2;i++) expect(commit(store,s=>s.receiveGatewayDirect(id,hash,operator,hash,proof)).ok).toBe(true)
  const balances=trialBalance(store().data.ledger,{currency:'USDC'})[0].rows
  expect(balances.find(r=>r.code==='2310')?.balance).toBe(421n)
  expect(balances.find(r=>r.code==='2300')?.balance).toBe(0n)
  expect(balances.find(r=>r.code==='1020')?.balance).toBe(600421n)
  expect(store().data.ledger.events.filter(e=>e.payload.policyAt)).toHaveLength(1)
  expect(store().data.entries).toHaveLength(1)
  unmount()
})

test('documented first intake on an existing empty product posts once and retains the original cost snapshot', () => {
  const {store, unmount} = renderStore()
  const id = commit(store,s => s.addProduct({sku:'OPEN',name:'Fixture',unit:'un',category:'Geral',stock:0,cost:9,price:12,minStock:0},false))
  commit(store,s => s.moveStock(id,'in',4,'Stock in',{unitCost:'2.125',document:'Synthetic opening schedule'}))
  const d = store().data
  const entry = d.ledger.journal.find(j => j.links.sourceRecord === d.moves[0].id)
  expect(entry?.lines.map(l=>[l.accountCode,l.side,l.amountMinor])).toEqual([['1200','debit','8500000'],['3900','credit','8500000']])
  expect(d.products[0].cost).toBe(2.125)
  commit(store,s => s.moveStock(id,'in',4,'Stock in',{unitCost:'2.125',document:'Synthetic opening schedule'}))
  expect(store().data.products[0].stock).toBe(4)
  expect(store().data.ledger.journal).toEqual(d.ledger.journal)
  unmount()
})
