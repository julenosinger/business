import { test, expect, beforeEach } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { specialties, scopes } from '../src/lib/ai-contract'
import {
  tools,
  validInput,
  validReport,
  isStale,
  type ToolInput,
  type Field,
  type ToolReport,
} from '../src/lib/business-tools'
import type { Account, AppData } from '../src/lib/types'
GlobalRegistrator.register()
const { postEvent } = await import('../src/lib/accounting/engine')
const { emptyData } = await import('../src/lib/store')
const { gatewayConfigFor } = await import('../src/lib/gateway-config')
const { snapshotReport } = await import('../src/lib/business-snapshot')
const { recordRun, readRuns } = await import('../src/lib/business-runs')
const { ResultView } = await import('../src/components/chat/BusinessToolsPanel')
const { currentScope, canAdopt, adoptPrevious } = await import('../src/lib/ai-profile')
const { aiWorkspaceScope, workspaceKey, putRecord } = await import('../src/lib/ai-storage')
const { draftAgent, saveAgent, readAgents } = await import('../src/lib/agent-workspace')
const { createChatApi } = await import('../server/chat')
const { SessionStore } = await import('../server/session')
const timestamp = '2026-12-02T12:00:00.000Z',
  date = '2026-12-02'
const input = (tool: ToolInput['tool']): ToolInput => ({
  version: 1,
  id: crypto.randomUUID(),
  org: 'sample',
  workspace: 'sample',
  agent: 'template:' + tool,
  tool,
  currency: 'USDC',
  from: '2026-12-01',
  to: date,
})
const row = (r: ToolReport, key: Field) => r.rows.find((v) => v.key === key)!
const run = (d: AppData, tool: ToolInput['tool']) =>
  snapshotReport(d, input(tool), 'sample', scopes[tool], new Date(timestamp))
function fixture() {
  const d = emptyData()
  d.ledger.orgId = 'sample'
  d.settings.currency = 'USDC'
  d.settings.accountingTimeZone = 'UTC'
  d.products = [
    {
      id: 'p',
      name: 'Fixture',
      category: 'item',
      unit: 'ea',
      price: 0.08,
      costCurrency: 'USDC', cost: 0.05,
      sku: 'private-sku',
      stock: 96,
      minStock: 10,
      environment: 'mainnet',
    },
  ]
  d.moves = [
    ['start', 100, 'in'],
    ['purchase', 10, 'in'],
    ['sold', 14, 'out'],
  ].map(([id, qty, kind]) => ({
    id: String(id),
    qty: Number(qty),
    kind: kind as 'in' | 'out',
    productId: 'p',
    date,
    note: 'fixture',
    environment: 'mainnet',
  }))
  d.sales = [
    {
      id: 'sale',
      currency: 'USDC',
      date,
      customerName: 'private-customer',
      items: [{ productId: 'p', name: 'item', qty: 14, cost: 0.05, price: 0.08 }],
      total: 1.12,
      cogs: 0.7,
      method: 'usdc',
      environment: 'mainnet',
    },
  ]
  d.purchases = [
    {
      id: 'purchase',
      date,
      createdAt: timestamp,
      items: [{ productId: 'p', name: 'Fixture', sku: 'p', qty: 10, cost: 0.05 }],
      total: 0.5,
      stockPosted: true,
      supplierName: 'private-supplier',
      environment: 'mainnet',
    },
  ]
  const cfg = gatewayConfigFor('mainnet'),
    wallet = '0x' + '1'.repeat(40),
    recipient = '0x' + '2'.repeat(40)
  ;['0.02', '0.02', '0.01'].forEach((amount, i) => {
    const account: Account = {
      id: 'salary-' + i,
      kind: 'payable',
      description: 'private payroll name',
      contactName: 'private contact',
      source: 'payroll',
      category: 'salary',
      dueDate: date,
      amount: Number(amount),
      currency: 'USDC',
      environment: 'mainnet',
      status: 'open',
    }
    d.accounts.push(account)
    const hash = '0x' + String(i + 1).repeat(64)
    d.treasuryOps.push({
      id: 'out-' + i,
      kind: 'spend',
      accountId: account.id,
      date: timestamp,
      amount,
      wallet,
      recipient,
      chain: 'Arc',
      destChain: 'Arc',
      note: 'private-note',
      txHash: hash,
      status: 'confirmed',
      accountingStatus: 'requires_review',
      reviewReason: 'funding_identity',
      receiptEvidence: {
        to: recipient,
        amountMinor: i === 2 ? '10000' : '20000',
        chainId: 5042,
        txHash: hash,
        blockNumber: '100',
        gatewayProof: {
          kind: 'spend',
          contract: cfg.gatewayMinter,
          depositor: wallet,
          blockHash: '0x' + 'b'.repeat(64),
          logIndex: i,
        },
      },
    })
  })
  return d
}
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
for (const tool of specialties)
  test('registry and snapshot / ' + tool, () => {
    const d = fixture(),
      before = JSON.stringify(d),
      r = run(d, tool)
    expect(validReport(r, r.input, 'browser_snapshot')).toBe(true)
    expect(r.rows.map((v) => v.key)).toEqual(tools[tool].keys)
    expect(new Set(r.rows.map((v) => v.key)).size).toBe(r.rows.length)
    expect(r.rows.every((v) => v.value === null || v.provenance === 'browser_snapshot')).toBe(true)
    expect(JSON.stringify(d)).toBe(before)
    expect(JSON.stringify(r)).not.toContain('private')
  })
