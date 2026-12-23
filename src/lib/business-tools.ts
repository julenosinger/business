import { record, scopes, specialties, validId, type Capability, type Specialty } from './ai-contract'
import { EXPONENT } from './accounting/money'
import type { CurrencyCode } from './types'

type Unit = 'money' | 'count' | 'quantity' | 'percent'
type Basis = 'period' | 'position' | 'comparison' | 'forecast' | 'closing'
const field = (pt: string, en: string, source: string, unit: Unit = 'count', basis: Basis = 'period') => ({
  pt,
  en,
  source,
  unit,
  basis,
})
export const fields = {
  openCustomers:field('Clientes com títulos vencidos','Customers with overdue invoices','accounts','count','position'),
  overdueAR:field('A receber vencido','Overdue receivables','accounts','money','position'),
  overdueAP:field('A pagar vencido','Overdue payables','accounts','money','position'),
  lateAR30:field('Recebíveis vencidos há mais de 30 dias','Receivables over 30 days past due','accounts','money','position'),
  lateAP30:field('Exigíveis vencidos há mais de 30 dias','Payables over 30 days past due','accounts','money','position'),
  dueIn:field('Recebíveis previstos','Scheduled receipts','accounts','money','forecast'),
  dueOut:field('Pagamentos previstos','Scheduled payments','accounts','money','forecast'),
  expectedCash:field('Fluxo líquido previsto por vencimento','Scheduled net flow by due date','accounts','money','forecast'),
  assets:field('Ativos contabilizados','Posted assets','journal','money','closing'),
  liabilities:field('Passivos contabilizados','Posted liabilities','journal','money','closing'),
  equity:field('Patrimônio com resultado acumulado','Equity including cumulative earnings','journal','money','closing'),
  statementGap:field('Diferença patrimonial','Balance sheet difference','journal','money','closing'),
  turnover:field('Giro contábil do estoque (vezes)','Posted inventory turnover (times)','journal','quantity'),
  foreignBooks:field('Lançamentos em outras moedas até o encerramento','Other-currency entries through period end','journal','count','closing'),
  operatingCosts:field('Despesas operacionais','Operating expenses','reports','money'),
  customers:field('Clientes cadastrados','Registered customers','contacts','count','position'),
  suppliers:field('Fornecedores cadastrados','Registered suppliers','contacts','count','position'),
  purchaseValue:field('Valor dos pedidos de compra','Purchase order value','purchases','money'),
  serviceSales: field('Vendas com serviços','Sales including services','sales'),
  workOrders: field('Ordens de serviço abertas no período','Work orders created in period','workOrders'),
  appointments: field('Agendamentos no período','Appointments in period','appointments'),
  weighted: field('Produtos vendidos por peso','Products sold by weight','products','count','position'),
  wholesale: field('Produtos com preço de atacado','Products with wholesale prices','products','count','position'),
  costTables: field('Tabelas de custo por fornecedor','Supplier cost tables','supplierCostTables','count','position'),
  creditRecords: field('Créditos registrados de fornecedor','Recorded supplier credits','accounts','count','position'),
  pendingRefunds: field('Reembolsos solicitados em aberto','Pending refund requests','accounts','count','position'),
  incidents: field('Ocorrências operacionais em aberto','Open operational incidents','shipments','count','position'),
  inflow: field('Entradas escrituradas', 'Posted inflows', 'journal', 'money'),
  outflow: field('Saídas escrituradas', 'Posted outflows', 'journal', 'money'),
  receivable: field('A receber', 'Receivables', 'accounts', 'money', 'position'),
  payable: field('A pagar', 'Payables', 'accounts', 'money', 'position'),
  otherCurrency: field(
    'Obrigações em outra moeda ou sem moeda',
    'Other or unknown currency obligations',
    'accounts',
    'count',
    'position',
  ),
  overdue: field('Obrigações vencidas', 'Overdue obligations', 'accounts', 'count', 'position'),
  working: field('Saldo de recebíveis menos exigíveis', 'Receivables less payables', 'accounts', 'money', 'position'),
  journals: field('Lançamentos', 'Journal entries', 'journal'),
  debit: field('Débitos', 'Debits', 'journal', 'money'),
  credit: field('Créditos', 'Credits', 'journal', 'money'),
  imbalance: field('Lançamentos desequilibrados', 'Unbalanced entries', 'journal'),
  closed: field('Períodos encerrados', 'Closed periods', 'periods'),
  review: field('Itens a conciliar', 'Unreconciled items', 'reconciliation', 'count', 'position'),
  duplicates: field('Possíveis duplicidades', 'Potential duplicates', 'reconciliation', 'count', 'position'),
  evidenceGaps: field('Itens aguardando evidência', 'Items awaiting evidence', 'reconciliation', 'count', 'position'),
  received: field('Principal recebido', 'Principal received', 'gateway', 'money'),
  sent: field('Principal enviado', 'Principal sent', 'gateway', 'money'),
  fees: field('Taxas escrituradas', 'Posted Gateway fees', 'gateway', 'money'),
  confirmed: field('Movimentos confirmados', 'Confirmed movements', 'gateway'),
  pending: field('Movimentos pendentes', 'Pending movements', 'gateway'),
  available: field('Saldo disponível Gateway', 'Available Gateway balance', 'gateway', 'money', 'position'),
  reserved: field('Reservas de checkout ativas', 'Active checkout reservations', 'checkout', 'money', 'position'),
  settled: field('Alocações registradas na Arc', 'Recorded Arc allocations', 'settlements'),
  revenue: field('Receita', 'Revenue', 'reports', 'money'),
  cost: field('CMV', 'Cost of goods sold', 'reports', 'money'),
  gross: field('Lucro bruto', 'Gross profit', 'reports', 'money'),
  margin: field('Margem bruta', 'Gross margin', 'reports', 'percent'),
  net: field('Resultado líquido', 'Net result', 'reports', 'money'),
  sales: field('Vendas', 'Sales', 'sales'),
  customerOpen: field('Recebíveis de vendas', 'Outstanding sales receivables', 'accounts', 'money', 'position'),
  inventory: field('Valor do estoque', 'Inventory valuation', 'products', 'money', 'position'),
  stock: field('Quantidade em estoque', 'Stock quantity', 'products', 'quantity', 'position'),
  low: field('Produtos no mínimo', 'At or below minimum', 'products', 'count', 'position'),
  moves: field('Movimentos de estoque', 'Stock movements', 'moves'),
  delivered: field('Remessas entregues', 'Delivered shipments', 'shipments', 'count', 'position'),
  inbound: field('Entregas pendentes', 'Pending inbound shipments', 'shipments', 'count', 'position'),
  expected: field('Previsto nas linhas de recebimento', 'Expected on receipt lines', 'receipts', 'quantity'),
  deliveredQty: field('Recebido nas linhas', 'Received on receipt lines', 'receipts', 'quantity'),
  accepted: field('Aceito nas linhas de recebimento', 'Accepted on receipt lines', 'receipts', 'quantity'),
  discrepancies: field('Linhas com divergência', 'Discrepant receipt lines', 'receipts'),
  salaries: field('Salários pendentes', 'Open salary obligations', 'accounts', 'money', 'position'),
  paidSalary: field('Transferências salariais confirmadas', 'Confirmed salary transfers', 'gateway', 'money'),
  identity: field('Divergências de origem salarial', 'Payroll funding identity reviews', 'gateway'),
  payrollReview: field('Transferências salariais a conciliar', 'Payroll transfers awaiting reconciliation', 'gateway'),
  purchases: field('Compras', 'Purchase orders', 'purchases'),
  supplier: field('Obrigações de compras', 'Supplier obligations', 'accounts', 'money', 'position'),
  advances: field(
    'Adiantamentos escriturados até o fim do período',
    'Posted advances through period end',
    'journal',
    'money',
  ),
  priorRevenue: field('Receita do período anterior', 'Prior-period revenue', 'reports', 'money', 'comparison'),
  priorInflow: field('Entradas do período anterior', 'Prior-period inflows', 'journal', 'money', 'comparison'),
  rules: field('Regras fiscais vigentes validadas', 'Validated effective tax rules', 'taxRules'),
  taxable: field('Base tributável documentada', 'Documented taxable base', 'taxRules', 'money'),
  missingFiscal: field('Regras vigentes sem validação', 'Unvalidated effective rules', 'taxRules'),
} as const
export type Field = keyof typeof fields
function tool(id: Specialty, route: string, keys: readonly Field[], permissions: readonly Capability[] = scopes[id]) {
  return { id, version: 1 as const, route, keys, permissions, sources: ['browser_snapshot', 'server_verified'] as const }
}
export const tools = {
  finance: tool('finance', '/finance', [
    'inflow',
    'outflow',
    'receivable',
    'payable',
    'overdue',
    'working',
    'otherCurrency', 'openCustomers','overdueAR','overdueAP','lateAR30','lateAP30','dueIn','dueOut','expectedCash',
  ]),
  accounting: tool('accounting', '/accounting', ['journals', 'debit', 'credit', 'imbalance', 'closed', 'review','assets','liabilities','equity','statementGap','turnover','foreignBooks']),
  treasury: tool('treasury', '/treasury', [
    'received',
    'sent',
    'fees',
    'confirmed',
    'pending',
    'available',
    'reserved',
    'settled',
  ]),
  sales: tool('sales', '/sales', ['sales', 'revenue', 'cost', 'gross', 'margin', 'customerOpen','serviceSales','workOrders','appointments','customers']),
  inventory: tool('inventory', '/stock', ['stock', 'inventory', 'low', 'moves','weighted','wholesale']),
  logistics: tool('logistics', '/logistics', [
    'delivered',
    'inbound',
    'expected',
    'deliveredQty',
    'accepted',
    'discrepancies','incidents',
  ]),
  payroll: tool('payroll', '/employees', ['salaries', 'paidSalary', 'identity', 'payrollReview']),
  procurement: tool('procurement', '/purchases', ['purchases', 'supplier', 'advances', 'discrepancies','creditRecords','pendingRefunds','costTables','suppliers','purchaseValue']),
  risk: tool('risk', '/accounting', ['review', 'duplicates', 'evidenceGaps', 'overdue']),
  intelligence: tool('intelligence', '/reports', [
    'revenue',
    'cost',
    'gross',
    'margin',
    'net',
    'sales',
    'priorRevenue',
    'inflow',
    'priorInflow','operatingCosts',
  ]),
  tax: tool('tax', '/accounting', ['rules', 'missingFiscal', 'taxable']),
  executive: tool('executive', '/dashboard', ['revenue', 'gross', 'net', 'inflow', 'outflow', 'review', 'sales','workOrders','appointments','incidents','operatingCosts']),
} satisfies Record<Specialty, ReturnType<typeof tool>>
export type Source = 'browser_snapshot' | 'server_verified'
export type Quality = 'available' | 'incomplete' | 'unavailable'
export interface ToolInput {
  version: 1
  id: string
  org: string
  workspace: string
  agent: string
  tool: Specialty
  currency: CurrencyCode
  from: string
  to: string
}
export const isoDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value
export function validInput(v: unknown): v is ToolInput {
  return (
    record(v) &&
    Object.keys(v).length === 9 &&
    v.version === 1 &&
    validId(v.id) &&
    validId(v.org) &&
    (validId(v.workspace) || (typeof v.workspace === 'string' && /^~[0-9a-f-]{36}$/i.test(v.workspace))) &&
    validId(v.agent) &&
    specialties.includes(v.tool as Specialty) &&
    typeof v.currency === 'string' &&
    Object.prototype.hasOwnProperty.call(EXPONENT, v.currency) &&
    isoDay(v.from) &&
    isoDay(v.to) &&
    v.from <= v.to &&
    Date.parse(v.to) - Date.parse(v.from) <= 365 * 86400000
  )
}
export type Provenance =
  'browser_snapshot' | 'server_verified' | 'onchain_verified' | 'derived_from_verified_records' | 'unavailable'
