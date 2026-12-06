import { describe, expect, test } from 'bun:test'
import { businessDate, validTimeZone } from '../src/lib/business-date'
import { parseMinor, merchandiseValue, merchandiseBreakdown } from '../src/lib/accounting/money'
import { gatewayConfigFor } from '../src/lib/gateway-config'
import { verifyDeposit } from '../src/lib/gateway-deposit-proof'
import { depositFixture, institution, operator } from './gateway-proof-fixture'
import type { PaymentRequest } from '../src/lib/types'

const hash = '0x' + 'ef'.repeat(32)
const instant = new Date('2026-12-01T01:20:01Z')
const req: PaymentRequest = { id: 'r', accountId: 'a', description: 'Sale', fiatAmount: .4, amount: '0.400274', fromBlock: '10',
  createdAt: '2026-12-01T01:19:19Z', status: 'open', paymentRail: 'gateway_direct', depositor: institution, recipient: gatewayConfigFor('mainnet').gatewayWallet, chainId: 5042, chainKey: 'Arc' }

describe('Gateway receipt evidence', () => {
  const read = depositFixture(hash, institution, operator, req.amount, instant)
  test('canonical finalized deposit and transfer bind 400274 atomic units to the institution', () => {
    expect(verifyDeposit(req, hash, read)).toMatchObject({ receivedMinor: '400274', txHash: hash, creditedAt: instant.toISOString() })
    expect(parseMinor(String(req.fiatAmount), 'USDC')).toBe(400000n)
  })
  for (const [label, changed] of [
    ['chain', { ...read, chainId: 1 }], ['finality', { ...read, finalizedThrough: 899n }],
    ['block', { ...read, block: { ...read.block, number: 899n } }], ['reverted', { ...read, receipt: { ...read.receipt, status: 'reverted' } }],
    ['transfer only', { ...read, receipt: { ...read.receipt, logs: read.receipt.logs.slice(0, 1) } }],
    ['deposit only', { ...read, receipt: { ...read.receipt, logs: read.receipt.logs.slice(1) } }],
    ['another depositor', depositFixture(hash, operator, operator, req.amount, instant)],
    ['different amount', depositFixture(hash, institution, operator, '0.4', instant)],
    ['wrong contract', { ...read, receipt: { ...read.receipt, logs: read.receipt.logs.map((l) => ({ ...l, address: operator })) } }],
    ['another asset', { ...read, receipt: { ...read.receipt, logs: read.receipt.logs.map((l, i) => i ? l : { ...l, address: operator }) } }],
    ['duplicate credit', { ...read, receipt: { ...read.receipt, logs: [...read.receipt.logs, read.receipt.logs[1]!] } }],
    ['old deposit', depositFixture(hash, institution, operator, req.amount, new Date('2026-01-01Z'))],
  ] as const) test('reject ' + label, () => expect(verifyDeposit(req, hash, changed)).toBeUndefined())
})

test('company dates at UTC midnight, month and year boundaries, DST', () => {
  expect(businessDate('2026-12-01T01:27:21Z', 'America/Sao_Paulo')).toBe('2026-11-30')
  expect(businessDate('2026-12-01T01:27:21Z', 'Asia/Tokyo')).toBe('2026-12-01')
  expect(businessDate('2026-12-31T23:30:00Z', 'Pacific/Auckland')).toBe('2027-01-01')
  expect(businessDate('2027-01-01T03:30:00Z', 'America/New_York')).toBe('2026-12-31')
  expect(businessDate('2026-07-01T04:30:00Z', 'America/New_York')).toBe('2026-07-01')
  expect(validTimeZone('Invalid/zone')).toBe(false)
})

test('commercial products use atomic amounts, weighted inventory rounds on the total', () => {
  expect(merchandiseValue([{ quantity: 3, unitValue: .000001 }], 'USDC')).toBe(.000003)
  expect(merchandiseValue([{ quantity: .5, unitValue: .000001 }], 'USDC')).toBeNull()
  expect(merchandiseValue([{ quantity: .5, unitValue: .000001 }], 'USDC', true)).toBe(.000001)
  expect(merchandiseValue([{ quantity: 4, unitValue: .1 }, { quantity: 6, unitValue: .1 }], 'EUR')).toBe(1)
})

test('purchase display carries rounding across fractional quantities and enforces USDC precision on the aggregate', () => {
  const lines = [1.005, 0, 1.005, 0.005].map(unitValue => ({ quantity: 0.5, unitValue }))
  expect(merchandiseBreakdown(lines, 'BRL')).toEqual({ total: 1.01, subtotals: [50n, 0n, 51n, 0n] })
  const halfMicro = { quantity: 0.5, unitValue: 0.000001 }
  expect(merchandiseBreakdown([halfMicro], 'USDC')).toBeNull()
  expect(merchandiseBreakdown([halfMicro, halfMicro], 'USDC')).toEqual({ total: 0.000001, subtotals: [1n, 0n] })
  expect(merchandiseBreakdown([{ quantity: 1, unitValue: NaN }], 'BRL')).toBeNull()
})