test('ERP business cycle agrees across Finance, BI, Executive, Sales, Inventory and Payroll', () => {
  const d = fixture()
  for (const tool of ['sales', 'intelligence', 'executive'] as const) {
    const r = run(d, tool)
    expect(row(r, 'revenue').value).toBe('1120000')
    expect(row(r, 'gross').value).toBe('420000')
    if (tool !== 'executive') {
      expect(row(r, 'cost').value).toBe('700000')
      expect(row(r, 'margin').value).toBe('37.5000')
    }
  }
  const stock = run(d, 'inventory')
  expect(row(stock, 'stock').value).toBe('96')
  expect(row(stock, 'inventory').value).toBe('4800000')
  const pay = run(d, 'payroll')
  expect(row(pay, 'salaries').value).toBe('50000')
  expect(row(pay, 'paidSalary').value).toBe('50000')
  expect(row(pay, 'identity').value).toBe('3')
  expect(row(pay, 'payrollReview').value).toBe('3')
  expect(row(run(d, 'treasury'), 'sent').value).toBe('50000')
  expect(row(run(d, 'treasury'), 'available').quality).toBe('unavailable')
  expect(run(d, 'finance').rows.find((x) => x.key === 'payable')?.value).toBe('50000')
  expect(d.accounts.every((a) => a.status === 'open' && !a.settlements?.length)).toBe(true)
})
test('partial allocations, currencies, untrusted movement status and missing proof', () => {
  const d = fixture()
  d.accounts[0].settlements = [{ id: 'part', sequence: 1, amount: 0.005, date }]
  d.accounts[1].currency = 'EUR'
  d.accounts[2].currency = undefined
  expect(row(run(d, 'payroll'), 'salaries')).toMatchObject({ value: '15000', quality: 'incomplete', currency: 'USDC' })
  d.treasuryOps[0].receiptEvidence!.amountMinor = '1'
  d.treasuryOps[1].status = 'pending'
  expect(row(run(d, 'payroll'), 'paidSalary')).toMatchObject({ value: '10000', quality: 'incomplete' })
  expect(row(run(d, 'treasury'), 'pending').value).toBe('1')
  d.treasuryOps.push({ ...d.treasuryOps[2], id: 'same-evidence' })
  expect(row(run(d, 'treasury'), 'sent').value).toBe('10000')
})
test('report bounds, stale source, foreign scope and manipulated snapshots', () => {
  const d = fixture(),
    q = input('sales')
  for (const bad of [
    { from: '2026-02-31' },
    { to: '2028-01-01' },
    { org: '' },
    { version: 2 },
    { financialValue: '1' },
    { currency: 'constructor' },
  ])
    expect(validInput({ ...q, ...bad })).toBe(false)
  expect(() => snapshotReport(d, { ...q, workspace: 'foreign' }, 'foreign', scopes.sales)).toThrow()
  expect(() => snapshotReport(d, q, 'sample', [])).toThrow()
  expect(() => snapshotReport(d, { ...q, agent: 'template:payroll' }, 'sample', scopes.sales)).toThrow()
  const r = run(d, 'sales')
  expect(validReport({ ...r, internal: 'unexpected' }, r.input, 'browser_snapshot')).toBe(false)
  expect(
    validReport(
      { ...r, rows: r.rows.map((v) => (v.key === 'revenue' ? { ...v, currency: 'EUR' } : v)) },
      r.input,
      'browser_snapshot',
    ),
  ).toBe(false)
  expect(isStale(r, Date.parse(timestamp) + 300001)).toBe(true)
  expect(validReport({ ...r, source: 'server_verified' }, r.input, 'server_verified')).toBe(false)
  expect(validReport(r, { ...r.input, id: 'another' }, 'browser_snapshot')).toBe(false)
  d.sales[0].total = 0.4
  expect(row(run(d, 'sales'), 'gross').value).toBe('-300000')
  d.sales[0].cogs = NaN
  expect(row(run(d, 'sales'), 'gross').value).toBeNull()
})
test('missing FX, incomplete merchandise cost and empty denominators are explicit', () => {
  const d = fixture()
  const salary = postEvent(
    d.ledger,
    {
      orgId: 'sample',
      type: 'payroll.accrued',
      source: { module: 'payroll', recordId: 'fixture' },
      environment: 'mainnet',
      confirmation: 'confirmed',
      idempotencyKey: 'salary-brl',
      currency: 'BRL',
      amountMinor: '500',
      accountingDate: date,
      occurredAt: timestamp,
      payload: { accountId: 'salary-0', month: '2026-12' },
    },
    { now: timestamp, actor: { kind: 'user', role: 'owner', id: 'fixture' } },
  )
  expect(salary.ok).toBe(true)
  d.ledger = salary.ledger
  expect(row(run(d, 'intelligence'), 'net').quality).toBe('incomplete')
  d.entries.push({
    id: 'goods',
    type: 'in',
    description: 'sale',
    category: 'Venda de mercadorias',
    amount: 1,
    date,
    environment: 'mainnet',
  })
  expect(row(run(d, 'executive'), 'gross').value).toBeNull()
  d.sales = []
  expect(row(run(d, 'sales'), 'margin').value).toBeNull()
})
test('operational receipt lines respect the period and distinguish partial and mixed units', () => {
  const d = fixture()
  d.receipts = [
    {
      id: 'r',
      orgId: 'sample',
      shipmentId: 's',
      purchaseId: 'p',
      lines: [
        {
          itemId: 'line',
          productId: 'p',
          name: 'hidden',
          sku: 'private',
          expectedQty: 10,
          receivedQty: 4,
          acceptedQty: 4,
          damagedQty: 0,
          discrepancy: 'short',
        },
      ],
      stockMode: 'posted',
      notes: '',
      receivedAt: timestamp,
      receivedBy: 'private',
      environment: 'mainnet',
    },
  ]
  expect(row(run(d, 'logistics'), 'accepted').value).toBe('4')
  expect(row(run(d, 'logistics'), 'expected').value).toBe('10')
  expect(row(run(d, 'procurement'), 'discrepancies').value).toBe('1')
  d.products.push({ ...d.products[0], id: 'kg', unit: 'kg' })
  expect(row(run(d, 'inventory'), 'stock').value).toBeNull()
  d.receipts[0].orgId = 'foreign'
  expect(row(run(d, 'logistics'), 'accepted').value).toBe('0')
})
test('receipt history is scoped and deduplicated; structured UI preserves full atomic amounts', () => {
  const r = run(fixture(), 'sales')
  recordRun('sample', r)
  recordRun('sample', r)
  expect(readRuns('sample')).toHaveLength(1)
  expect(readRuns('other')).toEqual([])
  expect(() => recordRun('other', r)).toThrow()
  expect(() => recordRun('sample', { ...r, generatedAt: '2026-12-03T01:00:00Z' })).toThrow()
  const html = renderToStaticMarkup(createElement(ResultView, { r, now: Date.parse(timestamp) }))
  expect(html).toContain('1.120000 USDC')
  expect(html).toContain('37.5000%')
  expect(html).toContain('/sales')
  expect(html).toContain(r.input.id)
})
test('same-name profiles require an explicit single-owner adoption; retry preserves original records', async () => {
  const a = emptyData()
  a.ledger.orgId = 'local'
  a.settings.aiWorkspaceId = crypto.randomUUID()
  const b = { ...a, settings: { ...a.settings, aiWorkspaceId: crypto.randomUUID() } }
  const first = currentScope(a),
    second = currentScope(b),
    old = aiWorkspaceScope('local', a.settings.company)
  expect(first).not.toBe(second)
  expect(currentScope(JSON.parse(JSON.stringify(a)))).toBe(first)
  const agent = draftAgent('inventory', 'Original planner')
  saveAgent(old, agent)
  putRecord(old, 'chat', { id: 'previous', title: 'Original', createdAt: timestamp, messages: [] })
  localStorage.setItem(workspaceKey(old) + 'routing', 'auto')
  localStorage.setItem(workspaceKey(old) + 'imported:agents', '1')
  sessionStorage.setItem(workspaceKey(old) + 'active', 'previous')
  localStorage.setItem('gbos:v1', JSON.stringify(a))
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_n: string, fn: () => void) => fn() },
  })
  expect(readAgents(first)).toEqual([])
  expect(canAdopt(a)).toBe(true)
  await adoptPrevious(a)
  expect(readAgents(first)).toEqual([agent])
  expect(readAgents(old)).toEqual([agent])
  expect(readAgents(second)).toEqual([])
  expect(canAdopt(b)).toBe(false)
  expect(canAdopt(a)).toBe(false)
  expect(sessionStorage.getItem(workspaceKey(first) + 'active')).toBe('previous')
  expect(localStorage.getItem(workspaceKey(first) + 'imported:agents')).toBe('1')
  expect(localStorage.getItem(workspaceKey(first) + 'routing')).toBe('auto')
  await expect(adoptPrevious(b)).rejects.toThrow()
})
test('a provider response verifies only that authenticated session and provider/model', async () => {
  const sessions = new SessionStore(),
    first = sessions.create('sample'),
    second = sessions.create('sample')
  const chat = createChatApi({
    sessions,
    provider: {
      id: 'openai',
      model: 'fixture',
      async generate() {
        return 'synthetic test'
      },
    },
  })
  await chat.chat(first.id, { message: 'fixture' })
  expect(chat.status(first.id, true).workspace?.verifiedAt).toBeTruthy()
  expect(chat.status(second.id, true).workspace?.verifiedAt).toBeNull()
  sessions.revoke(first.id)
  expect(chat.status(first.id, true).authenticated).toBe(false)
})

