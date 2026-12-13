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
    // Statements are cumulative, in one original book currency. This is not a converted portfolio.
    const book = trialBalance({...ledger,journal:mainnet})[0]
    const total = (kind: 'asset'|'liability'|'equity'|'revenue'|'expense') =>
      book?.rows.filter(row=>row.class===kind).reduce((n,row)=>n+row.balance,0n) ?? 0n
    const equity = total('equity')+total('revenue')-total('expense')
    const closingRefs=mainnet.slice(-8).map(j=>j.id)
    const other=ledger.journal.filter(j=>j.orgId===q.org&&j.environment==='mainnet'&&j.currency!==q.currency&&j.accountingDate<=q.to)
    setFinding(r,'foreignBooks',other.length,other.map(j=>j.id))
    const complete=book?.balanced && mainnet.every(j=>j.lines.every(l=>ledger.chart.some(a=>a.code===l.accountCode))
      && j.lines.reduce((n,l)=>n+(l.side==='debit'?1n:-1n)*BigInt(l.amountMinor),0n)===0n)
    const gap=total('asset')-total('liability')-equity
    setFinding(r,'assets',complete?total('asset'):null,closingRefs)
    setFinding(r,'liabilities',complete?total('liability'):null,closingRefs)
    setFinding(r,'equity',complete?equity:null,closingRefs)
    setFinding(r,'statementGap',book?gap:null,closingRefs,complete?'available':'incomplete')
    const accounts = new Map(ledger.chart.map(a=>[a.code,a.subtype]))
    const opening=trialBalance({...ledger,journal:mainnet.filter(j=>j.accountingDate<q.from)})[0]
    const subtotal=(b:typeof book | undefined,kind:'cogs'|'inventory') =>
      b?.rows.filter(row=>accounts.get(row.code)===kind).reduce((n,row)=>n+row.balance,0n)??0n
    const start=subtotal(opening,'inventory'), end=subtotal(book,'inventory')
    const cost=subtotal(tb,'cogs'), denominator=start+end
    // Require evidence for both positions and posted costs. Half-up, four places.
    if(complete && start>=0n && end>=0n && denominator>0n && cost>=0n &&
        opening?.rows.some(row=>accounts.get(row.code)==='inventory') &&
        tb?.rows.some(row=>accounts.get(row.code)==='cogs')){
      const ratio=(cost*20000n+denominator/2n)/denominator
      setFinding(r,'turnover',String(ratio/10000n)+'.'+String(ratio%10000n).padStart(4,'0'),
        mainnet.filter(j=>j.lines.some(l=>['inventory','cogs'].includes(accounts.get(l.accountCode)??''))).map(j=>j.id))
    }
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
