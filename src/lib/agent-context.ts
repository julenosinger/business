import { snapshotReport } from './business-snapshot'
import { tools } from './business-tools'
import { fromNumber } from './accounting/money'
import { sumAmounts } from './costing'
import { treasuryReportKpis } from './accounting/treasury-reports'
import { financialCashFlow } from './accounting/cash-flow'
import { businessDate } from './business-date'
import {
  accountsForEnvironment,
  accountOutstanding,
  stockValueForEnvironment,
  productsForEnvironment,
  shipmentsForEnvironment,
  lowStockForEnvironment,
  salesForEnvironment,
  purchasesForEnvironment,
} from './selectors'
import { allowedScopes, type AnalysisRequest, type Capability } from './ai-contract'
import type { AppData } from './types'

type Selection = Pick<AnalysisRequest, 'mode' | 'agent' | 'instructions' | 'provider' | 'model'>
/** Only counts and original-currency integer amounts may cross the provider boundary. */
export function analysisContext(
  data: AppData,
  selection: Selection,
  capabilities: readonly Capability[],
  now = new Date(),
): AnalysisRequest {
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
        flow ??= financialCashFlow(data, period, now)
        const row = flow.journal.get(currency)
        rows[cap] = { journalInflowMinor: String(row?.inflow ?? 0n), journalOutflowMinor: String(row?.outflow ?? 0n) }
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
      case 'obligations':
        rows[cap] = {
          openPayables: open().filter((a) => a.kind === 'payable').length,
          openReceivables: open().filter((a) => a.kind === 'receivable').length,
          payableInReportingCurrencyMinor: atomic(
            sumAmounts(
              open()
                .filter((a) => a.kind === 'payable' && a.currency === currency)
                .map(accountOutstanding),
              currency,
            ),
          ),
          receivableInReportingCurrencyMinor: atomic(
            sumAmounts(
              open()
                .filter((a) => a.kind === 'receivable' && a.currency === currency)
                .map(accountOutstanding),
              currency,
            ),
          ),
          otherCurrencyObligations: open().filter((a) => a.currency !== currency).length,
        }
        break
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
      case 'sales':
        rows[cap] = {
          monthlySales: sales().length,
          salesRevenueMinor: atomic(
            sumAmounts(
              sales().map((s) => s.total),
              currency,
            ),
          ),
        }
        break
      case 'purchasing':
        rows[cap] = {
          monthlyPurchases: purchases().length,
          purchaseValueMinor: atomic(
            sumAmounts(
              purchases().map((p) => p.total),
              currency,
            ),
          ),
        }
        break
      case 'inventory':
        rows[cap] = {
          products: productsForEnvironment(data, network).length,
          belowMinimum: lowStockForEnvironment(data, network).length,
          inventoryValueMinor: atomic(stockValueForEnvironment(data, network)),
        }
        break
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
        rows[cap] = {
          monthlySales: sales().length,
          monthlyPurchases: purchases().length,
          reportRevenueMinor: atomic(kpis.revenue),
          reportGrossProfitMinor: atomic(kpis.grossProfit),
          reportNetResultMinor: atomic(kpis.profit),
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

export function reportForCopilot(data: AppData, ctx: AnalysisRequest) {
  const tool=ctx.mode==='general'?'executive':ctx.mode
  const caps=Object.keys(ctx.data) as Capability[]
  if(!tools[tool].permissions.every(p=>caps.includes(p))) return undefined
  const workspace=ctx.workspace??ctx.org
  return snapshotReport(data,{version:1,id:crypto.randomUUID(),agent:ctx.agent,org:ctx.org,workspace,tool,currency:data.settings.currency,from:ctx.period.from,to:ctx.period.to},workspace,caps)
}
