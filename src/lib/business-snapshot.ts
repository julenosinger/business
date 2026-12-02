import { report, setFinding, tools, type ToolInput, type ToolReport } from './business-tools'
import type { Capability } from './ai-contract'
import { ledgerFindings } from './business-ledger'
import type { AppData } from './types'
import { appDataForEnvironment } from './environment-scope'
import { treasuryOpsForNetwork, requestsForNetwork } from './treasury-selectors'
import { treasuryMovements } from './treasury-movement'
import { aiWorkspaceScope } from './ai-storage'
import { accountOutstandingMinor } from './account-balances'
import { fromNumber } from './accounting/money'
import { financialCashFlow } from './accounting/cash-flow'
import { treasuryReportKpis } from './accounting/treasury-reports'
import { buildReconciliation } from './accounting/reconcile-center'
import { businessDate } from './business-date'
import {
  accountsForEnvironment,
  accountOutstanding,
  productsForEnvironment,
  stockValueForEnvironment,
  lowStockForEnvironment,
  movesForEnvironment,
  salesForEnvironment,
  purchasesForEnvironment,
  shipmentsForEnvironment,
  receiptsForEnvironment,
  inPeriod,
  kpis,
} from './selectors'

const references = (rows: readonly { id: string }[]) => rows.slice(0, 8).map((x) => x.id)
export function precedingPeriod(from: string, to: string) {
  const start = Date.parse(from),
    days = Date.parse(to) - start + 86400000
  return {
    from: new Date(start - days).toISOString().slice(0, 10),
    to: new Date(start - 86400000).toISOString().slice(0, 10),
    label: 'previous',
  }
}
export function snapshotReport(
  snapshot: AppData,
  q: ToolInput,
  scope: string,
  caps: readonly Capability[],
  now = new Date(),
): ToolReport {
  const env = appDataForEnvironment(snapshot, 'mainnet')
  const data = {
    ...env,
    treasuryOps: treasuryOpsForNetwork(env.treasuryOps, 'mainnet').filter(
      (o) => !o.payrollAuthorization || o.payrollAuthorization.orgId === q.org,
    ),
    requests: requestsForNetwork(env.requests, 'mainnet'),
    shipments: env.shipments.filter((s) => s.orgId === q.org),
    receipts: env.receipts.filter((s) => s.orgId === q.org),
    ledger: {
      ...env.ledger,
      journal: env.ledger.journal.filter((j) => j.orgId === q.org),
      events: env.ledger.events.filter((e) => e.orgId === q.org),
      approvals: env.ledger.approvals.filter((a) => a.orgId === q.org && a.draft.environment === 'mainnet'),
      fees: env.ledger.fees.filter((f) => f.environment !== 'testnet' && f.environment !== 'unassigned'),
    },
  }
  if (
    q.org !== data.ledger.orgId ||
    q.workspace !== scope ||
    scope !== aiWorkspaceScope(q.org, data.settings.company, data.settings.aiWorkspaceId) ||
    (q.agent.startsWith('template:') && q.agent !== 'template:' + q.tool) ||
    !tools[q.tool].permissions.every((c) => caps.includes(c))
  )
    throw Error('forbidden')
  if (q.currency !== data.settings.currency) throw Error('reporting_currency_mismatch')
  const r = report(q, 'browser_snapshot', now.toISOString())
  const today = businessDate(now, data.settings.accountingTimeZone)
  const period = { from: q.from, to: q.to, label: q.from + ' / ' + q.to }
  const prev = precedingPeriod(q.from, q.to)
  const has = (key: (typeof r.rows)[number]['key']) => tools[q.tool].keys.includes(key)
  const dataInPeriod = (date: string) => inPeriod(businessDate(date, data.settings.accountingTimeZone), period)
  const atomic = (v: number) => {
    const m = fromNumber(v, q.currency)
    if (m === null) throw Error('invalid_indicator')
    return m
  }
  const list = accountsForEnvironment(data.accounts, 'mainnet').filter((a) => !a.canceledAt && a.status === 'open')
  function outstanding(key: 'receivable' | 'payable' | 'customerOpen' | 'supplier' | 'salaries', rows: typeof list) {
    const same = rows.filter((a) => a.currency === q.currency)
    const values = same.map(accountOutstandingMinor)
    const value = values.reduce<bigint>((n, m) => n + (m ?? 0n), 0n)
    setFinding(
      r,
      key,
      value,
      references(same),
      rows.some((a) => !a.currency) || values.some((v) => v === null || v < 0n) ? 'incomplete' : 'available',
    )
    return value
  }
  if (q.tool === 'finance' || q.tool === 'risk') {
    const pay = outstanding(
      'payable',
      list.filter((a) => a.kind === 'payable'),
    )
    const receive = outstanding(
      'receivable',
      list.filter((a) => a.kind === 'receivable'),
    )
    setFinding(r, 'working', receive - pay, references(list), list.some((a) => !a.currency) ? 'incomplete' : 'available')
    const others = list.filter((a) => a.currency !== q.currency)
    setFinding(r, 'otherCurrency', others.length, references(others))
    const late = list.filter((a) => a.dueDate < today && accountOutstanding(a) > 0)
    setFinding(r, 'overdue', late.length, references(late))
  }
  if (has('inflow') || q.tool === 'treasury') {
    const flow = financialCashFlow(data, period, now)
    const refs = references(
      data.ledger.journal.filter(
        (j) =>
          j.orgId === q.org &&
          j.environment === 'mainnet' &&
          j.currency === q.currency &&
          inPeriod(j.accountingDate, period),
      ),
    )
    const row = flow.journal.get(q.currency)
    setFinding(r, 'inflow', row?.inflow ?? 0n, refs)
    setFinding(r, 'outflow', row?.outflow ?? 0n, refs)
    if (has('priorInflow'))
      setFinding(
        r,
        'priorInflow',
        financialCashFlow(data, prev, now).journal.get(q.currency)?.inflow ?? 0n,
        references(
          data.ledger.journal.filter(
            (j) =>
              j.orgId === q.org &&
              j.environment === 'mainnet' &&
              j.currency === q.currency &&
              inPeriod(j.accountingDate, prev),
          ),
        ),
      )
    if (q.tool === 'treasury') {
      const refs = references(
        treasuryMovements(data.treasuryOps, data.requests, undefined, data.ledger).filter((o) => dataInPeriod(o.date)),
      )
      setFinding(r, 'confirmed', flow.gateway.operations, refs)
      setFinding(r, 'pending', flow.gateway.pendingOperations, refs)
      for (const [key, value] of [
        ['sent', flow.gateway.outflow],
        ['received', flow.gateway.inflow],
        ['fees', flow.gateway.fees],
      ] as const)
        setFinding(r, key, value, refs, 'available', 'USDC')
    }
  }
  if (has('revenue')) {
    const sales = salesForEnvironment(data, 'mainnet').filter((s) => !s.canceledAt && inPeriod(s.date, period))
    const saleOnly = q.tool === 'sales'
    const summary = saleOnly ? kpis({ ...data, sales, entries: [] }, period) : treasuryReportKpis(data, 'mainnet', period)
    const refs = saleOnly
      ? references(sales)
      : references([
          ...sales,
          ...data.entries.filter((e) => inPeriod(e.date, period)),
          ...data.ledger.journal.filter((j) => inPeriod(j.accountingDate, period)),
        ])
    const grossOk = !summary.cogsIncomplete && sales.every((s) => typeof s.cogs === 'number' && Number.isFinite(s.cogs))
    const netOk = grossOk && (!('unconverted' in summary) || !(summary.unconverted as unknown[]).length)
    setFinding(r, 'sales', sales.length, refs)
    setFinding(r, 'revenue', atomic(summary.revenue), refs)
    setFinding(r, 'cost', grossOk ? atomic(summary.cogs) : null, refs)
    setFinding(r, 'gross', grossOk ? atomic(summary.grossProfit) : null, refs)
    setFinding(r, 'net', netOk ? atomic(summary.profit) : null, refs)
    const revenue = atomic(summary.revenue)
    const percent = grossOk && revenue !== 0n ? (atomic(summary.grossProfit) * 1000000n) / revenue : null
    // Percent display uses four decimal places, independent of the monetary exponent.
    const abs = percent === null ? 0n : percent < 0n ? -percent : percent
    setFinding(
      r,
      'margin',
      percent === null
        ? null
        : (percent < 0n ? '-' : '') + String(abs / 10000n) + '.' + String(abs % 10000n).padStart(4, '0'),
      refs,
    )
    if (has('priorRevenue'))
      setFinding(
        r,
        'priorRevenue',
        atomic(treasuryReportKpis(data, 'mainnet', prev).revenue),
        references(salesForEnvironment(data, 'mainnet').filter((s) => !s.canceledAt && inPeriod(s.date, prev))),
      )
    if (saleOnly)
      outstanding(
        'customerOpen',
        list.filter((a) => a.kind === 'receivable' && a.source === 'sale'),
      )
  }
  if (q.tool === 'inventory') {
    const products = productsForEnvironment(data, 'mainnet'),
      refs = references(products)
    setFinding(r, 'inventory', atomic(stockValueForEnvironment(data, 'mainnet')), refs)
    setFinding(
      r,
      'stock',
      new Set(products.map((p) => p.unit)).size > 1 ? null : products.reduce((n, p) => n + p.stock, 0),
      refs,
    )
    const low = lowStockForEnvironment(data, 'mainnet')
    setFinding(r, 'low', low.length, references(low))
    const moves = movesForEnvironment(data, 'mainnet').filter((m) => dataInPeriod(m.date))
    setFinding(r, 'moves', moves.length, references(moves))
  }
  if (q.tool === 'accounting' || q.tool === 'tax' || q.tool === 'procurement') ledgerFindings(r, data.ledger)
  if (has('review')) {
    const rows = buildReconciliation(data).filter((x) => x.state !== 'matched' && !x.resolved)
    const matching = (key: 'review' | 'duplicates' | 'evidenceGaps', items: typeof rows) =>
      setFinding(
        r,
        key,
        items.length,
        items.slice(0, 8).map((x) => x.key),
      )
    matching('review', rows)
    matching(
      'duplicates',
      rows.filter((x) => x.reason.startsWith('duplicate_')),
    )
    matching(
      'evidenceGaps',
      rows.filter((x) => x.reason === 'no_evidence' || x.reason === 'pending_confirmation' || x.reason === 'fee_estimated'),
    )
  }
  if (q.tool === 'procurement' || q.tool === 'logistics') {
    const receipts = receiptsForEnvironment(data, 'mainnet').filter(
      (e) =>
        e.orgId === q.org &&
        inPeriod(e.accountingDate ?? businessDate(e.receivedAt, data.settings.accountingTimeZone), period),
    )
    const lines = receipts.flatMap((r) => r.lines),
      refs = references(receipts)
    const units = new Map(productsForEnvironment(data, 'mainnet').map((p) => [p.id, p.unit]))
    const comparable =
      lines.every((l) => l.productId && units.has(l.productId)) &&
      new Set(lines.map((l) => units.get(l.productId!))).size <= 1
    setFinding(r, 'expected', comparable ? lines.reduce((v, l) => v + l.expectedQty, 0) : null, refs)
    setFinding(r, 'deliveredQty', comparable ? lines.reduce((v, l) => v + l.receivedQty, 0) : null, refs)
    setFinding(r, 'accepted', comparable ? lines.reduce((v, l) => v + l.acceptedQty, 0) : null, refs)
    setFinding(r, 'discrepancies', lines.filter((l) => l.discrepancy !== 'none').length, refs)
    const shipments = shipmentsForEnvironment(data, 'mainnet').filter((s) => s.orgId === q.org)
    const delivered = shipments.filter((s) => s.status === 'delivered'),
      inbound = shipments.filter(
        (s) => s.direction === 'inbound' && !['delivered', 'canceled', 'cancelled'].includes(s.status),
      )
    setFinding(r, 'delivered', delivered.length, references(delivered))
    setFinding(r, 'inbound', inbound.length, references(inbound))
    if (q.tool === 'procurement') {
      const orders = purchasesForEnvironment(data, 'mainnet').filter((p) => inPeriod(p.date, period))
      setFinding(r, 'purchases', orders.length, references(orders))
      outstanding(
        'supplier',
        list.filter((a) => a.kind === 'payable' && a.source === 'purchase'),
      )
    }
  }
  if (q.tool === 'payroll') {
    outstanding(
      'salaries',
      list.filter((a) => a.kind === 'payable' && a.source === 'payroll'),
    )
    const salaryIds = new Set(
      accountsForEnvironment(data.accounts, 'mainnet')
        .filter((a) => a.source === 'payroll')
        .map((a) => a.id),
    )
    const ops = data.treasuryOps.filter((o) => o.kind === 'spend' && o.accountId && salaryIds.has(o.accountId))
    const movements = treasuryMovements(ops, [], undefined, data.ledger).filter(
      (row) => dataInPeriod(row.date) && Date.parse(row.date) <= now.getTime(),
    )
    const dated = ops.filter((o) => {
      const date = o.receiptEvidence?.gatewayProof?.confirmedAt ?? o.settledAt ?? o.date
      return dataInPeriod(date) && Date.parse(date) <= now.getTime()
    })
    const confirmed = movements.filter((row) => row.confirmed && row.direction === 'out' && row.minor !== null)
    const complete = dated.filter((o) => o.status === 'confirmed').length === confirmed.length
    setFinding(
      r,
      'paidSalary',
      confirmed.reduce((n, row) => n + row.minor!, 0n),
      references(confirmed),
      complete ? 'available' : 'incomplete',
      'USDC',
    )
    const wrong = dated.filter((o) => o.reviewReason === 'funding_identity'),
      unresolved = dated.filter((o) => o.accountingStatus !== 'settled')
    setFinding(r, 'identity', wrong.length, references(wrong))
    setFinding(r, 'payrollReview', unresolved.length, references(unresolved))
  }
  return r
}
