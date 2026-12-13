import { record } from '../../src/lib/ai-contract'
import { modelId } from '../../src/lib/june-contract'

export const juneOrigin = 'https://api.blockchain.info/ai/api/v1'
export class EdgeError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}
export interface JuneEnv {
  JUNE_API_KEY?: string
  JUNE_API_BASE_URL?: string
  JUNE_DEFAULT_MODEL?: string
  GBOS_AI_PROVIDER?: string
  // Approved upper USD microdollars for one bounded call, including provider overhead.
  JUNE_MODEL_POLICY?: string
  JUNE_STREAMING?: string
}
export type Messages = { role: 'system' | 'user' | 'assistant'; content: string }[]
export const encodedSize = (v: string) => new TextEncoder().encode(v).byteLength
export const sha = async (v: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
export async function readLimited(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) throw new EdgeError(400, 'invalid_body')
  let size = 0,
    text = ''
  const reader = body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) throw new EdgeError(413, 'body_too_large')
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
export function approvedModels(env: JuneEnv): Map<string, number> {
  let data: unknown
  try {
    data = JSON.parse(env.JUNE_MODEL_POLICY ?? '{}')
  } catch {
    throw new EdgeError(503, 'policy_required')
  }
  if (!record(data) || Object.keys(data).length > 100) throw new EdgeError(503, 'policy_required')
  const caps = new Map<string, number>()
  for (const [id, amount] of Object.entries(data)) {
    if (!modelId(id) || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 || amount > 500000)
      throw new EdgeError(503, 'policy_required')
    caps.set(id, amount)
  }
  return caps
}
async function juneFetch(env: JuneEnv, path: '/models' | '/chat/completions', init: RequestInit, send: typeof fetch) {
  if (!env.JUNE_API_KEY || env.GBOS_AI_PROVIDER !== 'june' || env.JUNE_API_BASE_URL !== juneOrigin)
    throw new EdgeError(503, 'provider_not_configured')
  const res = await send(juneOrigin + path, {
    ...init,
    redirect: 'manual',
    headers: { authorization: 'Bearer ' + env.JUNE_API_KEY, 'content-type': 'application/json' },
    cache: 'no-store',
  })
  if (!res.ok) {
    await res.body?.cancel()
    if (res.status === 402) throw new EdgeError(402, 'insufficient_credits')
    if (res.status === 429) throw new EdgeError(429, 'rate_limited')
    throw new EdgeError(502, 'provider_unavailable')
  }
  return res
}
const catalogueCache = new Map<string, { at: number; ids: string[] }>()
export async function catalogue(env: JuneEnv, send: typeof fetch = fetch) {
  const key = await sha(env.JUNE_API_KEY ?? '')
  const cached = catalogueCache.get(key)
  if (cached && Date.now() - cached.at < 60_000) return cached
  const res = await juneFetch(env, '/models', { signal: AbortSignal.timeout(6000) }, send)
  const json: unknown = JSON.parse(await readLimited(res.body, 1_000_000))
  if (!record(json) || !Array.isArray(json.data)) throw new EdgeError(502, 'provider_unavailable')
  const ids = [...new Set(json.data.flatMap((m) => (record(m) && modelId(m.id) ? [m.id] : [])))].sort()
  const next = { at: Date.now(), ids }
  if (catalogueCache.size >= 8) catalogueCache.clear()
  catalogueCache.set(key, next)
  return next
}
export function chooseModel(
  ids: string[],
  caps: Map<string, number>,
  requested: string,
  preferred: string,
  economical: boolean,
  complex: boolean,
) {
  const choice = requested || preferred
  if (!ids.includes(choice) || !caps.has(choice)) throw new EdgeError(409, 'model_unavailable')
  if (requested || !economical || complex) return choice
  return ids.filter((id) => caps.has(id)).reduce((best, id) => (caps.get(id)! < caps.get(best)! ? id : best), choice)
}
export interface Usage {
  input: number | null
  output: number | null
}
function usage(v: unknown): Usage {
  const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null)
  return { input: record(v) ? count(v.prompt_tokens) : null, output: record(v) ? count(v.completion_tokens) : null }
}
export async function completion(
  env: JuneEnv,
  model: string,
  messages: Messages,
  signal: AbortSignal,
  onDelta: (s: string) => void,
  send: typeof fetch = fetch,
) {
  const streaming = env.JUNE_STREAMING === '1'
  const res = await juneFetch(
    env,
    '/chat/completions',
    { method: 'POST', signal, body: JSON.stringify({ model, messages, max_tokens: 512, stream: streaming }) },
    send,
  )
  if (!streaming) {
    const j = JSON.parse(await readLimited(res.body, 96_000))
    const text = j.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text.trim() || encodedSize(text) > 24_000)
      throw new EdgeError(502, 'invalid_completion')
    return { text, complete: j.choices[0]?.finish_reason === 'stop', usage: usage(j.usage) }
  }
  if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream'))
    throw new EdgeError(502, 'stream_unavailable')
  const reader = res.body.getReader(),
    decoder = new TextDecoder()
  const secret=env.JUNE_API_KEY!
  let sent=0
  let buffer = '',
    text = '',
    bytes = 0,
    end = false,
    finished = false,
    complete = false,
    counts = usage(null)
  try {
    while (!end) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.length
      if (bytes > 512_000) throw new EdgeError(502, 'stream_too_large')
      buffer += decoder.decode(chunk.value, { stream: true })
      let boundary
      while ((boundary = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, boundary).trimEnd()
        buffer = buffer.slice(boundary + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') {
          end = true
          break
        }
        const event = JSON.parse(data)
        if (event.error) throw new EdgeError(502, 'provider_unavailable')
        if (event.usage) counts = usage(event.usage)
        const choice = event.choices?.[0],
          delta = choice?.delta?.content
        if (choice?.finish_reason === 'stop' || choice?.finish_reason === 'length') {
          finished = true
          complete = choice.finish_reason === 'stop'
        }
        if (typeof delta === 'string' && delta) {
          text += delta
          if (encodedSize(text) > 24_000) throw new EdgeError(502, 'stream_too_large')
          if(text.includes(secret))throw new EdgeError(502,'sensitive_output')
          // Hold a possible prefix even when a secret spans multiple SSE frames.
          let held=Math.min(secret.length-1,text.length)
          while(held && !text.endsWith(secret.slice(0,held)))held--
          if(text.length-held>sent)onDelta(text.slice(sent,text.length-held))
          sent=text.length-held
        }
      }
    }
    if (!end || !finished || !text.trim()) throw new EdgeError(502, 'response_interrupted')
    if(text.length>sent)onDelta(text.slice(sent))
    return { text, complete, usage: counts }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
