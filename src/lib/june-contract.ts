import type { Capability, ExecutionReceipt } from './ai-contract'
import type { ToolReport } from './business-tools'

export const pilotHost='work-ai-intelligence-2-3d-ju.estockmerge-ai-preview.pages.dev'
export function canonicalPreview(url:URL) {
  if(url.protocol!=='https:' || url.port || url.hostname===pilotHost || !(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.estockmerge-ai-preview\.pages\.dev$/i.test(url.hostname))) return null
  return 'https://'+pilotHost+url.pathname+url.search+url.hash
}

export const nativeBranch = 'work/ai-intelligence-2.2-june-cloudflare'
export const modelId = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(s)
export type JuneState =
  | 'pilot_closed'
  | 'available'
  | 'authentication_required'
  | 'identity_unavailable'
  | 'access_denied'
  | 'provider_not_configured'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'local_reports_only'
  | 'budget_exhausted'
  | 'policy_required'
export interface JuneModel {
  id: string
  family: string
  eligible: boolean
}
export type PilotIssue = 'origin_mismatch' | 'runtime_missing' | 'window_missing' | 'window_invalid'
  | 'window_pending' | 'window_expired' | 'catalogue_not_authorized' | 'model_mismatch'
  | 'access_revoked' | 'spending_closed' | 'spending_invalid' | 'spending_expired'
  | 'reservation_mismatch' | 'session_changed' | 'history_mismatch' | 'cookie_unavailable'
export interface JuneStatus {
  enterprise?: boolean
  historyKey?: string
  pilotIssue?: PilotIssue
  renewSession?: boolean
  recommendations?:Partial<Record<import('./enterprise/intelligence').Workload,string>>
  windowEnds?:string
  automaticSession?: boolean
  synthetic?: boolean
  remainingRequests?: number
  pilot?: {maxMicroUsd:number; maxRequests:number}
  interactive?: boolean
  localCapabilities?: string[]
  runtime: 'june-edge'
  state: JuneState
  authenticated: boolean
  bindings?: { key: boolean; database: boolean; provider: boolean; baseUrl: boolean; defaultModel: boolean }
  agents?: string[]
  administrator?: boolean
  org?: string
  workspace?: string
  sessionView?: string
  capabilities?: Capability[]
  models?: JuneModel[]
  defaultModel?: string
  routing?: 'economical' | 'default'
  catalogAt?: string
  verifiedAt?: string | null
  daily?: number
  monthly?: number
  reservedMonthly?: number
  inputTokens?: number | null
  outputTokens?: number | null
}
export interface TurnOptions {
  id: string
  conversation: string
  report?: ToolReport
  reviewPoint?: import('./enterprise/june-proposal').ReviewPoint
  onDelta?: (text: string) => void
}
export type JuneFrame = { delta: string } | { error: string } | { receipt: ExecutionReceipt }

// Resolve only the conversational principal. Never attach a local ledger to it.
export function conversationOrg(localOrg: string, scope: string, status?: JuneStatus) {
  if (localOrg === 'local' && scope.startsWith('~') && status?.enterprise && !status.synthetic &&
      status.authenticated && status.org && status.workspace === status.org && status.org !== 'local' &&
      /^[a-f0-9]{64}$/.test(status.historyKey ?? '')) return status.org
  return localOrg
}

export function historyScope(scope:string, status?:JuneStatus, enterpriseHost=false) {
  if (!status?.enterprise && !enterpriseHost) return scope
  // Do not briefly mount a browser profile's history before the server replies.
  // A local profile stays local even when it displays the ERP's verified reports.
  if (status?.enterprise && status.authenticated && status.workspace && status.workspace === status.org &&
      /^[a-f0-9]{64}$/.test(status.historyKey??'')) {
    if (status.workspace === scope) return JSON.stringify(['erp',scope,status.historyKey])
    if (scope.startsWith('~')) return JSON.stringify(['erp',status.workspace,status.historyKey,scope])
  }
  return JSON.stringify(['pending',scope])
}
