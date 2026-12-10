import { trialBalance } from './accounting/engine'
import type { LedgerState } from './accounting/types'
import { setFinding, type ToolReport } from './business-tools'

/** One trial-balance implementation for a stored server ledger and a local ledger snapshot. */
export function ledgerFindings(r: ToolReport, ledger: LedgerState) {
  const q = r.input
  if (ledger.orgId !== q.org) throw Error('wrong_organization')
  const mainnet = ledger.journal.filter(
    (e) => e.orgId === q.org && e.environment === 'mainnet' && e.currency === q.currency && e.accountingDate <= q.to,
  )
  const entries = mainnet.filter((e) => e.accountingDate >= q.from)
  const refs = entries.slice(0, 8).map((e) => e.id)
  const tb = trialBalance({ ...ledger, journal: entries }, { currency: q.currency })[0]
  if (q.tool === 'accounting') {
    const rows = tb?.rows ?? []
    r.detail = {
      kind: 'trial_balance',
      total: rows.length,
      lines: rows.slice(0, 50).map((x) => ({ code: x.code, debit: String(x.debit), credit: String(x.credit) })),
    }
  }
  const validCodes = new Set(ledger.chart.map((a) => a.code))
  const unknown = entries.some((e) => e.lines.some((l) => !validCodes.has(l.accountCode)))
  const quality = unknown ? 'incomplete' : 'available'
  setFinding(r, 'journals', entries.length, refs)
  setFinding(r, 'debit', tb?.totalDebit ?? 0n, refs, quality)
  setFinding(r, 'credit', tb?.totalCredit ?? 0n, refs, quality)
  setFinding(
    r,
    'imbalance',
    entries.filter((e) => e.lines.reduce((n, l) => n + (l.side === 'debit' ? 1n : -1n) * BigInt(l.amountMinor), 0n) !== 0n)
      .length,
    refs,
    quality,
  )
  const periods = ledger.periods.filter(
    (p) => p.environment === 'mainnet' && p.key >= q.from.slice(0, 7) && p.key <= q.to.slice(0, 7),
  )
  setFinding(
    r,
    'closed',
    periods.filter((p) => p.status === 'closed').length,
    periods.map((p) => p.key),
  )
  if (q.tool === 'procurement') {
    const code = ledger.chart.find((a) => a.subtype === 'supplier_advance')?.code
    if (code)
      setFinding(
        r,
        'advances',
        trialBalance({ ...ledger, journal: mainnet })[0]?.rows.find((row) => row.code === code)?.balance ?? 0n,
        mainnet
          .filter((e) => e.lines.some((l) => l.accountCode === code))
          .slice(0, 8)
          .map((e) => e.id),
      )
  }
  const rules = ledger.taxRules.filter((v) => v.effectiveFrom <= q.to && (!v.effectiveTo || v.effectiveTo >= q.to))
  if (q.tool === 'tax')
    r.detail = {
      kind: 'tax_rules',
      total: rules.length,
      lines: rules.slice(0, 50).map((v) => ({ id: v.id, validated: v.validated })),
    }
  setFinding(
    r,
    'rules',
    rules.filter((v) => v.validated).length,
    rules.map((v) => v.id),
  )
  setFinding(
    r,
    'missingFiscal',
    rules.filter((v) => !v.validated).length,
    rules.map((v) => v.id),
  )
}
