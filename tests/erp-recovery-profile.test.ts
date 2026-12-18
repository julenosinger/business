import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createHash } from 'node:crypto'
import { browserEvidence, inventoryEvidence } from '../infra/real-recovery/profile.mjs'
import { preparePreservation } from '../src/lib/preservation'
import type { Submission } from '../src/lib/gateway-submission'

GlobalRegistrator.register()
const { emptyData } = await import('../src/lib/store')
const origin = 'https://preserve.invalid'
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex')
const fresh = () => {
  const d = emptyData()
  d.settings.company = 'Offline synthetic'
  d.enterpriseReceipts = []
  d.ledger.purchaseOrders = []
  return d
}
async function sample(data = fresh(), pending: Submission[] = [], host = origin) {
  const state = { revision: 3, generation: 1, legacy: null, data }
  const { file, digest } = await preparePreservation(data, {
    read: () => Promise.resolve(structuredClone(state)),
    pending: () => pending,
    origin: host,
  })
  return () => browserEvidence(Buffer.from(file), digest)
}
test('The receipt commits all 36 sections including empty lists while withholding company data', async () => {
  const proof = (await sample())()
  expect(Object.keys(proof.counts)).toHaveLength(36)
  expect(proof.counts.enterpriseReceipts).toBe(0)
  expect(proof.counts['ledger.purchaseOrders']).toBe(0)
  expect(proof.counts.pending).toBe(0)
  expect(proof.review).toBe(false)
  expect(JSON.stringify(proof)).not.toContain('Offline synthetic')
  expect((await sample())().scopeSHA256).toBe(proof.scopeSHA256)
  expect((await sample(fresh(), [], 'https://other.invalid'))().scopeSHA256).not.toBe(proof.scopeSHA256)
  expect(await sample(fresh(), [], 'http://other.invalid')).toThrow()
})
test('Unknown optional history never earns completeness or a zero count', async () => {
  const data = fresh()
  delete data.enterpriseReceipts
  delete data.ledger.purchaseOrders
  const p = (await sample(data))()
  expect(p.counts.enterpriseReceipts).toBeNull()
  expect(p.counts['ledger.purchaseOrders']).toBeNull()
  expect(p.review).toBe(true)
  expect(p.missing).toEqual(['enterpriseReceipts', 'ledger.purchaseOrders'])
})
test('A pending operation is evidence only and a substituted operation reference is rejected', async () => {
  const data = fresh()
  const workspace = JSON.stringify(['local', data.settings.company])
  const key =
    'gbos:submitted:v1:' +
    encodeURIComponent(workspace) +
    ':mainnet:' +
    encodeURIComponent(JSON.stringify(['spend', 'arc', 'synthetic', null]))
  const p = {
    workspace,
    key,
    network: 'mainnet',
    at: '2026-12-17T03:00:00.000Z',
    op: { kind: 'spend', chain: 'arc', transferId: 'synthetic', amount: '0.250000' },
  } as Submission
  const before = JSON.stringify(p)
  const proof = (await sample(data, [p]))()
  expect(proof.review).toBe(true)
  expect(proof.counts.pending).toBe(1)
  expect(JSON.stringify(p)).toBe(before)
  expect(await sample(data, [p, p])).toThrow()
  expect(await sample(data, [{ ...p, key: key + '-other' }])).toThrow()
  expect(await sample(data, [{ ...p, op: { ...p.op, amount: '0.0000001' } }])).toThrow()
})
test('Inventory proof preserves exact recorded values by environment without inferring a currency', () => {
  const p = { id: 'p', stock: 98, cost: 0.1, costCurrency: 'USDC', environment: 'mainnet' }
  const result = inventoryEvidence([p])
  expect(result.unknown).toBe(0)
  expect(result.valuesSHA256).toBe(hash(JSON.stringify([['p', 'mainnet', 'USDC', '98', 1]])))
  expect(inventoryEvidence([{ ...p, stock: 0.004, cost: 0.000001 }]).valuesSHA256).toBe(
    hash(JSON.stringify([['p', 'mainnet', 'USDC', '4', 9]])),
  )
  for (const change of [{ costCurrency: undefined }, { cost: null }, { stock: undefined }, { environment: null }])
    expect(inventoryEvidence([{ ...p, ...change }]).unknown).toBe(1)
  expect(inventoryEvidence([{ ...p, costCurrency: 'BRL' }]).valuesSHA256).not.toBe(result.valuesSHA256)
  expect(inventoryEvidence([{ ...p, stock: 0, costCurrency: null }]).unknown).toBe(0)
})
test('Raw legacy backups and forged structural evidence cannot count as a complete modern export', () => {
  const bad = JSON.stringify({ app: 'global-business-os', version: 1, data: {} })
  expect(() => browserEvidence(Buffer.from(bad), hash(bad))).toThrow()
  expect(() => browserEvidence(Buffer.from(bad), '0'.repeat(64))).toThrow()
})
