/** Shared read-only contract. No tools, financial mutations or provider credentials. */
export const metrics = {
  cashFlow: ['journalInflowMinor', 'journalOutflowMinor'],
  obligations: [
    'openPayables',
    'openReceivables',
    'payableInReportingCurrencyMinor',
    'receivableInReportingCurrencyMinor',
    'otherCurrencyObligations',
  ],
  ledger: ['journalEntries'],
  treasury: ['confirmedMovements', 'pendingMovements', 'gatewayFeesUsdcMinor'],
  sales: ['monthlySales', 'salesRevenueMinor'],
  purchasing: ['monthlyPurchases', 'purchaseValueMinor'],
  inventory: ['products', 'belowMinimum', 'inventoryValueMinor'],
  logistics: ['shipments', 'delivered'],
  payroll: ['openSalaryObligations'],
  reconciliation: ['pendingApprovals'],
  intelligence: [
    'monthlySales',
    'monthlyPurchases',
    'reportRevenueMinor',
    'reportGrossProfitMinor',
    'reportNetResultMinor',
    'incompleteCogs',
    'unconvertedCurrencies',
  ],
  tax: ['validatedRules'],
} as const
export type Capability = keyof typeof metrics
export const scopes = {
  finance: ['cashFlow', 'obligations'],
  accounting: ['ledger', 'reconciliation'],
  treasury: ['treasury', 'cashFlow'],
  sales: ['sales'],
  inventory: ['inventory'],
  logistics: ['logistics'],
  payroll: ['payroll', 'obligations'],
  procurement: ['purchasing', 'inventory'],
  risk: ['reconciliation', 'obligations'],
  intelligence: ['intelligence', 'sales'],
  tax: ['tax', 'ledger'],
  executive: ['intelligence', 'cashFlow', 'reconciliation'],
} as const satisfies Record<string, readonly Capability[]>
export type Specialty = keyof typeof scopes
export const capabilityKeys = Object.keys(metrics) as Capability[]
export const specialties = Object.keys(scopes) as Specialty[]
export const providers = { june: 'supported', openai: 'supported', anthropic: 'supported', deepseek: 'planned', gemini: 'planned' } as const
export type ProviderPreference = 'default' | 'openai' | 'anthropic' | 'june'
export type ExecutionMode = 'general' | Specialty
export const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(v)
export const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const allowedScopes = (mode: ExecutionMode): readonly Capability[] =>
  mode === 'general' ? capabilityKeys : scopes[mode]

export interface AnalysisRequest {
  version: 2
  workspace?: string
  org: string
  source: 'browser_snapshot'
  environment: 'mainnet'
  currency: string
  period: { from: string; to: string }
  asOf: string
  mode: ExecutionMode
  agent: string
  instructions: string
  provider: ProviderPreference
  model: string
  data: Partial<Record<Capability, Record<string, number | string>>>
}
export interface ExecutionReceipt {
  verifiedReport?: import('./business-tools').ToolReport
  id: string
  provider: string
  model: string
  at: string
  org: string
  agent: string
  capabilities: Capability[]
}
export interface ProviderFeatures {
  streaming: boolean
  memory: 'none' | 'conversation'
  usage: 'unavailable' | { inputTokens: number; outputTokens: number }
  routing: 'explicit' | 'automatic'
  collaboration: 'single' | 'multi-agent'
}
export function validAnalysis(v: unknown): v is AnalysisRequest {
  if (
    !record(v) ||
    v.version !== 2 ||
    !validId(v.org) ||
    (v.workspace !== undefined &&
      (v.org !== 'local' || typeof v.workspace !== 'string' || !/^~[0-9a-f-]{36}$/i.test(v.workspace))) ||
    !validId(v.agent) ||
    v.source !== 'browser_snapshot' ||
    v.environment !== 'mainnet' ||
    typeof v.currency !== 'string' ||
    !['USDC', 'USD', 'BRL', 'EUR'].includes(v.currency) ||
    !record(v.period) ||
    Object.keys(v.period).length !== 2 ||
    ![v.period.from, v.period.to].every((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) ||
    typeof v.asOf !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.asOf) ||
    !(v.mode === 'general' || specialties.includes(v.mode as Specialty)) ||
    !record(v.data) ||
    typeof v.provider !== 'string' ||
    !['openai', 'anthropic', 'default', 'june'].includes(v.provider) ||
    typeof v.model !== 'string' ||
    v.model.length > 128 ||
    typeof v.instructions !== 'string' ||
    v.instructions.length > 1000 ||
    Object.keys(v).some(
      (k) =>
        ![
          'version',
          'workspace',
          'org',
          'agent',
          'mode',
          'instructions',
          'source',
          'environment',
          'currency',
          'asOf',
          'period',
          'provider',
          'model',
          'data',
        ].includes(k),
    )
  )
    return false
  if (
    (v.agent === 'general') !== (v.mode === 'general') ||
    (v.agent.startsWith('template:') && v.agent !== 'template:' + String(v.mode))
  )
    return false
  return Object.entries(v.data).every(([k, row]) => {
    const cap = k as Capability
    if (!allowedScopes(v.mode as ExecutionMode).includes(cap) || !record(row)) return false
    return (
      Object.keys(row).length === metrics[cap].length &&
      Object.entries(row).every(
        ([key, value]) =>
          (metrics[cap] as readonly string[]).includes(key) &&
          (key.endsWith('Minor')
            ? typeof value === 'string' &&
              (/^(reportGrossProfitMinor|reportNetResultMinor)$/.test(key) ? /^-?\d{1,40}$/ : /^\d{1,40}$/).test(value)
            : typeof value === 'number' && Number.isSafeInteger(value) && value >= 0),
      )
    )
  })
}

export function matchesReceipt(value: unknown, request: AnalysisRequest): value is ExecutionReceipt {
  if (
    !record(value) ||
    !validId(value.id) ||
    value.org !== request.org ||
    value.agent !== request.agent ||
    typeof value.provider !== 'string' ||
    !Object.keys(providers).includes(value.provider) ||
    providers[value.provider as keyof typeof providers] !== 'supported' ||
    (request.provider !== 'default' && value.provider !== request.provider && !(value.provider === 'june' && typeof value.model === 'string' && value.model.startsWith(request.provider + '/'))) ||
    typeof value.model !== 'string' ||
    !value.model ||
    (request.model && value.model !== request.model) ||
    typeof value.at !== 'string' ||
    !Number.isFinite(Date.parse(value.at)) ||
    !Array.isArray(value.capabilities)
  )
    return false
  const submitted = Object.keys(request.data)
  return (
    value.capabilities.length === submitted.length &&
    new Set(value.capabilities).size === submitted.length &&
    value.capabilities.every((c: unknown) => typeof c === 'string' && submitted.includes(c))
  )
}
