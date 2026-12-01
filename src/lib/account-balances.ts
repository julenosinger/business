import { fromNumber, toDisplayNumber } from './accounting/money'
import { round2 } from './format'
import type { Account } from './types'

function paidMinor(a: Account): bigint | null {
  if (!a.currency) return null
  let paid = 0n
  for (const settlement of a.settlements ?? []) {
    const amount = fromNumber(settlement.amount, a.currency)
    if (amount === null || amount < 0n) return null
    paid += amount
  }
  return paid
}

export function accountOutstandingMinor(a: Account): bigint | null {
  if (!a.currency) return null
  const amount = fromNumber(a.amount, a.currency)
  const paid = paidMinor(a)
  return amount === null || paid === null ? null : amount - paid
}

export function accountPaidAmount(a: Account): number {
  const minor = paidMinor(a)
  if (a.currency && minor !== null) return toDisplayNumber(minor, a.currency)
  return round2((a.settlements ?? []).reduce((sum, s) => sum + s.amount, 0))
}

export function accountOutstanding(a: Account): number {
  const minor = accountOutstandingMinor(a)
  if (a.currency && minor !== null) return toDisplayNumber(minor, a.currency)
  return round2(a.amount - accountPaidAmount(a))
}
