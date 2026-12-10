import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData, Account, TreasuryOp } from '../src/lib/types'
import type { Store } from '../src/lib/store'
GlobalRegistrator.register()
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { emptyData, StoreProvider, useStore } = await import('../src/lib/store')
const { paymentPrefill, salaryAuthorization, attributable, payrollNeedsProof } =
  await import('../src/lib/payroll-payment')
const { recoverPayroll } = await import('../src/lib/accounting/payroll-recovery')
const { treasuryMovements, movementPeriod } = await import('../src/lib/treasury-movement')
const { treasuryReportKpis } = await import('../src/lib/accounting/treasury-reports')
const { closePeriod } = await import('../src/lib/accounting/engine')
const registeredGateway = (await import('../src/lib/gateway-config')).gatewayConfigFor('mainnet')
const at = '2026-12-01T10:00:00.000Z',
  wallet = '0x' + '1'.repeat(40),
  beneficiary = '0x' + '2'.repeat(40)
const ctx = { actor: { kind: 'user' as const, role: 'owner' as const, id: 'owner' }, now: at }
function fixture(): { d: AppData; a: Account; op: TreasuryOp } {
  const d = emptyData()
  d.settings.currency = 'USDC'
  d.settings.treasuryRecipients = { mainnet: wallet }
  d.employees = [
    {
      id: 'employee',
      environment: 'mainnet',
      name: 'E',
      admission: '2026-01-01',
      role: 'r',
      active: true,
      salary: 0.005,
      wallet: beneficiary,
    },
  ]
  const a: Account = {
    id: 'salary',
    employeeId: 'employee',
    environment: 'mainnet',
    kind: 'payable',
    amount: 0.005,
    currency: 'USDC',
    category: 'Folha de pagamento',
    dueDate: '2027-01-05',
    source: 'payroll',
    description: 'Salary - 2026-12',
    contactName: 'E',
    status: 'open',
    paymentNetwork: 'mainnet',
  }
  d.accounts = [a]
  const op: TreasuryOp = {
    id: 'payment',
    kind: 'spend',
    chain: 'Arc',
    destChain: 'Arc',
    amount: '0.005',
    wallet,
    recipient: beneficiary,
    accountId: a.id,
    status: 'pending',
    note: 'salary',
    date: at,
  }
  return { d, a, op }
}
test('USDC payroll prefill is six-decimal and preserves outstanding partial salary', () => {
  const { a, d, op } = fixture()
  expect(paymentPrefill(d, a)).toBe('0.005000')
  a.settlements = [{ id: 's', sequence: 1, date: '2026-12-01', amount: 0.002 }]
  expect(paymentPrefill(d, a)).toBe('0.003000')
  expect(salaryAuthorization(d, a.id, { ...op, amount: '0.003001' }, at)).toBeUndefined()
  expect(salaryAuthorization(d, a.id, { ...op, amount: '0.001001' }, at)?.amountMinor).toBe('1001')
})
test('authorization rejects excess, wrong beneficiary, wrong period identity and another live reservation', () => {
  const { a, d, op } = fixture()
  for (const invalid of [{ amount: '0.010000' }, { recipient: wallet }, { amount: '0.0000001' }])
    expect(salaryAuthorization(d, a.id, { ...op, ...invalid }, at)).toBeUndefined()
  d.accounts.push({ ...a, id: 'second' })
  expect(salaryAuthorization(d, a.id, op, at)).toBeUndefined()
  d.accounts.pop()
  d.treasuryOps = [op]
  expect(salaryAuthorization(d, a.id, op, at)).toBeUndefined()
})
test('per-payment funding document cannot be reused with another organization, payer or hash', () => {
  const { d, op } = fixture()
  op.wallet = beneficiary
  op.txHash = '0x' + 'a'.repeat(64)
  expect(attributable(d, op)).toBe(false)
  op.fundingDocument = { depositor: beneficiary, orgId: d.ledger.orgId, reference: 'receipt A', txHash: op.txHash }
  expect(attributable(d, op)).toBe(true)
  expect(attributable(d, { ...op, txHash: '0x' + 'b'.repeat(64) })).toBe(false)
  expect(attributable(d, { ...op, fundingDocument: { ...op.fundingDocument, orgId: 'foreign' } })).toBe(false)
})
test('accrual follows competence with one expense, independent of manual paid flag, and respects closure', () => {
  const { d, a, op } = fixture()
  a.status = 'paid'
  a.settlements = [{ id: 's', amount: a.amount, date: '2026-12-01', sequence: 1 }]
  d.treasuryOps = [op]
  expect(payrollNeedsProof(d, a)).toBe(true)
  const action = { kind: 'salary_accrual' as const, id: a.id, document: 'Approved payslip' }
  const closed = { ...d, ledger: closePeriod(d.ledger, '2026-12', 'mainnet', ctx).ledger }
  expect(recoverPayroll(closed, action, ctx)).toBe(closed)
  const next = recoverPayroll(d, action, ctx)
  expect(next.ledger.journal.at(-1)?.lines.map((l) => l.accountCode)).toEqual(['5110', '2100'])
  expect(recoverPayroll(next, action, ctx)).toBe(next)
  expect(treasuryReportKpis(next, 'mainnet', { from: '2026-12-01', to: '2026-12-31', label: 'month' }).opex).toBe(
    0.005,
  )
})
test('pending principal is counted separately by period and depositor', () => {
  const { op } = fixture()
  const ops = [
    { ...op, txHash: '0x' + 'a'.repeat(64) },
    { ...op, id: 'draft', wallet: beneficiary },
    { ...op, id: 'old', date: '2026-10-01T12:00:00Z' },
  ]
  for (const days of [7, 30, 90] as const) {
    const all = movementPeriod(treasuryMovements(ops, []), days, new Date(at))
    expect(all.recorded).toBe(days === 90 ? 3 : 2)
    expect(all.operations).toBe(0)
    expect(all.pendingPrincipal).toBe(5000n)
    expect(movementPeriod(treasuryMovements(ops, [], beneficiary), days, new Date(at)).recorded).toBe(1)
  }
})
test('Store generates once, reserves once before signing, blocks premature cash and preserves identity after reload', async () => {
  const { d, op } = fixture()
  d.accounts = []
  d.ledger.flags.adapters.payables = true
  d.ledger.flags.adapters.payroll = false
  localStorage.setItem('gbos:v1', JSON.stringify(d))
  let s: Store
  function Capture() {
    s = useStore()
    return null
  }
  const container = document.createElement('div')
  let root = createRoot(container)
  const mount = () =>
    React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  mount()
  React.act(() => {
    s.runPayroll('2026-12', '2027-01-05')
    s.runPayroll('2026-12', '2027-01-05')
  })
  const generated = s!.data.accounts[0]
  expect(s!.data.accounts.length).toBe(1)
  expect(s!.data.ledger.events.filter((e) => e.type === 'payroll.accrued' && e.status === 'posted')).toHaveLength(1)
  const payment = { ...op, accountId: generated.id, amount: '0.005000' }
  let results: (string | undefined)[] = []
  await React.act(async () => {
    results = await Promise.all([s.reserveSalary(payment), s.reserveSalary(payment)])
  })
  expect(results.filter(Boolean)).toHaveLength(1)
  React.act(() => {
    s.settleAccount(generated.id)
    s.settleAccountPartial(generated.id, 0.001)
  })
  expect(s!.data.accounts[0].status).toBe('open')
  expect(s!.data.entries).toHaveLength(0)
  const id = results.find(Boolean)!
  await React.act(async () => {
    expect(await s.submitSalary(id, { txHash: '0x' + 'a'.repeat(64) })).toBe(true)
  })
  React.act(() => root.unmount())
  root = createRoot(container)
  mount()
  expect(s!.data.treasuryOps).toHaveLength(1)
  expect(s!.data.treasuryOps[0].id).toBe(id)
  await React.act(async () => {
    expect(await s.reserveSalary(payment)).toBeUndefined()
  })
  expect(s!.data.accounts[0].status).toBe('open')
  React.act(() => root.unmount())
})

