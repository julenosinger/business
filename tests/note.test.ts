import { describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

try {
  GlobalRegistrator.register()
} catch {
  // já registrado
}

const { accountDisplayAmount, accountOutstanding } = await import('../src/lib/selectors')
const { saleNote, purchaseNote, accountNote, noteIntegrity } = await import('../src/lib/note')
const { setLang } = await import('../src/lib/i18n')
import type { Account, PurchaseRef, Sale, Settings } from '../src/lib/types'

setLang('pt')

const settings: Settings = { company: 'Minha Empresa', branch: 'Matriz', owner: 'Dono', currency: 'BRL', usdcRate: null, approvalLimit: null }

describe('accountDisplayAmount (aba Liquidadas)', () => {
  test('conta paga mostra o valor original, nunca o saldo em aberto (zero)', () => {
    const a: Account = {
      id: 'a1',
      kind: 'payable',
      description: 'Aluguel',
      contactName: 'Credor',
      amount: 100,
      dueDate: '2026-12-01',
      category: 'Aluguel',
      status: 'paid',
      source: 'manual',
      settlements: [{ id: 's1', sequence: 1, amount: 100, date: '2026-12-01' }],
    }
    expect(accountOutstanding(a)).toBe(0)
    expect(accountDisplayAmount(a)).toBe(100)
  })

  test('conta aberta mantém o saldo em aberto', () => {
    const a: Account = { id: 'a1', kind: 'payable', description: 'x', contactName: 'c', amount: 100, dueDate: '2026-12-01', category: 'Aluguel', status: 'open', source: 'manual' }
    expect(accountDisplayAmount(a)).toBe(100)
  })

  test('conta parcial mostra o saldo em aberto (não o valor original)', () => {
    const a: Account = {
      id: 'a1',
      kind: 'payable',
      description: 'x',
      contactName: 'c',
      amount: 100,
      dueDate: '2026-12-01',
      category: 'Aluguel',
      status: 'open',
      source: 'manual',
      settlements: [{ id: 's1', sequence: 1, amount: 30, date: '2026-12-01' }],
    }
    expect(accountDisplayAmount(a)).toBe(70)
  })
})

describe('notas / comprovantes (HTML imprimível)', () => {
  test('saleNote contém empresa, número, cliente e itens', () => {
    const s: Sale = { id: 'SALE-1', date: '2026-11-20', customerName: 'Cliente A', items: [{ productId: 'p1', name: 'Produto X', qty: 2, price: 10, cost: 6 }], total: 20, cogs: 12, method: 'pix' }
    const html = saleNote(s, settings)
    expect(html).toContain('Minha Empresa')
    expect(html).toContain('SALE-1')
    expect(html).toContain('Cliente A')
    expect(html).toContain('Produto X')
  })

  test('purchaseNote contém fornecedor e itens', () => {
    const p: PurchaseRef = { id: 'PUR-0001', date: '2026-11-20', supplierName: 'Forn A', items: [{ productId: 'p1', name: 'Café', sku: 'CAF', qty: 10, cost: 5 }], total: 50, stockPosted: false, createdAt: '2026-11-20T00:00:00.000Z' }
    const html = purchaseNote(p, settings)
    expect(html).toContain('PUR-0001')
    expect(html).toContain('Forn A')
    expect(html).toContain('Café')
  })

  test('accountNote contém descrição, contato e status', () => {
    const a: Account = { id: 'a1', kind: 'receivable', description: 'Venda a prazo', contactName: 'Cliente B', amount: 120, dueDate: '2026-12-10', category: 'Vendas', status: 'open', source: 'sale' }
    const html = accountNote(a, settings)
    expect(html).toContain('Venda a prazo')
    expect(html).toContain('Cliente B')
  })

  test('accountNote paga exibe status Paga/Recebida (não vazio)', () => {
    const a: Account = { id: 'a2', kind: 'payable', description: 'Aluguel', contactName: 'Credor', amount: 80, dueDate: '2026-12-01', category: 'Aluguel', status: 'paid', source: 'manual' }
    const html = accountNote(a, settings)
    expect(html).toContain('Paga')
  })
})

describe('notas — integridade monetária', () => {
  test('noteIntegrity soma os itens e bate com o total (sem divergência)', () => {
    const items = [{ name: 'A', qty: 2, unitValue: 10, total: 20 }, { name: 'B', qty: 1, unitValue: 5, total: 5 }]
    expect(noteIntegrity(25, items)).toEqual({ itemsTotal: 25, total: 25, diff: 0, diverged: false })
  })

  test('noteIntegrity detecta divergência acima da tolerância', () => {
    const items = [{ name: 'A', qty: 3, unitValue: 10, total: 30 }]
    const r = noteIntegrity(25, items)
    expect(r.itemsTotal).toBe(30)
    expect(r.diff).toBe(5)
    expect(r.diverged).toBe(true)
  })

  test('saleNote exibe a soma dos itens e o total autoritativo', () => {
    const s: Sale = { id: 'S1', date: '2026-11-20', customerName: 'Ana', items: [{ productId: 'p1', name: 'Produto', qty: 2, price: 10, cost: 6 }], total: 20, cogs: 12, method: 'pix' }
    const html = saleNote(s, settings)
    expect(html).toContain('Soma dos itens')
    expect(html).toContain('Total')
  })

  test('saleNote com total divergente exibe aviso visível', () => {
    const s: Sale = { id: 'S1', date: '2026-11-20', customerName: 'Ana', items: [{ productId: 'p1', name: 'Produto', qty: 3, price: 10, cost: 6 }], total: 25, cogs: 18, method: 'pix' } // itens somam 30
    const html = saleNote(s, settings)
    expect(html).toContain('difere')
  })
})

describe('notas — campos extras e moeda', () => {
  test('saleNote inclui forma de pagamento e ambiente', () => {
    const s: Sale = { id: 'S1', date: '2026-11-20', customerName: 'Ana', items: [{ productId: 'p1', name: 'Produto', qty: 2, price: 10, cost: 6 }], total: 20, cogs: 12, method: 'pix', environment: 'mainnet' }
    const html = saleNote(s, settings)
    expect(html).toContain('Pix')
    expect(html).toContain('Mainnet')
  })

  test('accountNote inclui vencimento e categoria', () => {
    const a: Account = { id: 'a1', kind: 'payable', description: 'Aluguel', contactName: 'Credor', amount: 100, dueDate: '2026-12-01', category: 'Aluguel', status: 'open', source: 'manual' }
    const html = accountNote(a, settings)
    expect(html).toContain('Vencimento')
    expect(html).toContain('Aluguel')
  })

  test('valores usam a moeda do app (settings.currency = BRL)', () => {
    const a: Account = { id: 'a1', kind: 'receivable', description: 'Venda', contactName: 'Cliente', amount: 120, dueDate: '2026-12-10', category: 'Vendas', status: 'open', source: 'sale' }
    const html = accountNote(a, settings) // settings.currency = BRL
    expect(html).toContain('R$')
    expect(html).not.toContain('USDC')
  })
})

describe('subtotais do comprovante de compra', () => {
  function receipt(costs: number[], total: number, currency: Settings['currency'] = 'BRL') {
    const purchase: PurchaseRef = { id: 'P', date: '2026-12-01', createdAt: '2026-12-01', supplierName: 'F',
      items: costs.map((cost, i) => ({ name: 'Item ' + i, sku: '', productId: String(i), qty: 1, cost })),
      total, stockPosted: true }
    const doc = new DOMParser().parseFromString(purchaseNote(purchase, { ...settings, currency }), 'text/html')
    return {
      rows: [...doc.querySelectorAll('thead + tbody tr')].map(row => row.lastElementChild?.textContent?.replace(/\s/g, '')),
      unit: doc.querySelector('thead + tbody tr td:nth-child(3)')?.textContent?.replace(/\s/g, ''),
      summary: [...doc.querySelectorAll('.summary .num')].map(el => el.textContent?.replace(/\s/g, '')),
      warning: doc.querySelector('.divergence')?.textContent,
    }
  }

  test('usa o custo confirmado e mantém a divergência de um centavo em um registro antigo', () => {
    const rows = ['R$0,34', 'R$0,33', 'R$0,00']
    expect(receipt([0.335, 0.335, 0], 0.67)).toEqual({ rows, unit: 'R$0,335', summary: ['R$0,67', 'R$0,67'], warning: undefined })
    const old = receipt([0.335, 0.335, 0], 0.68)
    expect(old.rows).toEqual(rows)
    expect(old.summary).toEqual(['R$0,67', 'R$0,68'])
    expect(old.warning).toContain('difere')
    expect(receipt([0.1, 0.2], 0.1 + 0.2).warning).toBeUndefined()
    expect(receipt([1], 1.005).warning).toContain('0,01')
  })

  test('compara USDC por micro-unidade e sinaliza uma soma que não cabe na moeda', () => {
    const costs = [0.1234565, 0.0000005]
    const valid = receipt(costs, 0.123457, 'USDC')
    expect(valid.rows).toEqual(['0,123457USDC', '0,00USDC'])
    expect(valid.summary).toEqual(['0,123457USDC', '0,123457USDC'])
    expect(valid.warning).toBeUndefined()
    const mismatch = receipt(costs, 0.123458, 'USDC')
    expect(mismatch.warning).toContain('0,000001 USDC')
    expect(receipt([0.1234565], 0.123457, 'USDC').warning).toContain('não é representável')
  })
})

test('comprovante compara totais históricos à precisão da moeda', () => {
  const sale: Sale = { id: 'legado', date: '2026-08-01', method: 'pix', customerName: 'Ana', total: 1.005, cogs: 0,
    items: [{ productId: 'p', name: 'Produto', qty: 1, price: 1, cost: 0 }] }
  const doc = (s: Sale) => new DOMParser().parseFromString(saleNote(s, settings), 'text/html')
  const note = doc(sale)
  expect(note.querySelector('.grand .num')?.textContent).toContain('1,01')
  expect(note.querySelector('.divergence')?.textContent).toContain('0,01')
  expect(doc({ ...sale, total: 1 + Number.EPSILON }).querySelector('.divergence')).toBeNull()
})

test('comprovantes térmicos preservam os valores e a preferência fica restrita ao navegador', async () => {
  const { getReceiptPaper, saveReceiptPaper } = await import('../src/lib/pos-equipment')
  const { printTestNote } = await import('../src/lib/note')
  const sale: Sale = { id: 'equipamento', date: '2026-12-08', method: 'pix', customerName: 'Ana', total: 14, cogs: 0,
    items: [{ productId: 'castanha', name: 'Castanha', qty: 1, price: 14, cost: 0 }] }
  expect(saleNote(sale, settings)).not.toContain('max-width: 54mm')
  for (const [paper, width] of [['58', 54], ['80', 76]] as const) {
    const html = saleNote(sale, settings, paper)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('.grand .num')?.textContent).toContain('14,00')
    expect(html).toContain('max-width: ' + width + 'mm')
    expect(printTestNote(paper)).toContain(paper + ' mm')
    saveReceiptPaper(paper)
    expect(getReceiptPaper()).toBe(paper)
  }
  localStorage.removeItem('gbos:pos-receipt-paper')
  expect(getReceiptPaper()).toBe('a4')
})
