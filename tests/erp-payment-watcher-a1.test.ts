import { expect, mock, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { depositFixture, institution, operator } from './gateway-proof-fixture'
import { gatewayConfigFor } from '../src/lib/gateway-config'
import type { Store } from '../src/lib/store'

try { GlobalRegistrator.register() } catch { /* Already registered by the test environment. */ }

const hash = ('0x' + '11'.repeat(32)) as `0x${string}`
const now = new Date()
const proof = depositFixture(hash, institution, operator, '0.400274', now)
let online = false
let reads = 0
mock.module('@/config', () => ({ config: {} }))
mock.module('wagmi/actions', () => ({ getPublicClient: () => ({
  getChainId: async () => 5042,
  getBlock: async () => proof.block,
  getLogs: async () => [{ transactionHash: hash, args: { value: 400274n, from: operator } }],
  getTransactionReceipt: async () => {
    reads++
    if (!online) throw new Error('offline test')
    return { ...proof.receipt, from: operator }
  },
}) }))
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { StoreProvider, useStore, emptyData } = await import('../src/lib/store')
const { PaymentWatcher } = await import('../src/components/PaymentWatcher')
const { trialBalance } = await import('../src/lib/accounting/engine')

test('real PaymentWatcher resumes after network interruption and remount; Treasury adapter off', async () => {
  const seed = emptyData()
  seed.settings.treasuryRecipients = { mainnet: institution }
  seed.ledger.flags.adapters.treasury = false
  localStorage.setItem('gbos:v1', JSON.stringify(seed))
  let current: Store
  function Capture() { current = useStore(); return React.createElement(PaymentWatcher) }
  const mount = async () => {
    const root = createRoot(document.createElement('div'))
    await React.act(async () => { root.render(React.createElement(StoreProvider, null, React.createElement(Capture))) })
    return root
  }
  const first = await mount()
  await React.act(async () => {
    const id = current.addAccount({ kind: 'receivable', description: 'Payment', contactName: 'Customer', amount: .4, dueDate: '2026-11-30', category: 'Venda' })
    const req = current.addRequest({ accountId: id, fiatAmount: .4, amount: '0.400274', description: 'Charge',
      chainKey: 'Arc', chainId: 5042, paymentRail: 'gateway_direct', depositor: institution, recipient: gatewayConfigFor('mainnet').gatewayWallet, fromBlock: '10' })
    current.updateRequest(req, { status: 'paid' })
    current.settleAccount(id, 'https://example.invalid/' + hash)
  })
  expect(reads).toBeGreaterThan(0)
  expect(current!.data.requests[0]?.status).toBe('open')
  expect(current!.data.entries).toHaveLength(0)
  await React.act(async () => first.unmount())
  online = true
  proof.block.timestamp = BigInt(Math.floor(Date.now() / 1000))
  const resumed = await mount()
  expect(current!.data.requests[0]?.depositEvidence?.receivedMinor).toBe('400274')
  expect(current!.data.accounts[0]?.status).toBe('paid')
  expect(current!.data.entries).toHaveLength(1)
  const balances = trialBalance(current!.data.ledger)[0]!
  expect(balances.rows.find((r) => r.code === '1020')?.balance).toBe(400274n)
  expect(balances.rows.find((r) => r.code === '1100')?.balance).toBe(0n)
  const journal = current!.data.ledger.journal
  await React.act(async () => resumed.unmount())
  const last = await mount()
  expect(current!.data.entries).toHaveLength(1)
  expect(current!.data.ledger.journal).toEqual(journal)
  await React.act(async () => last.unmount())
  localStorage.clear()
})