export type Finding = {
  provenance: Provenance
  key: Field
  value: string | null
  quality: Quality
  currency?: CurrencyCode
  refs: string[]
}
export interface ToolReport {
  kind: 'deterministic'
  input: ToolInput
  source: Source
  generatedAt: string
  observedAt: string | null
  detail?:
    | { kind: 'trial_balance'; total: number; lines: { code: string; debit: string; credit: string }[] }
    | { kind: 'tax_rules'; total: number; lines: { id: string; validated: boolean }[] }
  rows: Finding[]
}
const fieldCurrency = (key: Field, currency: CurrencyCode): CurrencyCode =>
  ['sent', 'received', 'fees', 'paidSalary', 'available'].includes(key) ? 'USDC' : currency
const onlyKeys = (obj: Record<string, unknown>, allow: readonly string[]) => Object.keys(obj).every((k) => allow.includes(k))
export function report(input: ToolInput, source: Source, at: string, observedAt: string | null = at): ToolReport {
  if (!validInput(input)) throw Error('invalid_input')
  return {
    kind: 'deterministic',
    input,
    source,
    generatedAt: at,
    observedAt,
    rows: tools[input.tool].keys.map((key) => ({
      key,
      provenance: 'unavailable',
      value: null,
      quality: 'unavailable',
      refs: [],
      ...(fields[key].unit === 'money' ? { currency: fieldCurrency(key, input.currency) } : {}),
    })),
  }
}
export function setFinding(
  r: ToolReport,
  key: Field,
  value: string | bigint | number | null,
  refs: string[],
  quality: Quality = 'available',
  currency = r.input.currency,
) {
  const row = r.rows.find((x) => x.key === key)
  if (!row) return
  const amount = value === null ? null : String(value)
  if (amount !== null && !/^-?\d{1,40}(\.\d{1,12})?$/.test(amount)) throw Error('invalid_indicator')
  Object.assign(row, {
    value: amount,
    provenance:
      amount === null
        ? 'unavailable'
        : r.source === 'browser_snapshot'
          ? 'browser_snapshot'
          : 'derived_from_verified_records',
    quality: amount === null && quality === 'available' ? 'incomplete' : quality,
    refs: [...new Set(refs.filter(validId))].slice(0, 8),
  })
  if (fields[key].unit === 'money') row.currency = currency
}
export function validReport(v: unknown, input: ToolInput, source: Source): v is ToolReport {
  if (!record(v) || v.kind !== 'deterministic' || v.source !== source || !validInput(v.input) || !validInput(input))
    return false
  if (!onlyKeys(v, ['kind', 'input', 'source', 'generatedAt', 'observedAt', 'rows', 'detail'])) return false
  const returned = v.input
  if (
    !(Object.keys(input) as (keyof ToolInput)[]).every((k) => input[k] === returned[k]) ||
    typeof v.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(v.generatedAt)) ||
    !(v.observedAt === null || (typeof v.observedAt === 'string' && Number.isFinite(Date.parse(v.observedAt)))) ||
    !Array.isArray(v.rows)
  )
    return false
  if (v.detail !== undefined) {
    const d = v.detail
    if (
      !record(d) ||
      !onlyKeys(d, ['kind', 'total', 'lines']) ||
      !Array.isArray(d.lines) ||
      !Number.isSafeInteger(d.total) ||
      d.lines.length > 50 ||
      Number(d.total) < d.lines.length
    )
      return false
    if (d.kind === 'trial_balance' && input.tool === 'accounting') {
      if (
        !d.lines.every(
          (l: unknown) =>
            record(l) &&
            onlyKeys(l, ['code', 'debit', 'credit']) &&
            validId(l.code) &&
            typeof l.debit === 'string' &&
            typeof l.credit === 'string' &&
            /^\d{1,40}$/.test(l.debit) &&
            /^\d{1,40}$/.test(l.credit),
        )
      )
        return false
    } else if (d.kind === 'tax_rules' && input.tool === 'tax') {
      if (
        !d.lines.every(
          (l: unknown) => record(l) && onlyKeys(l, ['id', 'validated']) && validId(l.id) && typeof l.validated === 'boolean',
        )
      )
        return false
    } else return false
  }
  const keys = tools[input.tool].keys
  return (
    v.rows.length === keys.length &&
    v.rows.every((r: unknown, i: number) => {
      if (
        !record(r) ||
        !onlyKeys(r, ['key', 'currency', 'value', 'quality', 'refs', 'provenance']) ||
        r.key !== keys[i] ||
        !Array.isArray(r.refs) ||
        r.refs.length > 8 ||
        !r.refs.every(validId)
      )
        return false
      const unit = fields[keys[i]].unit
      return (
        r.provenance ===
          (r.value === null
            ? 'unavailable'
            : source === 'browser_snapshot'
              ? 'browser_snapshot'
              : 'derived_from_verified_records') &&
        ['available', 'incomplete', 'unavailable'].includes(String(r.quality)) &&
        (r.value === null
          ? r.quality !== 'available'
          : r.quality !== 'unavailable' &&
            typeof r.value === 'string' &&
            (unit === 'quantity' || unit === 'percent' ? /^-?\d{1,40}(\.\d{1,12})?$/ : /^-?\d{1,40}$/).test(r.value)) &&
        (unit === 'money' ? r.currency === fieldCurrency(keys[i], input.currency) : r.currency === undefined)
      )
    })
  )
}
export function isStale(r: ToolReport, now = Date.now()) {
  return r.observedAt !== null && now - Date.parse(r.observedAt) > 300_000
}

// Compatibility at rest only. Never accept a shortened request or provider report.
const previousWidths: Partial<Record<Specialty, number>> = {
  finance:7, accounting:6, sales:9, procurement:7, intelligence:9, executive:10,
}
export function restoredReport(v:unknown, input:ToolInput, source:Source): ToolReport | null {
  if (validReport(v,input,source)) return v
  if (!validInput(input) || !record(v) || !Array.isArray(v.rows) ||
      previousWidths[input.tool] !== v.rows.length) return null
  const tail=report(input,source,new Date(0).toISOString(),null).rows.slice(v.rows.length)
  const full={...v,rows:[...(v.rows as unknown[]),...tail]}
  return validReport(full,input,source) ? full : null
}
