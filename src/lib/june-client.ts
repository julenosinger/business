import { record, matchesReceipt, validAnalysis } from './ai-contract'
import type { JuneStatus, TurnOptions } from './june-contract'
import type { ChatClientResult } from './chat-client'
import { t } from './i18n'

export const juneLabels = (state: JuneStatus['state'] | 'connecting') =>
  ({
    pilot_closed: t('Piloto indisponível neste ambiente', 'Pilot unavailable in this environment'),
    available: t('Catálogo conectado', 'Catalogue connected'),
    connecting: t('Conectando…', 'Connecting…'),
    authentication_required: t('Sessão da aplicação indisponível', 'App session unavailable'),
    provider_not_configured: t('Provedor não configurado', 'Provider not configured'),
    insufficient_credits: t('Créditos insuficientes', 'Insufficient credits'),
    rate_limited: t('Limite de solicitações atingido', 'Rate limited'),
    provider_unavailable: t('Provedor indisponível', 'Provider unavailable'),
    local_reports_only: t('Modo local', 'Local mode'),
    budget_exhausted: t('Orçamento esgotado', 'Budget exhausted'),
    policy_required: t('Aguardando política de uso', 'Usage policy required'),
  })[state]
export function junePreview() {
  return typeof location !== 'undefined' && (location.hostname.endsWith('.global-business-os-746.pages.dev') || location.hostname.endsWith('.estockmerge-ai-preview.pages.dev'))
}
export async function probeJune(): Promise<JuneStatus | null> {
  if (!junePreview()) return null
  const r = await fetch('/api/copilot/status', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!r.headers.get('content-type')?.includes('application/json')) return null
  const b: unknown = await r.json()
  if (
    !record(b) ||
    b.runtime !== 'june-edge' ||
    typeof b.authenticated !== 'boolean' ||
    ![
      'pilot_closed',
      'available',
      'authentication_required',
      'provider_not_configured',
      'insufficient_credits',
      'rate_limited',
      'provider_unavailable',
      'local_reports_only',
      'budget_exhausted',
      'policy_required',
    ].includes(String(b.state))
  )
    return null
  if (
    b.models !== undefined &&
    (!Array.isArray(b.models) ||
      !b.models.every((m) => record(m) && typeof m.id === 'string' && typeof m.eligible === 'boolean'))
  )
    return null
  return b as unknown as JuneStatus
}
// Never send company data, login credentials or a wallet to open a trial.
// Collapse simultaneous mounts and recheck the cookie inside the cross-tab lock.
const opening = new Map<string, Promise<JuneStatus | null>>()
export async function resolveJune(scope?:string):Promise<JuneStatus|null> {
  const status = await probeJune()
  if (!scope || !/^~[a-f0-9-]{36}$/i.test(scope) || !status?.automaticSession ||
      status.authenticated || status.state!=='authentication_required') return status
  const pending = opening.get(scope)
  if (pending) return pending
  const start = async () => {
    const current = await probeJune()
    if (!current?.automaticSession || current.authenticated) return current
    const response = await fetch('/api/copilot/session',{
      method:'POST', credentials:'same-origin', cache:'no-store', redirect:'error',
      signal:AbortSignal.timeout(8000),
      headers:{'content-type':'application/json','x-gbos-csrf':'1'},
      body:JSON.stringify({workspace:scope}),
    })
    if (!response.ok) {
      const reason:unknown=await response.json()
      const state = record(reason) && reason.error === 'budget_exhausted' ? 'budget_exhausted'
        : response.status===429 ? 'rate_limited' : response.status===409 ? 'policy_required' : 'pilot_closed'
      return {...current,state} as JuneStatus
    }
    return probeJune()
  }
  const task = navigator.locks ? navigator.locks.request('gbos:copilot:session',start) : start()
  opening.set(scope,task)
  try {return await task} finally {opening.delete(scope)}
}

export async function juneChat(
  message: string,
  context: unknown,
  signal: AbortSignal,
  options?: TurnOptions,
): Promise<ChatClientResult> {
  if (!options) return { ok: false, error: 'missing_request_identity' }
  const { id, conversation, report } = options
  const r = await fetch('/api/copilot/chat', {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    signal,
    headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1' },
    body: JSON.stringify({ id, conversation, message, context, report, reviewPoint:options.reviewPoint }),
  })
  if (!r.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result: unknown = await r.json()
    if (
      r.ok &&
      record(result) &&
      result.ok === true &&
      typeof result.text === 'string' &&
      validAnalysis(context) &&
      matchesReceipt(result.receipt, context)
    )
      return { ok: true, text: result.text, receipt: result.receipt }
    return {
      ok: false,
      error: record(result) && typeof result.error === 'string' ? result.error : 'provider_unavailable',
    }
  }
  if (!r.ok || !r.body) return { ok: false, error: 'response_interrupted' }
  const reader = r.body.getReader(),
    decoder = new TextDecoder()
  let buffer = '',
    text = '',
    receipt
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const frame: unknown = JSON.parse(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
        if (!record(frame)) return { ok: false, error: 'response_interrupted' }
        if (typeof frame.error === 'string') return { ok: false, error: frame.error }
        if (typeof frame.delta === 'string' && !receipt) {
          text += frame.delta
          options.onDelta?.(text)
        } else if (frame.receipt && !receipt) receipt = frame.receipt
        else return { ok: false, error: 'response_interrupted' }
      }
      if (buffer.length + text.length > 64_000) return { ok: false, error: 'response_interrupted' }
    }
    if (!validAnalysis(context) || !matchesReceipt(receipt, context) || !text || buffer.trim())
      return { ok: false, error: 'response_interrupted' }
    return { ok: true, text, receipt }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
