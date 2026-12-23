import { inventoryInReportingCurrency } from './inventory-currency'
import { appDataForEnvironment } from './environment-scope'
import { snapshotReport } from './business-snapshot'
import { tools } from './business-tools'
import { fromNumber } from './accounting/money'
import { purchaseProjection, outstandingProjection } from './reporting-fx'
import { treasuryReportKpis } from './accounting/treasury-reports'
import { financialCashFlow, projectedCashFlow } from './accounting/cash-flow'
import { businessDate } from './business-date'
import {
  accountsForEnvironment,
  kpis,
  productsForEnvironment,
  shipmentsForEnvironment,
  lowStockForEnvironment,
  salesForEnvironment,
  purchasesForEnvironment,
} from './selectors'
import { allowedScopes, type Specialty, type AnalysisRequest, type Capability } from './ai-contract'
import type { AppData } from './types'

type Selection = Pick<AnalysisRequest, 'mode' | 'agent' | 'instructions' | 'provider' | 'model'>
/** Only counts and original-currency integer amounts may cross the provider boundary. */
export function analysisContext(
  data: AppData,
  selection: Selection,
  capabilities: readonly Capability[],
  now = new Date(),
  conversationOrg = data.ledger.orgId,
): AnalysisRequest {
  if (conversationOrg !== data.ledger.orgId) {
    if (data.ledger.orgId !== 'local') throw Error('organization_changed')
    // Only display preferences apply. No profile ID, local facts, agent prompts,
    // documents, receipts or approval rights are inherited from a browser.
    const to = businessDate(now.toISOString(), data.settings.accountingTimeZone)
    return { ...selection, instructions: '', version: 2, org: conversationOrg, source: 'browser_snapshot',
      environment: 'mainnet', currency: data.settings.currency, asOf: now.toISOString(),
      period: { from: to.slice(0, 7) + '-01', to }, data: {} }
  }
  data=appDataForEnvironment(data,'mainnet')
  const orgId=data.ledger.orgId
  data={...data,ledger:{...data.ledger,journal:data.ledger.journal.filter(j=>j.orgId===orgId),
    events:data.ledger.events.filter(e=>e.orgId===orgId)},treasuryOps:data.treasuryOps.filter(o=>!o.payrollAuthorization || o.payrollAuthorization.orgId===orgId)}
  const date = businessDate(now.toISOString(), data.settings.accountingTimeZone)
  const period = { from: date.slice(0, 7) + '-01', to: date, label: date.slice(0, 7) }
  const network = 'mainnet'
  const inMonth = (v: { date: string }) => v.date >= period.from && v.date <= period.to
  const currency = data.settings.currency
  const org = data.ledger.orgId
  const rows: AnalysisRequest['data'] = {}
  const open = () => accountsForEnvironment(data.accounts, network).filter((a) => a.status === 'open' && !a.canceledAt)
  const sales = () => salesForEnvironment(data, network).filter((s) => !s.canceledAt && inMonth(s))
  const purchases = () => purchasesForEnvironment(data, network).filter(inMonth)
  const atomic = (amount: number) => {
    const minor = fromNumber(amount, currency)
    if (minor === null) throw Error('invalid_indicator')
    return minor.toString()
  }
  let flow: ReturnType<typeof financialCashFlow> | undefined
  for (const cap of capabilities) {
    if (!allowedScopes(selection.mode).includes(cap)) throw Error('invalid_capability')
    switch (cap) {
      case 'cashFlow': {
        const cash = projectedCashFlow(data, period)
        if (cash.inflow.completeMinor !== null && cash.outflow.completeMinor !== null)
          rows[cap] = {journalInflowMinor:String(cash.inflow.completeMinor),journalOutflowMinor:String(cash.outflow.completeMinor)}
        break
      }
      case 'treasury':
        flow ??= financialCashFlow(data, period, now)
        rows[cap] = {
          confirmedMovements: flow.gateway.operations,
          pendingMovements: flow.gateway.pendingOperations,
          gatewayFeesUsdcMinor: String(flow.gateway.fees),
        }
        break
      case 'obligations': {
        const payable = open().filter(a=>a.kind==='payable')
        const receivable = open().filter(a=>a.kind==='receivable')
        const pay = outstandingProjection(data,payable,date), rec = outstandingProjection(data,receivable,date)
        if (pay.completeMinor !== null && rec.completeMinor !== null)
          rows[cap] = {openPayables:payable.length,openReceivables:receivable.length,
            payableInReportingCurrencyMinor:String(pay.completeMinor),receivableInReportingCurrencyMinor:String(rec.completeMinor),
            otherCurrencyObligations:open().filter(a=>a.currency!==currency).length}
        break
      }
      case 'ledger':
        rows[cap] = {
          journalEntries: data.ledger.journal.filter(
            (j) =>
              j.orgId === org &&
              j.environment === network &&
              j.accountingDate >= period.from &&
              j.accountingDate <= period.to,
          ).length,
        }
        break
      case 'sales': {
        const revenue = kpis({...data,sales:sales(),entries:[]},period).projections.revenue
        if (revenue.completeMinor !== null) rows[cap] = {monthlySales:sales().length,salesRevenueMinor:String(revenue.completeMinor)}
        break
      }
      case 'purchasing': {
        const orders = purchases(), value = purchaseProjection(data,orders)
        if (value.completeMinor !== null) rows[cap] = {monthlyPurchases:orders.length,purchaseValueMinor:String(value.completeMinor)}
        break
      }
      case 'inventory': {
        const value = inventoryInReportingCurrency(data, productsForEnvironment(data,network),date)
        if(!Number.isFinite(value))break
        rows[cap] = {
          products: productsForEnvironment(data, network).length,
          belowMinimum: lowStockForEnvironment(data, network).length,
          inventoryValueMinor:atomic(value),
        }
        break
      }
      case 'logistics': {
        const shipments = shipmentsForEnvironment(data, network).filter((s) => s.orgId === org)
        rows[cap] = { shipments: shipments.length, delivered: shipments.filter((s) => s.status === 'delivered').length }
        break
      }
      case 'payroll':
        rows[cap] = { openSalaryObligations: open().filter((a) => a.source === 'payroll').length }
        break
      case 'reconciliation':
        rows[cap] = {
          pendingApprovals: data.ledger.approvals.filter(
            (a) => a.orgId === org && a.draft.environment === network && a.status === 'pending',
          ).length,
        }
        break
      case 'intelligence': {
        const kpis = treasuryReportKpis(data, network, period)
        const revenue = kpis.projections.revenue.completeMinor, cost = kpis.projections.cogs.completeMinor
        if (kpis.cogsIncomplete || kpis.netMinor === null || revenue === null || cost === null) break
        rows[cap] = {
          monthlySales: sales().length,
          monthlyPurchases: purchases().length,
          reportRevenueMinor: String(revenue),
          reportGrossProfitMinor: String(revenue - cost),
          reportNetResultMinor: String(kpis.netMinor),
          incompleteCogs: Number(kpis.cogsIncomplete),
          unconvertedCurrencies: kpis.unconverted.length,
        }
        break
      }
      case 'tax':
        rows[cap] = {
          validatedRules: data.ledger.taxRules.filter(
            (r) => r.validated && r.effectiveFrom <= date && (!r.effectiveTo || r.effectiveTo >= date),
          ).length,
        }
        break
    }
  }
  return {
    ...selection,
    version: 2,
    ...(org === 'local' && data.settings.aiWorkspaceId ? { workspace: '~' + data.settings.aiWorkspaceId } : {}),
    org,
    source: 'browser_snapshot',
    environment: network,
    currency,
    period: { from: period.from, to: period.to },
    asOf: now.toISOString(),
    data: rows,
  }
}

export function reportForCopilot(data: AppData, ctx: AnalysisRequest, requested?:Specialty) {
  const tool=ctx.mode==='general'?(requested??'executive'):ctx.mode
  const caps=Object.keys(ctx.data) as Capability[]
  if(!tools[tool].permissions.every(p=>caps.includes(p))) return undefined
  const workspace=ctx.workspace??ctx.org
  return snapshotReport(data,{version:1,id:crypto.randomUUID(),agent:ctx.agent,org:ctx.org,workspace,tool,currency:data.settings.currency,from:ctx.period.from,to:ctx.period.to},workspace,caps)
}