test('real Store opening, purchase and sale agree with the Copilot after reload', async () => {
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const { StoreProvider, useStore } = await import('../src/lib/store')
  let store: ReturnType<typeof useStore>
  function Capture() {
    store = useStore()
    return null
  }
  const mount = () => {
    const root = createRoot(document.createElement('div'))
    act(() => root.render(createElement(StoreProvider, null, createElement(Capture))))
    return root
  }
  let root = mount()
  try {
    let product = ''
    act(() => {
      product = store.addProduct({
        sku: 'synthetic',
        name: 'Synthetic',
        unit: 'ea',
        category: 'goods',
        cost: 0.05,
        price: 0.08,
        stock: 100,
        minStock: 0,
      })
    })
    act(() => {
      expect(
        store.recordPurchase({
          intentId: 'warehouse-test',
          paidNow: false,
          dueDate: '2027-01-01',
          items: [{ productId: product, qty: 10, cost: 0.05 }],
        }),
      ).toBe(true)
    })
    act(() => {
      store.recordSale({ method: 'usdc', items: [{ productId: product, qty: 14, price: 0.08 }] })
    })
    const expected = JSON.parse(JSON.stringify(store!.data))
    expected.ledger.purchaseOrders ??= []
    const read = (tool: ToolInput['tool']) => {
      const d = store!.data
      const q = {
        ...input(tool),
        org: d.ledger.orgId,
        workspace: currentScope(d),
        currency: d.settings.currency,
        from: d.sales[0].date,
        to: d.sales[0].date,
      }
      return snapshotReport(d, q, q.workspace, scopes[tool])
    }
    for (let pass = 0; pass < 2; pass++) {
      expect(row(read('sales'), 'gross').value).toBe('420000')
      expect(row(read('inventory'), 'inventory').value).toBe('4800000')
      expect(row(read('inventory'), 'stock').value).toBe('96')
      const restored = JSON.parse(JSON.stringify(store!.data))
      restored.ledger.purchaseOrders ??= []
      expect(restored).toEqual(expected)
      if (pass === 0) {
        act(() => root.unmount())
        root = mount()
      }
    }
  } finally {
    act(() => root.unmount())
  }
})

