import {
  Wallet,
  BookOpen,
  Landmark,
  ShoppingCart,
  Boxes,
  Truck,
  BadgeDollarSign,
  PackageSearch,
  ShieldCheck,
  ChartNoAxesCombined,
  ReceiptText,
  BriefcaseBusiness,
} from 'lucide-react'
import { t } from '@/lib/i18n'
import { SPECIALTIES } from '@/lib/agents'
import { specialties, type Specialty, type Capability } from '@/lib/ai-contract'

const catalog = {
  finance: [
    Wallet,
    'Finanças',
    'Finance',
    'Revise o caixa escriturado e os títulos em aberto.',
    'Review booked cash flows and open obligations.',
  ],
  accounting: [
    BookOpen,
    'Contabilidade',
    'Accounting',
    'Consulte o razão e as aprovações pendentes.',
    'Inspect journal activity and pending approvals.',
  ],
  treasury: [
    Landmark,
    'Tesouraria',
    'Treasury',
    'Acompanhe movimentos confirmados e taxas Gateway.',
    'Review confirmed movements and Gateway fees.',
  ],
  sales: [ShoppingCart, 'Vendas', 'Sales', 'Acompanhe as vendas realizadas no mês.', 'Track sales recorded this month.'],
  inventory: [
    Boxes,
    'Estoque',
    'Inventory',
    'Identifique produtos abaixo do estoque mínimo.',
    'Identify products below their minimum stock level.',
  ],
  logistics: [
    Truck,
    'Logística',
    'Logistics',
    'Verifique o progresso das remessas e entregas.',
    'Review shipment and delivery progress.',
  ],
  payroll: [
    BadgeDollarSign,
    'Folha salarial',
    'Payroll',
    'Revise obrigações salariais em aberto.',
    'Review open payroll obligations.',
  ],
  procurement: [
    PackageSearch,
    'Compras',
    'Procurement',
    'Relacione compras recentes e necessidades de reposição.',
    'Compare purchasing activity with replenishment needs.',
  ],
  risk: [
    ShieldCheck,
    'Risco e conformidade',
    'Risk & Compliance',
    'Identifique aprovações e obrigações que exigem atenção.',
    'Identify approvals and obligations requiring attention.',
  ],
  intelligence: [
    ChartNoAxesCombined,
    'Inteligência de negócios',
    'Business Intelligence',
    'Compare os indicadores mensais de vendas e compras.',
    'Compare monthly sales and purchasing activity.',
  ],
  tax: [
    ReceiptText,
    'Tributos',
    'Tax',
    'Consulte regras tributárias validadas e atividade contábil.',
    'Review validated tax rules and journal activity.',
  ],
  executive: [
    BriefcaseBusiness,
    'Gestão executiva',
    'Executive',
    'Resuma as operações, o fluxo de caixa e as aprovações.',
    'Summarize operations, cash flow and outstanding approvals.',
  ],
} as const
const labels: Record<Capability, [string, string]> = {
  cashFlow: ['Fluxo de caixa', 'Cash flow'],
  obligations: ['Títulos a pagar e receber', 'Payables & receivables'],
  ledger: ['Razão geral', 'General ledger'],
  treasury: ['Movimentos Gateway', 'Gateway movements'],
  sales: ['Vendas', 'Sales'],
  purchasing: ['Compras', 'Purchases'],
  inventory: ['Estoque', 'Inventory'],
  logistics: ['Entregas', 'Deliveries'],
  payroll: ['Obrigações salariais', 'Salary obligations'],
  reconciliation: ['Aprovações', 'Approvals'],
  intelligence: ['Indicadores mensais', 'Monthly indicators'],
  tax: ['Regras tributárias', 'Tax rules'],
}
export const capabilityLabel = (c: Capability) => t(...labels[c])
export const specialtyName = (s: Specialty) => t(catalog[s][1], catalog[s][2])
export const specialtyIcon = (s: Specialty) => {
  const Icon = catalog[s][0]
  return <Icon size={20} strokeWidth={1.75} />
}
export const specialtyTone = (s: Specialty) =>
  (
    ({
      finance: 'ok',
      sales: 'warn',
      treasury: 'sky',
      inventory: 'sky',
      logistics: 'violet',
      payroll: 'ok',
      procurement: 'sky',
      risk: 'warn',
      intelligence: 'violet',
      tax: 'sky',
      executive: 'violet',
      accounting: 'violet',
    }) as const
  )[s]
export function template(s: Specialty) {
  return {
    key: s,
    specialty: s,
    name: t('Agente de ' + catalog[s][1], catalog[s][2] + ' Agent'),
    description: t(catalog[s][3], catalog[s][4]),
  }
}
// Keep the original six-specialty catalog API for v1 consumers.
export const agentTemplates = () => SPECIALTIES.map(template)
export const operationsCatalog = () => specialties.map(template)
export type AgentTemplate = ReturnType<typeof template>