test('verified partial payroll debits 2100 once, keeps remainder open and rejects mismatched beneficiary', () => {
  const { d, a, op } = fixture()
  a.competence = '2026-12'
  d.ledger.flags.adapters.payables = true
  d.ledger.flags.adapters.payroll = false
  const accrued = recoverPayroll(d, { kind: 'salary_accrual', id: a.id, document: 'Signed payslip' }, ctx)
  const hash = '0x' + 'a'.repeat(64)
  const verified: TreasuryOp = {
    ...op,
    status: 'confirmed',
    txHash: hash,
    amount: '0.002',
    receiptEvidence: {
      to: beneficiary,
      amountMinor: '2000',
      chainId: 5042,
      txHash: hash,
      accountId: a.id,
      blockNumber: '233',
      gatewayProof: {
        kind: 'spend',
        contract: '0x' + '0'.repeat(40),
        depositor: wallet,
        logIndex: 2,
        blockHash: '0x' + 'b'.repeat(64),
      },
    },
  }
  const cfg = registeredGateway
  verified.receiptEvidence!.gatewayProof!.contract = cfg.gatewayMinter
  localStorage.setItem('gbos:v1', JSON.stringify({ ...accrued, treasuryOps: [verified] }))
  let store: Store
  function Capture() {
    store = useStore()
    return null
  }
  const root = createRoot(document.createElement('div'))
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  const wrong = { ...store!.data, accounts: [{ ...a, payrollBeneficiary: '0x' + '3'.repeat(40) }] }
  React.act(() => store.importData(wrong))
  React.act(() => {
    store.reconcileAccounting(op.id)
  })
  expect(store!.data.accounts[0].settlements ?? []).toHaveLength(0)
  React.act(() => store.importData({ ...accrued, treasuryOps: [verified] }))
  React.act(() => {
    store.reconcileAccounting(op.id)
    store.reconcileAccounting(op.id)
  })
  const settled = store!.data
  expect(settled.accounts[0].status).toBe('open')
  expect(settled.accounts[0].settlements?.map((s) => s.amount)).toEqual([0.002])
  expect(settled.entries).toHaveLength(1)
  expect(settled.ledger.events.filter((e) => e.type === 'payroll.paid' && e.status === 'posted')).toHaveLength(1)
  expect(settled.ledger.journal.at(-1)?.lines.map((l) => l.accountCode)).toEqual(['2100', '1020'])
  expect(paymentPrefill(settled, settled.accounts[0])).toBe('0.003000')
  expect(salaryAuthorization(settled, a.id, { ...op, amount: '0.003' }, at)).toBeDefined()
  React.act(() => root.unmount())
})

