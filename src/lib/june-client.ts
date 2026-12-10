import { record, matchesReceipt, validAnalysis } from './ai-contract'
import type { JuneStatus, TurnOptions } from './june-contract'
import type { ChatClientResult } from './chat-client'
import { t } from './i18n'

export const juneLabels = (state: JuneStatus['state'] | 'connecting') =>
  ({
    available: t('Catálogo conectado', 'Catalogue connected'),
    connecting: t('Conectando…', 'Connecting…'),
    authentication_required: t('Autenticação necessária', 'Authentication required'),
    provider_not_configured: t('Provedor não configurado', 'Provider not configured'),
    insufficient_credits: t('Créditos insuficientes', 'Insufficient credits'),
    rate_limited: t('Limite de solicitações atingido', 'Rate limited'),
    provider_unavailable: t('Provedor indisponível', 'Provider unavailable'),
    local_reports_only: t('Somente relatórios locais', 'Local reports only'),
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
