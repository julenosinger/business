import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Store } from '../src/lib/store'

try {
  GlobalRegistrator.register()
} catch {
  // Já registrado em outro arquivo de teste do mesmo processo.
}

const React = await import('react')

// framer-motion não é relevante para a lógica de negócio testada aqui; em happy-dom a animação
// nativa (Animation API) é cancelada no unmount e rejeita com AbortError. Substituímos por
// elementos simples — a estrutura do DOM e os fluxos testados permanecem reais.
const MOTION_PROPS = new Set(['initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap', 'variants', 'drag', 'dragConstraints', 'layout', 'layoutId'])
mock.module('framer-motion', () => {
  const el = (tag: string) => ({ children, ...props }: Record<string, unknown>) => {
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(props)) if (!MOTION_PROPS.has(k)) clean[k] = v
    return React.createElement(tag, clean, children)
  }
  return {
    motion: new Proxy({}, { get: (_t, tag: string) => el(tag) }),
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => children ?? null,
    LazyMotion: ({ children }: { children?: React.ReactNode }) => children ?? null,
    MotionConfig: ({ children }: { children?: React.ReactNode }) => children ?? null,
    useReducedMotion: () => false,
  }
})

const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore } = await import('../src/lib/store')
const { NavContext } = await import('../src/lib/nav')
const { Sales } = await import('../src/pages/Sales')
const { Agenda } = await import('../src/pages/Agenda')
const { Services } = await import('../src/pages/Services')
const { Finance } = await import('../src/pages/Finance')
const { Purchases } = await import('../src/pages/Purchases')
const { setNetwork } = await import('../src/lib/network')
const { money } = await import('../src/lib/format')
const { setLang } = await import('../src/lib/i18n')

let captured: Store | null = null
function Capture(): null {
  const store = useStore()
  React.useEffect(() => {
    captured = store
  })
  return null
}

// Nav com a intenção de perfil já definida (simula a navegação disparada pelo perfil).
function makeNav(profileIntent: Record<string, unknown> | null) {
  return {
    page: 'dashboard',
    go: () => {},
    payAccountId: null,
    requestPay: () => {},
    intent: null,
    requestIntent: () => {},
    ledgerFocus: null,
    focusLedger: () => {},
    clearLedgerFocus: () => {},
    profileIntent,
    openProfileIntent: () => {},
    clearProfileIntent: () => {},
  }
}

function renderPage(component: React.ReactElement, profileIntent: Record<string, unknown> | null = null): { container: HTMLElement; store: () => Store; unmount: () => void } {
  captured = null
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => {
    root.render(React.createElement(NavContext.Provider, { value: makeNav(profileIntent) }, React.createElement(StoreProvider, null, React.createElement(Capture), component)))
  })
  return {
    container,
    store: () => captured!,
    unmount: () => {
      React.act(() => root.unmount())
      container.remove()
      captured = null
    },
  }
}

function customerInput(): Parameters<Store['addContact']>[0] {
  return { kind: 'customer', name: 'Fulano Silva', doc: '111.444.777-35', email: 'f@x.com', phone: '', wallet: '' }
}

function clickLabel(container: HTMLElement, label: string): void {
  const btn = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label))
  if (!btn) throw new Error(`botão não encontrado: ${label}`)
  React.act(() => {
    btn.click()
  })
}

// Monta a página com controle da intenção, para testar intenções consecutivas sem remontar.
function renderPageWithIntent(component: React.ReactElement): { container: HTMLElement; store: () => Store; setIntent: (i: Record<string, unknown> | null) => void; unmount: () => void } {
  captured = null
  let current: Record<string, unknown> | null = null
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const apply = () => {
    React.act(() => {
      root.render(React.createElement(NavContext.Provider, { value: makeNav(current) }, React.createElement(StoreProvider, null, React.createElement(Capture), component)))
    })
  }
  apply()
  return {
    container,
    store: () => captured!,
    setIntent: (i) => {
      current = i
      apply()
    },
    unmount: () => {
      React.act(() => root.unmount())
      container.remove()
      captured = null
    },
  }
}

beforeEach(() => {
  localStorage.clear()
  setNetwork('mainnet')
  setLang('pt')
})

afterEach(() => {
  localStorage.clear()
})

