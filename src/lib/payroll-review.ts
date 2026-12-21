import type { Account, AppData, Employee, CurrencyCode } from './types'
import type { NetworkId } from './network'
import { isValidIso } from './dates'
import { activeJournal, journalNet } from './accounting/obligations'
import { parseMinor, SUPPORTED_CURRENCIES } from './accounting/money'
import { payrollMonth } from './payroll-payment'

export function payrollEligible(e: Employee, month: string, network: NetworkId) {
  return e.environment === network && e.active && isValidIso(e.admission) && e.admission.slice(0, 7) <= month
}

export function payrollTotals(team: Employee[], fallback: CurrencyCode) {
  const totals = new Map<CurrencyCode, bigint>()
  for (const e of team) {
    const currency = e.salaryCurrency ?? fallback
    if (!SUPPORTED_CURRENCIES.includes(currency)) return null
    const amount = parseMinor(String(e.salary), currency)
    if (!amount || amount < 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return null
    totals.set(currency, (totals.get(currency) ?? 0n) + amount)
  }
  return totals
}

// Confirmation is bound to the exact terms reviewed. Re-read these fields under the Store lock.
export const payrollTerms = (e: Employee, currency: CurrencyCode) =>
  JSON.stringify([
    e.id,
    e.name,
    e.registration,
    e.admission,
    e.salaryCurrency ?? currency,
    e.salary,
    e.costCenter,
    e.wallet,
    e.department,
    e.contractType,
  ])

export interface PayrollReview {
  id: string
  terms: string
}

export function pendingPayroll(d: AppData, network: NetworkId, month: string, review?: PayrollReview[]) {
  if (!isValidIso(month + '-01') || (!d.ledger.flags.adapters.payroll && !d.ledger.flags.adapters.payables)) return []
  const obligations = d.accounts.filter(
    (a) => a.source === 'payroll' && (a.environment === network || !a.environment || a.environment === 'unassigned'),
  )
  const pending = d.employees.filter(
    (e) =>
      payrollEligible(e, month, network) &&
      !obligations.some((a) => a.employeeId === e.id && payrollMonth(a) === month),
  )
  const rows = review
    ? pending.filter((e) => review.some((r) => r.id === e.id && r.terms === payrollTerms(e, d.settings.currency)))
    : pending
  if (
    (review && rows.length !== review.length) ||
    new Set(rows.map((e) => e.id)).size !== rows.length ||
    !payrollTotals(rows, d.settings.currency)
  )
    return []
  return rows
}

export function salaryPosting(d: AppData, a: Account) {
  if (a.source !== 'payroll' || !a.currency) return
  const event = d.ledger.events.find(
    (e) =>
      e.type === 'payroll.accrued' &&
      e.source.recordId === a.id &&
      e.orgId === d.ledger.orgId &&
      e.environment === a.environment &&
      e.currency === a.currency &&
      e.payload.month === payrollMonth(a),
  )
  const journal = event && activeJournal(d.ledger, event)
  const amount = parseMinor(String(a.amount), a.currency)
  if (
    journal &&
    event &&
    amount &&
    event.amountMinor === String(amount) &&
    journalNet(d.ledger, journal, 'payroll_payable') === -amount
  )
    return { event, journal }
}
