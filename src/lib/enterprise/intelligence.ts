import { tools } from '../business-tools'
import { record, type Capability, type Specialty } from '../ai-contract'

// A suggestion never runs a report, authorizes access or replaces conversation.
export function questionTool(text: string): Specialty | undefined {
  const q=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  const rules:[Specialty,RegExp][]=[
    ['accounting',/balanc(o|ete)|balance sheet|trial balance|razao|general ledger|giro d[eo] estoque|inventory turnover/],
    ['payroll',/folha|salari|payroll|wages/],
    ['treasury',/gateway|tesouraria|treasury|wallet|carteira/],
    ['finance',/vencid|a pagar|a receber|vencimento|overdue|payable|receivable|cash flow|fluxo de caixa|working capital|capital de giro|must be paid/],
    ['intelligence',/receita|revenue|lucro|profit|margem|margin|despes|expense|dre\b|faturamento|income statement/],
    ['inventory',/estoque|stock|inventory/],['procurement',/fornecedor|supplie|purchas|compra/],
    ['sales',/venda|sales|customer|cliente/],['logistics',/logistic|shipment|remessa/],
    ['tax',/imposto|tribut|fiscal|\btax/],['risk',/risc|risk|concilia|reconcil/],
  ]
  return rules.find(([,pattern])=>pattern.test(q))?.[0]
}

export function dataScope(tool: Specialty | undefined, caps: readonly Capability[]): readonly Capability[] {
  if (!tool || !tools[tool].permissions.every(c=>caps.includes(c))) return []
  return tools[tool].permissions
}
export const workloads=['conversation','operations','finance','documents','accounting','strategy','audit'] as const
export type Workload=typeof workloads[number]

// Suggestions only. Explicit choice is still required, and dispatch validates the live catalogue again.
export function routingOptions(policy: string | undefined, catalogue:readonly string[],limits:Map<string,number>) {
  const eligible:Partial<Record<Workload,string>>={}
  if (!policy || policy.length>2048) return eligible
  try {
    const routes:unknown=JSON.parse(policy)
    if(!record(routes))return eligible
    for(const task of workloads){
      const id=routes?.[task]
      if(typeof id==='string' && catalogue.includes(id) && limits.has(id)) eligible[task]=id
    }
  } catch { return {} }
  return eligible
}