describe('Navegação perfil → módulo (integração real)', () => {
  test('Vendas pré-seleciona o cliente transportado por ID', () => {
    let customerId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact(customerInput())
        customerId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Sales), { kind: 'sale', customerId })
    const selects = [...container.querySelectorAll('select')]
    expect(selects.some((s) => s.value === customerId)).toBe(true)
    unmount()
  })

  test('Vendas filtra a lista pelo cliente (por ID, não por nome)', () => {
    let customerId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact(customerInput())
        customerId = r.ok ? r.id : ''
        store().recordSale({ customerId, method: 'pix', items: [] })
        store().recordSale({ method: 'pix', items: [] }) // consumidor final
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Sales), { kind: 'sales', customerId, customerName: 'Fulano Silva' })
    expect(container.textContent).toContain('Limpar filtro')
    const tbody = container.querySelector('tbody')
    expect(tbody?.textContent).toContain('Fulano Silva')
    expect(tbody?.textContent).not.toContain('Consumidor final')
    unmount()
  })

  test('Compras pré-seleciona o fornecedor transportado por ID', () => {
    let supplierId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        store().addProduct({ sku: 'SKU1', name: 'Produto', category: 'Geral', unit: 'un', cost: 10, price: 20, stock: 5, minStock: 1 })
        const r = store().addContact({ kind: 'supplier', name: 'Fornecedor LTDA', doc: '', email: '', phone: '', wallet: '' })
        supplierId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Purchases), { kind: 'purchase', supplierId })
    const selects = [...container.querySelectorAll('select')]
    expect(selects.some((s) => s.value === supplierId)).toBe(true)
    unmount()
  })

  test('Financeiro abre nova conta a receber com cliente pré-selecionado', () => {
    let customerId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact(customerInput())
        customerId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'receivable', contactId: customerId, contactName: 'Fulano Silva' })
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).toBeDefined()
    expect(dialog!.textContent).toContain('Nova conta')
    const receivableBtn = [...dialog!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('A receber'))
    expect(receivableBtn).toBeDefined()
    expect(receivableBtn!.getAttribute('aria-pressed')).toBe('true')
    const selects = [...dialog!.querySelectorAll('select')]
    expect(selects.some((s) => s.value === customerId)).toBe(true)
    unmount()
  })

  test('Financeiro filtra as contas pelo contato (por ID)', () => {
    let aId = ''
    let bId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const a = store().addContact(customerInput())
        const b = store().addContact({ kind: 'customer', name: 'Outro Cliente', doc: '', email: '', phone: '', wallet: '' })
        aId = a.ok ? a.id : ''
        bId = b.ok ? b.id : ''
        store().addAccount({ kind: 'receivable', description: 'Conta A', contactId: aId, contactName: 'Fulano Silva', amount: 100, dueDate: '2026-12-01', category: 'Vendas', currency: 'BRL' })
        store().addAccount({ kind: 'receivable', description: 'Conta B', contactId: bId, contactName: 'Outro Cliente', amount: 50, dueDate: '2026-12-01', category: 'Vendas', currency: 'BRL' })
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'accounts', contactId: aId, label: 'Fulano Silva' })
    expect(container.textContent).toContain('Limpar filtro')
    const tbody = container.querySelector('tbody')
    expect(tbody?.textContent).toContain('Conta A')
    expect(tbody?.textContent).not.toContain('Conta B')
    unmount()
  })

  test('Financeiro filtra as obrigações pelo funcionário (por employeeId)', () => {
    let empId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const e = store().addEmployee({ name: 'Maria', role: 'Gerente', salary: 5000, wallet: '', admission: '2025-01-01', active: true })
        empId = e.ok ? e.id : ''
        store().runPayroll('2026-11', '2026-12-05')
        store().addAccount({ kind: 'payable', description: 'Conta Manual', contactName: 'Avulso', amount: 20, dueDate: '2026-12-01', category: 'Impostos', currency: 'BRL' })
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'accounts', employeeId: empId, label: 'Maria' })
    expect(container.textContent).toContain('Limpar filtro')
    const tbody = container.querySelector('tbody')
    expect(tbody?.textContent).toContain('Salário Maria')
    expect(tbody?.textContent).not.toContain('Conta Manual')
    unmount()
  })

  test('Financeiro abre nova conta a pagar com fornecedor válido', () => {
    let supplierId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact({ kind: 'supplier', name: 'Fornecedor LTDA', doc: '', email: '', phone: '', wallet: '' })
        supplierId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'payable', contactId: supplierId, contactName: 'Fornecedor LTDA' })
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).toBeDefined()
    const payableBtn = [...dialog!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('A pagar'))
    expect(payableBtn?.getAttribute('aria-pressed')).toBe('true')
    const selects = [...dialog!.querySelectorAll('select')]
    expect(selects.some((s) => s.value === supplierId)).toBe(true)
    unmount()
  })

  test('Financeiro rejeita tipo de contato incorreto (receber com fornecedor)', () => {
    let supplierId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact({ kind: 'supplier', name: 'Fornecedor LTDA', doc: '', email: '', phone: '', wallet: '' })
        supplierId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'receivable', contactId: supplierId, contactName: 'Fornecedor LTDA' })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    unmount()
  })

  test('Financeiro rejeita tipo de contato incorreto (pagar com cliente)', () => {
    let customerId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact(customerInput())
        customerId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'payable', contactId: customerId, contactName: 'Fulano Silva' })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    unmount()
  })

  test('Financeiro rejeita contato inexistente (não abre o formulário)', () => {
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'receivable', contactId: 'nao-existe', contactName: 'Fulano Silva' })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    unmount()
  })

  test('Financeiro rejeita contato de outro ambiente', () => {
    const { store, unmount } = renderPage(React.createElement('div'))
    React.act(() => {
      // Contato Testnet histórico (campo environment) — não encontrado a partir da Mainnet.
      store().importData({ ...store().data, contacts: [{ id: 'c-t', kind: 'customer', name: 'Testnet', doc: '', email: '', phone: '', wallet: '', environment: 'testnet' }] })
    })
    unmount()
    const { container, unmount: u2 } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'receivable', contactId: 'c-t', contactName: 'Fulano Silva' })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    u2()
  })

  test('abrir conta via perfil não grava automaticamente', () => {
    let customerId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const r = store().addContact(customerInput())
        customerId = r.ok ? r.id : ''
      })
      unmount()
    }
    const { container, store, unmount } = renderPage(React.createElement(Finance), { kind: 'account', accountKind: 'receivable', contactId: customerId, contactName: 'Fulano Silva' })
    expect(container.querySelector('[role="dialog"]')).toBeDefined()
    expect(store().data.accounts.length).toBe(0)
    unmount()
  })

  test('filtro permite alternar para contas liquidadas', () => {
    let contactId = ''
    let accId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const c = store().addContact(customerInput())
        contactId = c.ok ? c.id : ''
        accId = store().addAccount({ kind: 'receivable', description: 'Conta A', contactId, contactName: 'Fulano Silva', amount: 100, dueDate: '2026-12-01', category: 'Vendas', currency: 'BRL' })
      })
      React.act(() => {
        store().settleAccount(accId)
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'accounts', contactId, label: 'Fulano Silva' })
    // Aba "Em aberto" (padrão): sem contas, mas sem dizer que não há histórico.
    expect(container.textContent).toContain('Nenhuma conta nesta situação')
    clickLabel(container, 'Liquidadas')
    expect(container.querySelector('tbody')?.textContent).toContain('Conta A')
    unmount()
  })

  test('limpeza de filtro restaura a lista completa', () => {
    let aId = ''
    let bId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const a = store().addContact(customerInput())
        const b = store().addContact({ kind: 'customer', name: 'Outro Cliente', doc: '', email: '', phone: '', wallet: '' })
        aId = a.ok ? a.id : ''
        bId = b.ok ? b.id : ''
        store().addAccount({ kind: 'receivable', description: 'Conta A', contactId: aId, contactName: 'Fulano Silva', amount: 100, dueDate: '2026-12-01', category: 'Vendas', currency: 'BRL' })
        store().addAccount({ kind: 'receivable', description: 'Conta B', contactId: bId, contactName: 'Outro Cliente', amount: 50, dueDate: '2026-12-01', category: 'Vendas', currency: 'BRL' })
      })
      unmount()
    }
    const { container, unmount } = renderPage(React.createElement(Finance), { kind: 'accounts', contactId: aId, label: 'Fulano Silva' })
    expect(container.querySelector('tbody')?.textContent).toContain('Conta A')
    expect(container.querySelector('tbody')?.textContent).not.toContain('Conta B')
    clickLabel(container, 'Limpar filtro')
    expect(container.querySelector('tbody')?.textContent).toContain('Conta A')
    expect(container.querySelector('tbody')?.textContent).toContain('Conta B')
    unmount()
  })

  test('duas intenções consecutivas não reutilizam o ID anterior', () => {
    let aId = ''
    let bId = ''
    {
      const { store, unmount } = renderPage(React.createElement('div'))
      React.act(() => {
        const a = store().addContact(customerInput())
        const b = store().addContact({ kind: 'customer', name: 'Cliente B', doc: '', email: '', phone: '', wallet: '' })
        aId = a.ok ? a.id : ''
        bId = b.ok ? b.id : ''
      })
      unmount()
    }
    const { container, setIntent, unmount } = renderPageWithIntent(React.createElement(Sales))
    setIntent({ kind: 'sale', customerId: aId })
    expect([...container.querySelectorAll('select')].some((s) => s.value === aId)).toBe(true)
    setIntent({ kind: 'sale', customerId: bId })
    expect([...container.querySelectorAll('select')].some((s) => s.value === bId)).toBe(true)
    expect([...container.querySelectorAll('select')].some((s) => s.value === aId)).toBe(false)
    unmount()
  })
})