test('modern chat denies a same-name generic ledger without its server-bound workspace', async () => {
  const sessions = new SessionStore(),
    session = sessions.create('local')
  const { analysisContext } = await import('../src/lib/agent-context')
  const d = fixture()
  d.ledger.orgId = 'local'
  d.settings.aiWorkspaceId = crypto.randomUUID()
  const context = analysisContext(
    d,
    { agent: 'template:inventory', mode: 'inventory', instructions: '', model: '', provider: 'default' },
    ['inventory'],
  )
  const chat = createChatApi({ sessions, provider: null })
  const previous = process.env.GBOS_AI_WORKSPACE_ID
  try {
    process.env.GBOS_AI_WORKSPACE_ID = '~' + crypto.randomUUID()
    await expect(chat.chat(session.id, { message: 'summary', context })).rejects.toThrow()
    process.env.GBOS_AI_WORKSPACE_ID = currentScope(d)
    expect(await chat.chat(session.id, { message: 'summary', context })).toMatchObject({ unavailable: true })
  } finally {
    if (previous === undefined) delete process.env.GBOS_AI_WORKSPACE_ID
    else process.env.GBOS_AI_WORKSPACE_ID = previous
  }
})

test('aging is based on outstanding amounts and forecast uses today through day 29 only',()=>{
  const d=fixture()
  const a=d.accounts[0]
  d.accounts=[
    {...a,id:'r1',source:'sale',kind:'receivable',contactId:'c1',amount:0.12,dueDate:'2026-10-31'},
    {...a,id:'r2',source:'sale',kind:'receivable',contactId:'c1',amount:0.13,dueDate:'2026-12-01'},
    {...a,id:'r3',source:'sale',kind:'receivable',amount:0.05,dueDate:date},
    {...a,id:'p1',amount:0.03,dueDate:'2026-12-31'},
    {...a,id:'p2',amount:0.06,dueDate:'2027-01-01'},
    {...a,id:'p3',amount:0.8,status:'paid',dueDate:date},
  ]
  const r=run(d,'finance')
  expect(row(r,'openCustomers').value).toBe('1')
  expect(row(r,'overdueAR').value).toBe('250000')
  expect(row(r,'lateAR30').value).toBe('120000')
  expect(row(r,'expectedCash').value).toBe('20000')
  expect(JSON.stringify(r)).not.toContain('private contact')
  d.accounts[3].currency=undefined
  expect(row(run(d,'finance'),'expectedCash').value).toBeNull()
  d.accounts[4].dueDate='invalid'
  expect(row(run(d,'finance'),'overdueAR').quality).toBe('incomplete')
})
test('balance sheet closes by currency and turnover uses both posted inventory positions',()=>{
  const d=fixture()
  const book=(id:string,day:string,debit:string,credit:string,amountMinor:string):AppData['ledger']['journal'][number]=>({
    id,eventId:id,idempotencyKey:id,orgId:'sample',environment:'mainnet',currency:'USDC',accountingDate:day,postedAt:timestamp,
    memo:'',links:{},postedBy:{kind:'user',role:'owner',id:'fixture'},
    lines:[{accountCode:debit,side:'debit',amountMinor},{accountCode:credit,side:'credit',amountMinor}]
  })
  const open=book('opening','2026-11-30','1200','3900','10000000')
  const cogs=book('sale',date,'5000','1200','200000')
  d.ledger.journal=[open,cogs,{...open,id:'brl',currency:'BRL'},{...open,id:'other',orgId:'other'}]
  const r=run(d,'accounting')
  expect(row(r,'assets').value).toBe('9800000')
  expect(row(r,'equity').value).toBe('9800000')
  expect(row(r,'statementGap').value).toBe('0')
  expect(row(r,'turnover').value).toBe('0.0202')
  expect(row(r,'foreignBooks').value).toBe('1')
  expect(row(r,'turnover').refs).toContain('opening')
  d.sales[0].cogsStatus='pending_review'
  expect(row(run(d,'accounting'),'turnover').value).toBeNull()
  cogs.lines[1].amountMinor='400000'
  expect(row(run(d,'accounting'),'assets').value).toBeNull()
})
test('old stored report widths reopen without admitting truncated wire reports',async()=>{
  const {restoredReport}=await import('../src/lib/business-tools')
  const d=fixture()
  for(const [name,width] of Object.entries({finance:7,accounting:6,sales:9,procurement:7,intelligence:9,executive:10})){
    const r=run(d,name as ToolInput['tool'])
    r.rows=r.rows.slice(0,width)
    expect(validReport(r,r.input,r.source)).toBe(false)
    expect(restoredReport(r,r.input,r.source)?.rows[width].quality).toBe('unavailable')
    expect(restoredReport({...r,rows:r.rows.slice(1)},r.input,r.source)).toBeNull()
  }
})
test('general conversation sends no implicit dataset, evidence is scoped to the requested report',async()=>{
  const {dataScope,questionTool}=await import('../src/lib/enterprise/intelligence')
  const {analysisContext,reportForCopilot}=await import('../src/lib/agent-context')
  const {validAnalysis}=await import('../src/lib/ai-contract')
  expect(questionTool('Quais contas estão vencidas?')).toBe('finance')
  expect(questionTool('What is inventory turnover?')).toBe('accounting')
  expect(dataScope(questionTool('Hi'),scopes.sales)).toEqual([])
  expect(dataScope('accounting',scopes.sales)).toEqual([])
  const d=fixture()
  const selection={agent:'general',mode:'general',provider:'default',model:'',instructions:''} as const
  const ctx=analysisContext(d,selection,dataScope('finance',scopes.finance),new Date(timestamp))
  expect(reportForCopilot(d,ctx,'finance')?.input.tool).toBe('finance')
  expect(reportForCopilot(d,ctx,'tax')).toBeUndefined()
  d.products[0].costCurrency=null
  const unresolved=analysisContext(d,selection,scopes.inventory,new Date(timestamp))
  expect(validAnalysis(unresolved)).toBe(true)
  expect(unresolved.data.inventory).toBeUndefined()
})