test('a five-thousandth salary cannot authorize a cent even when both amounts would format as one cent', () => {
  const {d,a,op}=fixture()
  expect(paymentPrefill(d,a)).toBe('0.005000')
  expect(salaryAuthorization(d,a.id,{...op,amount:'0.010000'},at)).toBeUndefined()
  expect(salaryAuthorization(d,a.id,{...op,amount:'0.005000'},at)?.amountMinor).toBe('5000')
})

test('only the configured Mainnet payroll depositor may authorize a new spend, including legacy institutional settings', () => {
  const { d, a, op } = fixture()
  expect(salaryAuthorization(d, a.id, op, at)).toBeDefined()
  const other = '0x' + '3'.repeat(40)
  d.settings.treasuryDepositors = { mainnet: other }
  expect(salaryAuthorization(d, a.id, op, at)).toBeUndefined()
  expect(salaryAuthorization(d, a.id, { ...op, wallet: other }, at)).toBeDefined()
  for (const changes of [{ chain: 'unknown' }, { destChain: 'Arc_Testnet' }]) {
    expect(salaryAuthorization(d, a.id, { ...op, wallet: other, ...changes }, at)).toBeUndefined()
  }
  d.treasuryOps = [{ ...op, status:'confirmed', reviewReason:'funding_identity', accountingStatus:'requires_review' }]
  expect(salaryAuthorization(d, a.id, { ...op, wallet: other }, at)).toBeUndefined()
  expect(a.status).toBe('open')
})

