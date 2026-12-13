/**
 * Runtime de IA (fase UI 2.4.2) — inicialização automática e autenticação por sessão.
 *
 * NENHUM token/segredo é embutido no bundle. A configuração usa apenas:
 * - VITE_AI_BACKEND_URL — URL do backend (configuração, não segredo).
 *
 * A autenticação é por sessão: o dono faz login com `GBOS_LOGIN_SECRET` (servidor) via `login()`, e o
 * servidor define um cookie HttpOnly de sessão. O transporte usa `credentials: 'include'`.
 */
import { juneChat, resolveJune, junePreview, enterpriseHost } from './june-client'
import { canonicalPreview, type JuneStatus } from './june-contract'
import { capabilityKeys, type Capability } from './ai-contract'
import { createChatTransport, CSRF_HEADER } from './chat-client'
import { configureChatTransport, chatTransportConfigured } from './chat'

// Acesso defensivo: em build Vite `import.meta.env` existe; em testes Bun pode ser ausente.
const env = import.meta.env as unknown as { VITE_AI_BACKEND_URL?: string; MODE?: string } | undefined
const origin = env?.MODE && typeof location !== 'undefined' ? location.origin : undefined
const isolatedPages = origin && (junePreview() || enterpriseHost())
const url = isolatedPages ? origin : env?.VITE_AI_BACKEND_URL?.trim() || origin

let native = false
let initialized = false

export function initChatRuntime(): void {
  if (initialized) return
  initialized = true
  const canonical=typeof location==='undefined' ? null : canonicalPreview(new URL(location.href))
  if (canonical) {
    try { location.replace(canonical); return } catch { /* Keep local tools available if navigation is denied. */ }
  }
  if (url) {
    const direct = createChatTransport({url})
    configureChatTransport((...args) => native ? juneChat(...args) : direct(...args))
  }
}

export function aiConfigured(): boolean {
  return chatTransportConfigured()
}

export function aiBackendUrl(): string | undefined {
  return url || undefined
}

function baseUrl(): string | undefined {
  return url?.replace(/\/+$/, '')
}

/** Estado real de conexão do chat (transporte + backend + sessão + provedor). */
export type AiStatus = (
  | { kind: 'not_configured' }
  | { kind: 'unavailable' }
  | { kind: 'unauthenticated' }
  | { kind: 'no_provider'; workspaceId?: string; sessionView?: string; org?: string; capabilities?: Capability[] }
  | {
      kind: 'ready'
      workspaceId?: string
      sessionView?: string
      provider: string
      model: string
      org: string
      capabilities: Capability[]
      verifiedAt: string | null
    }

) & { june?: JuneStatus }

export async function fetchChatStatus(scope?: string): Promise<AiStatus> {
  if (!chatTransportConfigured()) return { kind: 'not_configured' }
  const base = baseUrl()
  if (!base) return { kind: 'not_configured' }
  try {
    const june = await resolveJune(scope).catch((error:unknown):JuneStatus=>{
      if (enterpriseHost()) return {runtime:'june-edge',enterprise:true,state:'identity_unavailable',authenticated:false}
      throw error
    })
    if (!june && origin?.endsWith('.estockmerge-ai-preview.pages.dev')) return {kind:'unavailable'}
    native = !!june
    if (june) {
      const common={june,org:june.org,workspaceId:june.workspace,sessionView:june.sessionView,capabilities:june.capabilities??[]}
      if(june.state==='available'&&june.org&&june.workspace&&june.defaultModel)
        return {...common,kind:'ready',provider:'june',model:june.defaultModel,org:june.org,verifiedAt:june.verifiedAt??null}
      if(june.state==='authentication_required')return {kind:'unauthenticated',june}
      if(june.authenticated)return {...common,kind:'no_provider'}
      return {kind:'unavailable',june}
    }
    const res = await fetch(`${base}/api/chat/status?workspace=2`, {
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!res.ok) return { kind: 'unavailable' }
    const body = (await res.json()) as {
      provider?: string | null
      authenticated?: boolean
      workspace?: {
        workspaceId?: string
        sessionView?: string
        organizationId: string
        model: string
        capabilities: Capability[]
        verifiedAt: string | null
        canChat: boolean
      }
    }
    if (!body?.authenticated) return { kind: 'unauthenticated' }
    if (!body.provider)
      return {
        kind: 'no_provider',
        org: body.workspace?.organizationId,
        workspaceId: body.workspace?.workspaceId,
        sessionView: body.workspace?.sessionView,
        capabilities: body.workspace?.canChat ? body.workspace.capabilities : [],
      }
    const w = body.workspace
    if (!w?.canChat || !w.organizationId || !w.model || !Array.isArray(w.capabilities)) return { kind: 'unavailable' }
    return {
      kind: 'ready',
      provider: body.provider,
      model: w.model,
      org: w.organizationId,
      workspaceId: w.workspaceId,
      sessionView: w.sessionView,
      capabilities: w.capabilities.filter((c) => capabilityKeys.includes(c)),
      verifiedAt: w.verifiedAt,
    }
  } catch {
    return { kind: 'unavailable' }
  }
}

/** Autentica o dono (segredo → cookie de sessão). Retorna true em sucesso. */
export async function login(secret: string): Promise<boolean> {
  const base = baseUrl()
  if (!base) return false
  try {
    const res = await fetch(native && !enterpriseHost() ? '/api/copilot/login' : `${base}/api/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]:'1' },
      body: JSON.stringify({ secret }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Encerra a sessão (revoga no servidor e limpa o cookie). */
export async function logout(): Promise<void> {
  const base = baseUrl()
  if (!base) return
  try {
    await fetch(native && !enterpriseHost() ? '/api/copilot/logout' : `${base}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
    })
  } catch {
    // logout é best-effort
  }
}
