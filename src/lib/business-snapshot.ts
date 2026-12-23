import { isoDay, report, setFinding, tools, type ToolInput, type ToolReport } from './business-tools'
import type { Capability } from './ai-contract'
import { ledgerFindings } from './business-ledger'
import type { AppData } from './types'
import { appDataForEnvironment } from './environment-scope'
import { treasuryOpsForNetwork, requestsForNetwork } from './treasury-selectors'
import { treasuryMovements } from './treasury-movement'
import { aiWorkspaceScope } from './ai-storage'
import { inventoryInReportingCurrency } from './inventory-currency'
import { purchaseProjection, outstandingProjection, type FxLine } from './reporting-fx'
import { fromNumber } from './accounting/money'
import { financialCashFlow, projectedCashFlow } from './accounting/cash-flow'
import { treasuryReportKpis } from './accounting/treasury-reports'
import { buildReconciliation } from './accounting/reconcile-center'
import { businessDate } from './business-date'
import {
  accountsForEnvironment,
  accountOutstanding,
  productsForEnvironment,
  contactsForEnvironment,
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
function evidence(lines: FxLine[]) {
  return [...new Set([...lines.flatMap(line=>line.rate ? [line.rate.id] : []),...lines.flatMap(line=>[line.id,...line.source.refs])])].slice(0,8)
}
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
  const list = accountsForEnvironment(data.accounts, 'mainnet').filter((a) => !a.canceledAt && a.status === 'open')
  function outstanding(key: 'receivable' | 'payable' | 'customerOpen' | 'supplier' | 'salaries', rows: typeof list) {
    const p = outstandingProjection(data,rows,today)
    setFinding(r,key,p.partialMinor,evidence(p.lines),p.completeMinor === null ? 'incomplete' : 'available')
    return p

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
    setFinding(r, 'working', receive.partialMinor - pay.partialMinor, references(list), receive.completeMinor === null || pay.completeMinor === null ? 'incomplete' : 'available')
    const others = list.filter((a) => a.currency !== q.currency)
    setFinding(r, 'otherCurrency', others.length, references(others))
    const late = list.filter((a) => a.dueDate < today && accountOutstanding(a) > 0)
    setFinding(r, 'overdue', late.length, references(late))
    if(q.tool==='finance'){
      const scheduled = list.filter(a=>accountOutstanding(a)>0)
      const dated = scheduled.every(a=>isoDay(a.dueDate))
      const over = scheduled.filter(a=>a.kind==='receivable' && a.dueDate<today)
      const ids = new Set(over.map(a=>a.contactId).filter(Boolean))
      setFinding(r,'openCustomers',dated && over.every(a=>a.contactId)?ids.size:null,references(over))
      const days = (d:string) => (Date.parse(d)-Date.parse(today))/86400000
      const interval = (key:'overdueAR'|'overdueAP'|'lateAR30'|'lateAP30'|'dueIn'|'dueOut',kind:'payable'|'receivable',match:(n:number)=>boolean) => {
        const p=outstandingProjection(data,scheduled.filter(a=>a.kind===kind && match(days(a.dueDate))),today)
        setFinding(r,key,dated?p.completeMinor:null,evidence(p.lines))
        return p
      }
      interval('overdueAR','receivable',d=>d<0)
      interval('overdueAP','payable',d=>d<0)
      interval('lateAR30','receivable',d=>d< -30)
      interval('lateAP30','payable',d=>d< -30)
      const horizon=(d:number)=>d>=0&&d<30
      const incoming=interval('dueIn','receivable',horizon)
      const outgoing=interval('dueOut','payable',horizon)
      setFinding(r,'expectedCash',dated && incoming.completeMinor!==null && outgoing.completeMinor!==null ?
        incoming.completeMinor-outgoing.completeMinor:null,evidence([...incoming.lines,...outgoing.lines]))
    }
  }
  if (has('inflow') || q.tool === 'treasury') {
    const flow = financialCashFlow(data, period, now)
    const cash = projectedCashFlow(data,period)
    for (const key of ['inflow','outflow'] as const) setFinding(r,key,cash[key].completeMinor,evidence(cash[key].lines))
    if (has('priorInflow')) {
      const prior = projectedCashFlow(data,prev).inflow
      setFinding(r,'priorInflow',prior.completeMinor,evidence(prior.lines))
    }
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
    const revenue = summary.projections.revenue.completeMinor
    const cost = summary.projections.cogs.completeMinor
    const gross = !summary.cogsIncomplete && revenue !== null && cost !== null ? revenue - cost : null
    const net = 'netMinor' in summary && typeof summary.netMinor === 'bigint' ? summary.netMinor : null
    setFinding(r, 'sales', sales.length, refs)
    setFinding(r, 'revenue', revenue, evidence(summary.projections.revenue.lines))
    setFinding(r, 'cost', !summary.cogsIncomplete ? cost : null, evidence(summary.projections.cogs.lines))
    setFinding(r, 'gross', gross, refs)
    setFinding(r, 'net', gross !== null ? net : null, refs)
    if(!saleOnly){
      const income=summary as ReturnType<typeof treasuryReportKpis>
      setFinding(r,'operatingCosts',income.opexMinor,evidence([...income.projections.opex.lines,...income.expenseEvidence]))
    }
    const percent = gross !== null && revenue !== null && revenue !== 0n ? gross * 1000000n / revenue : null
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
        treasuryReportKpis(data, 'mainnet', prev).projections.revenue.completeMinor,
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
    setFinding(r, 'inventory', fromNumber(inventoryInReportingCurrency(data, products, today), q.currency), refs)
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
      const purchases=purchaseProjection(data,orders)
      setFinding(r,'purchaseValue',purchases.completeMinor,evidence(purchases.lines))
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
  if(has('customers') || has('suppliers')){
    const customers=has('customers')
    const rows=contactsForEnvironment(data,'mainnet').filter(c=>c.kind===(customers?'customer':'supplier'))
    setFinding(r,customers?'customers':'suppliers',rows.length,references(rows))
  }
  if(q.tool==='accounting' && data.sales.some(s=>!s.canceledAt&&inPeriod(s.date,period)&&s.cogsStatus==='pending_review'))
    setFinding(r,'turnover',null,[])
  if(has('serviceSales')){
    const rows=data.sales.filter(s=>!s.canceledAt&&dataInPeriod(s.date)&&s.items.some(i=>i.serviceId))
    setFinding(r,'serviceSales',rows.length,references(rows))
  }
  if(has('workOrders')){
    const orders=data.workOrders.filter(o=>o.environment==='mainnet'&&dataInPeriod(o.date))
    const agenda=data.appointments.filter(o=>o.environment==='mainnet'&&dataInPeriod(o.startsAt))
    setFinding(r,'workOrders',orders.length,references(orders))
    setFinding(r,'appointments',agenda.length,references(agenda))
  }
  if(has('weighted')){
    const weight=data.products.filter(p=>p.saleByWeight),wholesale=data.products.filter(p=>p.wholesalePrice!==undefined)
    setFinding(r,'weighted',weight.length,references(weight));setFinding(r,'wholesale',wholesale.length,references(wholesale))
  }
  if(has('costTables')){
    const costs=data.supplierCostTables.filter(c=>c.environment==='mainnet')
    const credits=data.accounts.filter(a=>a.supplierCredit)
    const refunds=credits.flatMap(a=>a.supplierCredit?.refunds??[]).filter(f=>f.status==='pending')
    setFinding(r,'costTables',costs.length,costs.map(c=>c.productId))
    setFinding(r,'creditRecords',credits.length,references(credits));setFinding(r,'pendingRefunds',refunds.length,references(refunds))
  }
  if(has('incidents')){
    const incidents=data.shipments.flatMap(s=>Object.values(s.incidentFollowUp??{}).filter(f=>f&&f.status!=='resolved').map(()=>s))
    setFinding(r,'incidents',incidents.length,references(incidents))
  }
  return r
}