test('Compras recalcula a sugestão por vínculo e preserva o custo digitado até a ação explícita', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { store, container, unmount } = renderPage(React.createElement(Purchases))
  let supplierA = '', supplierB = '', p1 = '', p2 = ''
  React.act(() => {
    const addSupplier = (name: string) => {
      const result = store().addContact({ ...customerInput(), kind: 'supplier', name, doc: '', email: '' })
      if (!result.ok) throw new Error(result.message)
      return result.id
    }
    supplierA = addSupplier('Fornecedor A')
    supplierB = addSupplier('Fornecedor B')
    const item = { name: 'Item', category: 'G', unit: 'un', cost: 10, price: 16, stock: 2, minStock: 0 }
    p1 = store().addProduct({ ...item, sku: '1', purchasePrice: 13 })
    p2 = store().addProduct({ ...item, sku: '2', cost: 5 })
    store().updateSettings({ currency: 'BRL' })
    const table = { productId: p1, unit: 'un', currency: 'BRL', environment: 'mainnet' } as const
    store().saveSupplierCostTable({ ...table, supplierId: supplierA, tiers: [{ minQty: 1, unitCost: 8 }, { minQty: 24, unitCost: 7 }] })
    store().saveSupplierCostTable({ ...table, supplierId: supplierB, tiers: [{ minQty: 24, unitCost: 6 }] })
  })
  const supplier = container.querySelector('select')!
  const product = container.querySelector<HTMLSelectElement>('[aria-label="Produto"]')!
  const qty = container.querySelector<HTMLInputElement>('[aria-label="Quantidade"]')!
  const cost = container.querySelector<HTMLInputElement>('[aria-label="Custo unitário"]')!
  const change = (element: HTMLSelectElement | HTMLInputElement, value: string) => React.act(() => {
    element.value = value
    Simulate.change(element)
  })
  change(supplier, supplierA)
  change(product, p1)
  expect(cost.value).toBe('10')
  change(qty, '12')
  clickLabel(container, 'Adicionar item')
  const second = (label: string) => container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)[1]!
  change(second('Produto'), p1)
  change(second('Quantidade'), '12')
  // Duas linhas de 12 usam a faixa de 12, mesmo que o estoque receba o total consolidado.
  expect([cost.value, second('Custo unitário').value]).toEqual(['8', '8'])
  change(qty, '24')
  expect([cost.value, second('Custo unitário').value]).toEqual(['7', '8'])
  React.act(() => container.querySelectorAll<HTMLButtonElement>('[aria-label="Remover item"]')[1]!.click())
  change(qty, '23')
  expect(cost.value).toBe('8')
  change(qty, '24')
  expect(cost.value).toBe('7')
  expect(container.textContent).toContain('Faixa de Fornecedor A a partir de 24 un')
  change(cost, '7,50')
  change(qty, '2')
  expect(cost.value).toBe('7,50')
  expect(container.textContent).toContain('Custo manual')
  clickLabel(container, 'Usar custo sugerido')
  expect(cost.value).toBe('8')
  change(cost, '11')
  change(supplier, supplierB)
  expect(cost.value).toBe('10')
  expect(container.textContent).not.toContain('Custo manual')
  change(qty, '24')
  expect(cost.value).toBe('6')
  change(cost, '0')
  change(product, p2)
  expect(cost.value).toBe('5')
  change(cost, '0')
  change(qty, '25')
  expect(cost.value).toBe('0')
  change(cost, '4,50')
  clickLabel(container, 'Registrar compra')
  const purchase = store().data.purchases[0]!
  expect(purchase).toMatchObject({ supplierId: supplierB, total: 112.5, items: [{ productId: p2, cost: 4.5, qty: 25 }] })
  expect(store().data.accounts.find(a => a.sourceId === purchase.id)?.amount).toBe(112.5)
  unmount()
})