test('real Store and Circle wallet adapter bind a payroll signature to the live connector, depositor, organization and reservation', async () => {
  const { preparePayrollSigner } = await import('../src/lib/payroll-signer')
  const { createViemAdapterFromProvider } = await import('@circle-fin/adapter-viem-v2')
  const { d, a, op } = fixture()
  localStorage.setItem('gbos:v1', JSON.stringify(d))
  let store!: Store
  function Capture() { store = useStore(); return null }
  const root = createRoot(document.createElement('div'))
  React.act(() => root.render(React.createElement(StoreProvider, null, React.createElement(Capture))))
  let address = wallet, uid = 'fixture-connector', chain = '0x13b2', signed = 0
  let duringPrompt = () => {}
  const signature = '0x' + 'a'.repeat(130)
  const provider = Object.freeze({
    request: async ({ method, params }: {method:string; params?:string[]}) => {
      if (method === 'eth_accounts') return [address]
      if (method === 'eth_chainId') return chain
      if (method === 'eth_signTypedData_v4') {
        expect(params?.[0]?.toLowerCase()).toBe(wallet)
        signed++
        duringPrompt()
        return signature
      }
      throw Error('unexpected wallet request: ' + method)
    },
  }) as unknown as import('viem').EIP1193Provider
  const current = () => ({ address, connector:{uid} })
  const start = () => preparePayrollSigner(provider, op, store, 'fixture-connector', current)
  const sign = (s: Awaited<ReturnType<typeof start>>) => s.provider.request({
    method:'eth_signTypedData_v4', params:[wallet as `0x${string}`, '{}'],
  })
  try {
    address = beneficiary
    await expect(start()).rejects.toThrow()
    address = wallet
    const signer = await start()
    uid = 'another-connector'
    await expect(sign(signer)).rejects.toThrow()
    uid = 'fixture-connector'
    chain = '0x1'
    await expect(sign(signer)).rejects.toThrow()
    chain = '0x13b2'
    const otherOrg = {...d, ledger:{...d.ledger, orgId:'other'}}
    localStorage.setItem('gbos:v1', JSON.stringify(otherOrg))
    await expect(sign(signer)).rejects.toThrow()
    localStorage.setItem('gbos:v1', JSON.stringify(d))
    expect(signed).toBe(0)
    expect(signer.reservation()).toBeUndefined()
    const adapter = await createViemAdapterFromProvider({provider:signer.provider})
    await React.act(async () => {
      expect(await adapter.signTypedData({
        types:{PayrollFixture:[{name:'value',type:'uint256'}]}, primaryType:'PayrollFixture',
        domain:{name:'Fixture',version:'1',chainId:5042}, message:{value:'1'},
      }, {chain:'Arc'})).toBe(signature)
    })
    expect(signed).toBe(1)
    expect(store.data.treasuryOps).toHaveLength(1)
    expect(store.data.accounts[0]!.status).toBe('open')
    await expect(start()).rejects.toThrow()
    duringPrompt = () => { address = beneficiary }
    await expect(sign(signer)).rejects.toThrow()
    expect(store.data.treasuryOps).toHaveLength(1)
    expect(store.data.accounts[0]!.id).toBe(a.id)
    expect(store.data.entries).toHaveLength(0)
  } finally {
    React.act(() => root.unmount())
  }
})