test('subtotais visíveis de dois produtos a R$ 0,335 fecham com a compra e a conta a pagar', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { store, container, unmount } = renderPage(React.createElement(Purchases))
  try {
    const products: string[] = []
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      for (const sku of ['A', 'B']) {
        products.push(store().addProduct({ sku, name: sku, category: 'G', unit: 'un', cost: 1, price: 2, stock: 0, minStock: 0 }))
      }
    })
    clickLabel(container, 'Adicionar item')
    for (const [i, id] of products.entries()) {
      for (const [field, value] of [['Produto', id], ['Quantidade', '1'], ['Custo unitário', '0,335']]) {
        const input = container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[aria-label="${field}"]`)[i]!
        React.act(() => { input.value = value; Simulate.change(input) })
      }
    }
    const visible = [...container.querySelectorAll('p')].map(p => p.textContent).filter(s => s?.startsWith('Subtotal:'))
    const formTotal = [...container.querySelectorAll('span')].find(s => s.textContent === 'Total da compra')?.nextElementSibling?.textContent
    clickLabel(container, 'Registrar compra')
    const purchase = store().data.purchases[0]!
    expect(purchase.total).toBe(0.67)
    expect(purchase.items.map(i => i.cost)).toEqual([0.335, 0.335])
    expect(store().data.products.map(p => [p.stock, p.cost])).toEqual([[1, 0.335], [1, 0.335]])
    expect(store().data.accounts.find(a => a.sourceId === purchase.id)?.amount).toBe(0.67)
    const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n)
    expect(formTotal).toBe(brl(0.67))
    expect(visible).toEqual([`Subtotal: ${brl(0.34)}`, `Subtotal: ${brl(0.33)}`])
  } finally {
    unmount()
  }
})

test('o PDV mantém o cliente e o vencimento ao vender um carrinho misto no atacado a prazo', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const seed = renderPage(React.createElement('div'))
  let customerId = ''
  React.act(() => {
    const result = seed.store().addContact(customerInput())
    if (!result.ok) throw new Error(result.message)
    customerId = result.id
    const item = { category: 'Geral', unit: 'un', cost: 8, price: 14, stock: 25, minStock: 0 }
    seed.store().addProduct({ ...item, name: 'Caixa', sku: 'CX', wholesalePrice: 12 })
    seed.store().addProduct({ ...item, name: 'Avulso', sku: 'AV', price: 5 })
    seed.store().updateSettings({ currency: 'BRL' })
  })
  seed.unmount()
  const { container, store, unmount } = renderPage(React.createElement(Sales), { kind: 'sale', customerId })
  const cart = container.querySelector<HTMLElement>('#pos-cart')!
  const retail = [...cart.querySelectorAll('button')].find(b => b.textContent === 'Varejo')!
  const total = () => cart.querySelector('.display.num')?.textContent
  expect(retail.getAttribute('aria-pressed')).toBe('true')
  for (let i = 0; i < 10; i++) clickLabel(container, 'Caixa')
  expect(total()).toBe(money(140))
  clickLabel(cart, 'Atacado')
  expect(total()).toBe(money(120))
  clickLabel(container, 'Avulso')
  const [box, single] = cart.querySelectorAll('li')
  expect(box!.textContent).toContain(money(120))
  expect(single!.textContent).toContain(money(5))
  expect(single!.textContent).toContain('Sem preço de atacado · usando varejo')
  expect(cart.querySelectorAll('li')).toHaveLength(2)
  clickLabel(cart, 'Varejo')
  expect(total()).toBe(money(145))
  expect(cart.textContent).not.toContain('Sem preço de atacado')
  clickLabel(cart, 'Atacado')
  React.act(() => box!.querySelector<HTMLButtonElement>('button[aria-label="Diminuir"]')!.click())
  expect(total()).toBe(money(113))
  expect(cart.querySelector('select')?.value).toBe(customerId)
  clickLabel(cart.querySelector<HTMLElement>('[role="group"][aria-label="Pagamento"]')!, 'A prazo')
  const dueDate = cart.querySelector<HTMLInputElement>('input[placeholder="DD/MM/AAAA"]')!
  React.act(() => { dueDate.value = '17/02/2027'; Simulate.change(dueDate) })
  clickLabel(cart, 'Registrar venda a prazo')
  const sale = store().data.sales[0]!
  expect(sale).toMatchObject({
    customerId, method: 'prazo', total: 113, items: [{ qty: 9, price: 12 }, { qty: 1, price: 5 }],
  })
  expect(store().data.accounts.find(a => a.id === sale.accountId)).toMatchObject({
    kind: 'receivable', status: 'open', sourceId: sale.id, contactId: customerId, currency: 'BRL', amount: 113, dueDate: '2027-02-17',
  })
  expect(store().data.entries.some(e => e.sourceId === sale.id)).toBe(false)
  expect(retail.getAttribute('aria-pressed')).toBe('true')
  unmount()
})

test('o PDV e o comprovante distribuem o centavo de dois itens de atacado a 0,335', async () => {
  const { saleNote } = await import('../src/lib/note')
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  React.act(() => {
    store().updateSettings({ currency: 'BRL' })
    for (const sku of ['CA', 'CB']) {
      store().addProduct({ sku, name: sku, category: 'Geral', unit: 'un', stock: 5, minStock: 0,
        cost: 0.10, price: 1, wholesalePrice: 0.335 })
    }
  })
  const cart = container.querySelector<HTMLElement>('#pos-cart')!
  clickLabel(cart, 'Atacado')
  clickLabel(container, 'CA')
  clickLabel(container, 'CB')
  const cartLines = [...cart.querySelectorAll('li .num.text-xs')].map(line => line.textContent?.split(' · ').at(-1))
  const cartTotal = cart.querySelector('.display.num')?.textContent
  clickLabel(cart, 'Registrar e confirmar pagamento')
  const sale = store().data.sales[0]!
  const receipt = new DOMParser().parseFromString(saleNote(sale, store().data.settings), 'text/html')
  const receiptLines = [...receipt.querySelectorAll('table:not(.meta) tbody tr td:last-child')].map(td => td.textContent)
  expect(sale.items.map(i => i.price)).toEqual([0.335, 0.335])
  expect(sale.cogs).toBe(0.20)
  expect(store().data.entries.find(e => e.sourceId === sale.id)).toMatchObject({ type: 'in', amount: 0.67 })
  expect(receipt.querySelector('table:not(.meta) tbody tr td:nth-child(3)')?.textContent).toContain('0,335')
  expect({ cartTotal, saved: sale.total, receiptTotal: receipt.querySelector('.grand .num')?.textContent })
    .toEqual({ cartTotal: money(0.67), saved: 0.67, receiptTotal: money(0.67) })
  expect({ cartLines, receiptLines }).toEqual({
    cartLines: [money(0.34), money(0.33)], receiptLines: [money(0.34), money(0.33)],
  })
  expect(receipt.querySelector('.divergence')).toBeNull()

  const inconsistent = new DOMParser().parseFromString(saleNote({ ...sale, total: 0.68 }, store().data.settings), 'text/html')
  expect(inconsistent.querySelector('.sub .num')?.textContent).toBe(money(0.67))
  expect(inconsistent.querySelector('.grand .num')?.textContent).toBe(money(0.68))
  expect(inconsistent.querySelector('.divergence')?.textContent).toContain(money(0.01))
  unmount()
})

test('o catálogo cadastra um serviço e o PDV usa o mesmo registro na venda mista', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const catalog = renderPage(React.createElement(Services))
  try {
    React.act(() => {
      catalog.store().updateSettings({ currency: 'BRL' })
      catalog.store().addProduct({ sku: 'SHA', name: 'Shampoo', category: 'Geral', unit: 'un', cost: 10, price: 40, wholesalePrice: 35, stock: 2, minStock: 0 })
    })
    clickLabel(catalog.container, 'Novo serviço')
    const form = catalog.container.querySelector<HTMLFormElement>('[role="dialog"] form')!
    for (const [name, value] of Object.entries({ name: 'Corte', category: 'Cabeleireiro', description: 'Corte e finalização', price: '60', duration: '30' })) {
      form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value = value
    }
    React.act(() => Simulate.submit(form))
    expect(catalog.store().data.services[0]).toMatchObject({ name: 'Corte', category: 'Cabeleireiro', description: 'Corte e finalização', durationMinutes: 30 })
    expect(catalog.container.textContent).toContain('Corte e finalização')
  } finally {
    catalog.unmount()
  }
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  try {
    clickLabel(container, 'Shampoo')
    clickLabel(container, 'Serviços')
    expect(container.textContent).not.toContain('Novo serviço')
    clickLabel(container, 'Adicionar ao carrinho')
    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    clickLabel(cart, 'Atacado')
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(95))
    clickLabel(cart, 'Registrar e confirmar pagamento')
    expect(store().data.sales[0]).toMatchObject({ total: 95, items: [{ price: 35 }, { price: 60 }] })
    expect(store().data.products[0]?.stock).toBe(1)
  } finally {
    unmount()
  }
})


test('a Agenda localiza o filtro e o formulário de data no idioma do app', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  setLang('en')
  const { container, unmount } = renderPage(React.createElement(Agenda))
  try {
    const filter = container.querySelector<HTMLInputElement>('input[aria-label="Filter by date"]')
    expect(filter?.placeholder).toBe('MM/DD/YYYY')
    React.act(() => {
      filter!.value = '02/17/2027'
      Simulate.change(filter!)
    })
    expect(filter?.value).toBe('02/17/2027')
    clickLabel(container, 'New appointment')
    const date = container.querySelector<HTMLInputElement>('input[aria-label="Date"]')
    expect(date?.placeholder).toBe('MM/DD/YYYY')
    expect(date?.value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/)
    React.act(() => setLang('pt'))
    expect(filter?.placeholder).toBe('DD/MM/AAAA')
    expect(filter?.value).toBe('17/02/2027')
    expect(date?.placeholder).toBe('DD/MM/AAAA')
  } finally {
    unmount()
    setLang('pt')
  }
})

test('equipamentos do PDV preserva o carrinho ao escolher o formato do comprovante', () => {
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  try {
    React.act(() => {
      store().addProduct({ sku: 'CMP', name: 'Café', category: 'Geral', unit: 'un', cost: 2, price: 10, stock: 3, minStock: 0 })
    })
    clickLabel(container, 'Café')
    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    expect(cart.textContent).toContain('Café')
    const before = store().data
    clickLabel(container, 'Equipamentos do PDV')
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!
    clickLabel(dialog, '80 mm')
    expect(container.querySelector('[role=dialog] [aria-pressed="true"]')?.textContent).toBe('80 mm')
    React.act(() => dialog.querySelector<HTMLButtonElement>('[aria-label="Fechar"]')!.click())
    expect(store().data).toEqual(before)
    expect(cart.textContent).toContain('Café')
    clickLabel(cart, 'Registrar e confirmar pagamento')
    expect(store().data.sales).toHaveLength(1)
    expect(container.textContent).toContain('Imprimir comprovante · 80 mm')
  } finally {
    unmount()
  }
})

test('o PDV digita peso em kg, aplica atacado e mantém a quantidade de produtos vendidos por unidade', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { saleNote } = await import('../src/lib/note')
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  try {
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      store().addProduct({ sku: 'KG', name: 'Castanhas', category: 'Geral', unit: 'kg', saleByWeight: true,
        stock: 1.001, minStock: 0, cost: 20, price: 40, wholesalePrice: 30 })
      store().addProduct({ sku: 'UN', name: 'Sacola', category: 'Geral', unit: 'un',
        stock: 2, minStock: 0, cost: 1, price: 2 })
    })
    clickLabel(container, 'Castanhas')
    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    const finish = [...cart.querySelectorAll('button')].find(button => button.textContent?.includes('Registrar e confirmar pagamento'))!
    const weight = cart.querySelector<HTMLInputElement>('[aria-label="Peso de Castanhas (kg)"]')!
    const changeWeight = (value: string) => React.act(() => { weight.value = value; Simulate.change(weight) })
    expect(finish.disabled).toBe(true)
    for (const invalid of ['0', '0,3501', '1,002', '3e-1']) {
      changeWeight(invalid)
      expect(finish.disabled).toBe(true)
    }
    changeWeight('0,350')
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(14))
    clickLabel(cart, 'Atacado')
    expect(weight.value).toBe('0,350')
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(10.5))
    clickLabel(container, 'Sacola')
    clickLabel(cart, 'Registrar e confirmar pagamento')
    const sale = store().data.sales[0]!
    expect(sale.items[0]).toMatchObject({ qty: 0.35, quantityUnit: 'kg', price: 30 })
    expect(sale.items[1]).toMatchObject({ qty: 1, price: 2 })
    expect(sale.total).toBe(12.5)
    expect(saleNote(sale, store().data.settings)).toContain('0,350 kg')
    expect(saleNote(sale, store().data.settings)).toContain('/kg')
    expect(store().data.products.find(p => p.sku === 'KG')?.stock).toBe(0.651)
    expect(store().data.products.find(p => p.sku === 'UN')?.stock).toBe(1)
    React.act(() => { store().cancelSale(sale.id) })
    expect(store().data.products.find(p => p.sku === 'KG')?.stock).toBe(1.001)
    expect(store().data.products.find(p => p.sku === 'UN')?.stock).toBe(2)
  } finally {
    unmount()
  }
})

test('o cadastro do estoque salva um produto vendido por kg e carrega o modo após recarga', async () => {
  const { Stock } = await import('../src/pages/Stock')
  const { Simulate } = await import('react-dom/test-utils')
  const { container, store, unmount } = renderPage(React.createElement(Stock))
  try {
    clickLabel(container, 'Novo produto')
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!
    const field = (label: string) => [...dialog().querySelectorAll('label')].find(el => el.textContent?.startsWith(label))!
    const change = (input: HTMLInputElement | HTMLSelectElement, value: string) =>
      React.act(() => { input.value = value; Simulate.change(input) })
    change(field('Nome').querySelector('input')!, 'Café a granel')
    clickLabel(dialog(), 'Estoque')
    expect(field('Quantidade disponível').textContent).not.toContain('(kg)')
    expect(field('Unidade de armazenamento')).toBeDefined()
    clickLabel(dialog(), 'Geral')
    const mode = field('Modo de venda').querySelector('select')!
    expect(mode.value).toBe('unit')
    change(mode, 'weight')
    const unit = field('Unidade de medida').querySelector('input')!
    expect(unit.value).toBe('kg')
    expect(unit.readOnly).toBe(true)
    clickLabel(dialog(), 'Estoque')
    expect(field('Embalagem de armazenamento')).toBeDefined()
    for (const [label, value] of [
      ['Quantidade disponível (kg)', '25,500'],
      ['Estoque mínimo (kg)', '0,350'],
      ['Estoque máximo (kg)', '50.125'],
      ['Ponto de reposição (kg)', '8,001'],
    ]) change(field(label).querySelector('input')!, value)
    change(field('Estoque mínimo (kg)').querySelector('input')!, '0,3501')
    expect(dialog().querySelector('[role="alert"]')).not.toBeNull()
    clickLabel(dialog(), 'Salvar')
    expect(store().data.products).toHaveLength(0)
    change(field('Estoque mínimo (kg)').querySelector('input')!, '0,350')
    clickLabel(dialog(), 'Preços')
    change(field('Preço de venda').querySelector('input')!, '40')
    clickLabel(dialog(), 'Salvar')
    expect(store().data.products[0]).toMatchObject({ name: 'Café a granel', unit: 'kg', saleByWeight: true, price: 40, stock: 25.5, minStock: 0.35, maxStock: 50.125, reorderPoint: 8.001 })
  } finally {
    unmount()
  }
  const reloaded = renderPage(React.createElement(Stock))
  try {
    expect(reloaded.store().data.products[0]).toMatchObject({ name: 'Café a granel', unit: 'kg', saleByWeight: true, price: 40, stock: 25.5, minStock: 0.35, maxStock: 50.125, reorderPoint: 8.001 })
  } finally {
    reloaded.unmount()
  }
})

test('o PDV lê uma etiqueta de peso configurada e só altera o carrinho até concluir a venda', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  const label = (sku: string, grams: string) => {
    const body = '20' + sku + grams
    const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0)
    return body + ((10 - sum % 10) % 10)
  }
  try {
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      store().addProduct({ sku: '00123', name: 'Café a granel', category: 'Geral', unit: 'kg',
        saleByWeight: true, stock: 1.001, minStock: 0, cost: 20, price: 40, wholesalePrice: 30 })
      store().addProduct({ sku: '00124', name: 'Café em pacote', category: 'Geral', unit: 'un',
        stock: 10, minStock: 0, cost: 20, price: 40 })
    })
    expect(container.textContent).not.toContain('Ler etiqueta de peso')
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!
    const input = () => dialog().querySelector<HTMLInputElement>('input')!
    const enter = (value: string) => React.act(() => {
      const element = input()
      element.value = value
      Simulate.change(element)
    })
    clickLabel(container, 'Equipamentos do PDV')
    enter('20')
    clickLabel(dialog(), 'Salvar formato')
    expect(localStorage.getItem('gbos:pos-weight-label')).toBe('{"prefix":"20","skuLength":5}')
    React.act(() => dialog().querySelector<HTMLButtonElement>('[aria-label="Fechar"]')!.click())

    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    clickLabel(cart, 'Atacado')
    const before = store().data
    const open = () => clickLabel(container, 'Ler etiqueta de peso')
    const submit = () => React.act(() => Simulate.submit(dialog().querySelector('form')!))
    const valid = label('00123', '00350')
    open()
    for (const code of [valid.slice(0, -1) + ((Number(valid.at(-1)) + 1) % 10),
      label('00123', '00000'), label('99999', '00350'), label('00124', '00350'), label('00123', '01002')]) {
      enter(code)
      submit()
      expect(dialog().querySelector('[role="alert"]')).not.toBeNull()
      expect(cart.querySelectorAll('li')).toHaveLength(0)
      expect(store().data).toEqual(before)
    }

    enter(valid)
    submit()
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(10.5))
    open()
    enter(valid)
    submit()
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(10.5))
    expect(store().data).toEqual(before)
    clickLabel(cart, 'Registrar e confirmar pagamento')
    expect(store().data.sales[0]?.items[0]).toMatchObject({ qty: 0.35, quantityUnit: 'kg', price: 30 })
    expect(store().data.products.find(p => p.sku === '00123')?.stock).toBe(0.651)
  } finally {
    unmount()
  }
})

test('simular a balança preserva o peso manual e os registros da venda', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  try {
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      store().addProduct({ sku: 'KG-SIM', name: 'Farinha', category: 'Geral', unit: 'kg',
        saleByWeight: true, stock: 1, minStock: 0, cost: 20, price: 40 })
    })
    clickLabel(container, 'Farinha')
    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    const weight = cart.querySelector<HTMLInputElement>('[aria-label="Peso de Farinha (kg)"]')!
    React.act(() => { weight.value = '0,250'; Simulate.change(weight) })
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(10))
    const before = store().data
    clickLabel(cart, 'Simular balança')
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!
    clickLabel(dialog(), 'Simular leitura')
    expect(dialog().querySelector('[role="status"]')?.textContent).toContain('0,350 kg')
    expect(dialog().querySelector('[role="status"]')?.textContent).toContain(money(14))
    for (const [scenario, message] of [
      ['unstable', 'Aguarde uma leitura estável.'],
      ['zero', 'O peso deve ser maior que zero.'],
      ['disconnected', 'Balança desconectada.'],
    ]) {
      React.act(() => {
        const select = dialog().querySelector('select')!
        select.value = scenario
        Simulate.change(select)
      })
      clickLabel(dialog(), 'Simular leitura')
      expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(message)
    }
    React.act(() => dialog().querySelector<HTMLButtonElement>('[aria-label="Fechar"]')!.click())
    expect(weight.value).toBe('0,250')
    expect(store().data).toEqual(before)
    clickLabel(cart, 'Registrar e confirmar pagamento')
    expect(store().data.sales[0]?.items[0]?.qty).toBe(0.25)
    expect(store().data.products[0]?.stock).toBe(0.75)
  } finally {
    unmount()
  }
})

test('a captura serial ignora leituras instáveis e só substitui o peso manual após confirmar', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { container, store, unmount } = renderPage(React.createElement(Sales))
  const previous = Object.getOwnPropertyDescriptor(navigator, 'serial')
  const chunks = ['US,0.250 kg\r\nST,0 g\r\nST,3', '50 g\r\n']
  let closed = false
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })
  Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    requestPort: async () => ({
      open: async ({ baudRate }: { baudRate: number }) => expect(baudRate).toBe(9600),
      readable,
      close: async () => { closed = true },
    }),
  } })
  try {
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      store().addProduct({ sku: 'SER', name: 'Aveia', category: 'Geral', unit: 'kg',
        saleByWeight: true, stock: 1, minStock: 0, cost: 20, price: 40 })
    })
    clickLabel(container, 'Equipamentos do PDV')
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!
    clickLabel(dialog(), 'Salvar perfil serial')
    React.act(() => dialog().querySelector<HTMLButtonElement>('[aria-label="Fechar"]')!.click())
    clickLabel(container, 'Aveia')
    const cart = container.querySelector<HTMLElement>('#pos-cart')!
    const input = () => cart.querySelector<HTMLInputElement>('[aria-label="Peso de Aveia (kg)"]')!
    React.act(() => {
      input().value = '0,250'
      Simulate.change(input())
    })
    const before = store().data
    clickLabel(cart, 'Capturar peso')
    await React.act(async () => {
      const button = [...dialog().querySelectorAll('button')].find(b => b.textContent?.includes('Selecionar porta e ler'))!
      button.click()
    })
    expect(closed).toBe(true)
    expect(readable.locked).toBe(false)
    expect(dialog().querySelector('[role="status"]')?.textContent).toBe('0,350 kg')
    expect(input().value).toBe('0,250')
    clickLabel(dialog(), 'Aplicar peso')
    expect(Number(input().value.replace(',', '.'))).toBe(0.35)
    expect(cart.querySelector('.display.num')?.textContent).toBe(money(14))
    expect(store().data).toEqual(before)
  } finally {
    unmount()
    if (previous) Object.defineProperty(navigator, 'serial', previous)
    else Reflect.deleteProperty(navigator, 'serial')
  }
})

test('Compras converte embalagens para kg e mantém linhas por unidade na mesma compra', async () => {
  const { Simulate } = await import('react-dom/test-utils')
  const { container, store, unmount } = renderPage(React.createElement(Purchases))
  try {
    let kg = '', unit = ''
    React.act(() => {
      store().updateSettings({ currency: 'BRL' })
      kg = store().addProduct({ sku: 'PKG', name: 'Café', category: 'Geral', unit: 'kg', saleByWeight: true,
        stock: 0, minStock: 0, cost: 10, price: 40 })
      unit = store().addProduct({ sku: 'UN', name: 'Sacola', category: 'Geral', unit: 'un',
        stock: 2, minStock: 0, cost: 2, price: 4 })
    })
    const input = (label: string) => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
    const change = (element: HTMLInputElement | HTMLSelectElement, value: string) => React.act(() => {
      element.value = value
      Simulate.change(element)
    })
    change(container.querySelector<HTMLSelectElement>('select[aria-label="Produto"]')!, kg)
    const field = (label: string) => [...container.querySelectorAll('label')].find(el => el.textContent?.startsWith(label))!
    change(field('Comprar em').querySelector('select')!, 'package')
    change(input('Quantidade de embalagens'), '2')
    change(field('Peso líquido por embalagem (kg)').querySelector('input')!, '25,000')
    change(input('Custo por embalagem'), '500')
    expect(container.textContent).toContain('50 kg')
    change(input('Quantidade de embalagens'), '2,5')
    clickLabel(container, 'Registrar compra')
    expect(store().data.purchases).toHaveLength(0)
    change(input('Quantidade de embalagens'), '2')
    clickLabel(container, 'Adicionar item')
    change(container.querySelectorAll<HTMLSelectElement>('select[aria-label="Produto"]')[1]!, unit)
    change(input('Quantidade'), '3')
    clickLabel(container, 'Registrar compra')
    expect(store().data.purchases[0]).toMatchObject({ total: 1006, items: [
      { qty: 50, cost: 20, quantityUnit: 'kg', packaging: { count: 2, kgPerPackage: 25, pricePerPackage: 500 } },
      { qty: 3, cost: 2 },
    ] })
    expect(store().data.accounts[0]).toMatchObject({ amount: 1006, kind: 'payable', status: 'open' })
    expect(store().data.products.find(p => p.id === kg)).toMatchObject({ stock: 50, cost: 20 })
    expect(store().data.products.find(p => p.id === unit)?.stock).toBe(5)
  } finally {
    unmount()
  }
})
