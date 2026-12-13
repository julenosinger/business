import { serializeLocalAction } from './erp-persistence'
import { useSyncExternalStore } from 'react'
import { record, validId, validAnalysis, matchesReceipt, type ExecutionReceipt } from './ai-contract'
import { records, putRecord, deleteRecord, workspaceKey, subscribeWorkspace, importLegacy } from './ai-storage'
import { t } from './i18n'
import type { ToolReport } from './business-tools'
import type { ChatTransport } from './chat-client'

export type ChatRole = 'user' | 'assistant' | 'system'

export type ChatStatus = 'responding' | 'done' | 'error' | 'unavailable' | 'cancelled'

export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  at: string
  /** Presente em mensagens de assistente: indica processamento, conclusão ou falha. */
  report?: ToolReport
  receipt?: ExecutionReceipt
  status?: ChatStatus
}

export interface Conversation {
  id: string
  agent?: string
  model?: string
  title: string
  createdAt: string
  messages: ChatMessage[]
}

export function validConversation(v: unknown): v is Conversation {
  return (
    record(v) &&
    validId(v.id) &&
    typeof v.title === 'string' &&
    typeof v.createdAt === 'string' &&
    (v.model === undefined || (typeof v.model === 'string' && v.model.length<=128)) &&
    (v.agent === undefined || validId(v.agent)) &&
    Array.isArray(v.messages) &&
    v.messages.every(
      (m) =>
        record(m) &&
        validId(m.id) &&
        ['assistant', 'user', 'system'].includes(String(m.role)) &&
        typeof m.at === 'string' &&
        typeof m.text === 'string' &&
        (m.status === undefined ||
          ['responding', 'done', 'error', 'unavailable', 'cancelled'].includes(m.status as string)) &&
        (m.receipt === undefined ||
          (record(m.receipt) &&
            validId(m.receipt.id) &&
            validId(m.receipt.agent) &&
            typeof m.receipt.org === 'string' &&
            typeof m.receipt.provider === 'string' &&
            typeof m.receipt.model === 'string' &&
            typeof m.receipt.at === 'string' &&
            Array.isArray(m.receipt.capabilities))),
    )
  )
}
export function migrateChats(org: string) {
  importLegacy(org, 'chat', (v) => (validConversation(v) ? v : null), validConversation)
}
interface ChatState {
  conversations: Conversation[]
  activeId: string | null
  storageError: boolean
}
const newId = (): string => crypto.randomUUID().slice(0, 12)

/**
 * Transporte de IA configurável em runtime. `null` = indisponível (o app exibe instrução, sem simular).
 * O token NUNCA é persistido; a configuração vive em memória.
 */
let transport: ChatTransport | null = null

export function configureChatTransport(t: ChatTransport | null): void {
  transport = t
}

export function chatTransportConfigured(): boolean {
  return transport !== null
}

/** Requisição em voo (para prevenir respostas obsoletas, envio duplicado e timeout). */
interface InFlight {
  conversationId: string
  messageId: string
  abort: AbortController
  /** True quando o usuário cancelou explicitamente (distingue de timeout/falha de rede). */
  cancelled: boolean
}

/** Tempo máximo de espera pela resposta do provedor (configurável para testes). */
let responseTimeoutMs = 45_000
export function setResponseTimeout(ms: number): void {
  responseTimeoutMs = ms
}

function createStore(org?: string, executionOrg = org) {
  const listeners = new Set<() => void>()
  const activeKey = org ? workspaceKey(org) + 'active' : ''
  let inFlight: InFlight | null = null
  let state: ChatState = { conversations: [], activeId: null, storageError: false }
  function loadRows() {
    if (org) return records(org, 'chat', validConversation).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const parsed: unknown = JSON.parse(localStorage.getItem('gbos:chat') ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(validConversation) : []
  }
  function refresh() {
    try {
      const conversations = loadRows()
      const activeId = state.activeId && conversations.some((c) => c.id === state.activeId) ? state.activeId : null
      state = { conversations, activeId, storageError: false }
    } catch {
      state = { ...state, storageError: true }
    }
  }
  try {
    if (org) state.activeId = sessionStorage.getItem(activeKey)
  } catch {
    /* optional navigation memory */
  }
  refresh()

  function commit(next: Conversation[], activeId: string | null) {
    try {
      if (!org) localStorage.setItem('gbos:chat', JSON.stringify(next))
      else {
        const current = loadRows()
        for (const c of next) {
          const previous = state.conversations.find((v) => v.id === c.id)
          if (previous === c) continue
          const live = current.find((v) => v.id === c.id)
          if (previous && !live) continue // a second tab removed the conversation
          if (!live || !previous) {
            putRecord(org, 'chat', c)
            continue
          }
          const updates = c.messages.filter((m) => previous.messages.find((old) => old.id === m.id) !== m)
          const messages = live.messages.map((m) => updates.find((u) => u.id === m.id) ?? m)
          for (const m of updates) if (!messages.some((old) => old.id === m.id)) messages.push(m)
          putRecord(org, 'chat', { ...live, model:c.model, messages })
        }
        for (const c of state.conversations) if (!next.some((v) => v.id === c.id)) deleteRecord(org, 'chat', c.id)
        if (activeId) sessionStorage.setItem(activeKey, activeId)
        else sessionStorage.removeItem(activeKey)
      }
      state = { conversations: org ? loadRows() : next, activeId, storageError: false }
    } catch {
      state = { ...state, storageError: true }
    }
    listeners.forEach((fn) => fn())
    return !state.storageError
  }
  // The lock covers the synchronous read/decision/write only. Provider requests run
  // outside it. Navigation remains per tab in sessionStorage.
  function serialize(change: () => void): void {
    if (!org || (typeof indexedDB === 'undefined' && !navigator.locks)) { change(); return }
    const mutation = () => {
      refresh()
      if (!state.storageError) change()
    }
    const task = navigator.locks ? navigator.locks.request('gbos:ai:chat:' + org, mutation) : serializeLocalAction(mutation)
    void task.catch(() => {
      state = { ...state, storageError:true }
      listeners.forEach(fn=>fn())
    })
  }
  function updateMessage(conversationId: string, messageId: string, patch: Partial<ChatMessage>): void {
    serialize(() => {
    const next = state.conversations.map((c) =>
      c.id === conversationId ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)) } : c,
    )
    commit(next, state.activeId)
    })
  }

  function unavailableText(): string {
    return t(
      'O assistente de IA não está configurado. Para habilitar respostas reais, configure o backend de IA (provedor e chave) no servidor e o endpoint no aplicativo.',
      'The AI assistant is not configured. To enable real responses, configure the AI backend (provider and key) on the server and the endpoint in the app.',
    )
  }

  function transportError(code:string):string {
    switch(code){
      case 'budget_exhausted':return t('Orçamento esgotado.', 'Budget exhausted.')
      case 'rate_limited':return t('Limite de solicitações atingido. Aguarde para tentar novamente.','Rate limited. Wait before trying again.')
      case 'insufficient_credits':return t('Créditos insuficientes no provedor.','Insufficient provider credits.')
      case 'model_unavailable':case 'provider_mismatch':return t('O modelo selecionado está indisponível.','The selected model is unavailable.')
      case 'response_interrupted':return t('Resposta interrompida. Verifique o histórico antes de reenviar.','Response interrupted. Check history before resending.')
      case 'sensitive_output':return t('Resposta retida por conter dados sensíveis.','Response withheld due to sensitive content.')
      case 'provider_unavailable':return t('Provedor indisponível.','Provider unavailable.')
      case 'unauthorized':return t('Sessão expirada. Tente novamente para renovar.','Session expired. Try again to renew.')
      case 'preview_unavailable':return t('Piloto indisponível.','Pilot unavailable.')
      case 'forbidden':case 'agent_not_authorized':return t('Acesso não autorizado neste contexto.','Access denied for this context.')
      case 'context_too_large':return t('Reduza a mensagem ou o trecho selecionado.','Shorten the message or selected excerpt.')
      default:return errorText()
    }
  }
  function errorText(): string {
    return t(
      'Não foi possível obter uma resposta agora. Tente novamente em instantes.',
      'Could not get a response right now. Try again shortly.',
    )
  }

  function cancelledText(): string {
    return t('Resposta cancelada.', 'Response cancelled.')
  }

  /** Anexa a mensagem do usuário e dispara a resposta da IA (assíncrona, com proteção contra envio duplicado). */
  function send(text: string, context?: unknown, retryId?: string, report?: ToolReport, reviewPoint?: import('./enterprise/june-proposal').ReviewPoint): void {
    if (org && (!validAnalysis(context) || context.org !== executionOrg)) return
    const agent = record(context) && validId(context.agent) ? context.agent : 'general'
    const trimmed = text.trim()
    if (!trimmed || trimmed.length > 4000) return
    // Proteção contra envio duplicado: ignora enquanto há uma resposta em andamento.
    if (inFlight) return

    const userMsg: ChatMessage = { id: newId(), role: 'user', text: trimmed, at: new Date().toISOString() }
    const assistantId = retryId ?? newId()
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      at: new Date().toISOString(),
      status: 'responding',
      ...(report ? {report} : {}),
    }

    let conversationId: string
    let next: Conversation[]
    if (state.activeId) {
      conversationId = state.activeId
      const active = state.conversations.find((c) => c.id === conversationId)
      if (!active || (org && (active.agent ?? 'general') !== agent)) return
      if (retryId) {
        const index = active.messages.findIndex((m) => m.id === retryId && m.role === 'assistant' && m.status !== 'done')
        if (index < 1 || active.messages[index - 1]?.text !== trimmed) return
      }
      const messages = retryId
        ? active.messages.map((m) => (m.id === retryId ? assistantMsg : m))
        : [...active.messages, userMsg, assistantMsg]
      next = state.conversations.map((c) => (c.id === conversationId ? { ...c, messages } : c))
    } else {
      conversationId = newId()
      const conv: Conversation = {
        id: conversationId,
        title: trimmed.slice(0, 48),
        createdAt: new Date().toISOString(),
        agent,
        messages: [userMsg, assistantMsg],
      }
      next = [conv, ...state.conversations]
    }
    if (validAnalysis(context)) next = next.map(c=>c.id===conversationId?{...c,model:context.model}:c)
    if (!commit(next, conversationId)) return

    if (!transport) {
      updateMessage(conversationId, assistantId, { text: unavailableText(), status: 'unavailable' })
      return
    }

    const abort = new AbortController()
    inFlight = { conversationId, messageId: assistantId, abort, cancelled: false }
    const timer = setTimeout(() => abort.abort(), responseTimeoutMs)

    const settle = (patch: Partial<ChatMessage>): void => {
      clearTimeout(timer)
      if (inFlight?.messageId !== assistantId) return // resposta obsoleta descartada
      inFlight = null
      updateMessage(conversationId, assistantId, patch)
    }

    transport(trimmed, context, abort.signal, {id:assistantId,conversation:conversationId,report,reviewPoint,onDelta(text){
      if (inFlight?.messageId===assistantId && !abort.signal.aborted) updateMessage(conversationId,assistantId,{text})
    }})
      .then((res) => {
        if (res.ok && 'text' in res) {
          if (
            typeof res.text !== 'string' ||
            !res.text.trim() ||
            (org && (!validAnalysis(context) || !matchesReceipt(res.receipt, context)))
          ) {
            settle({ text: errorText(), status: 'error' })
          } else settle({ text: res.text, status: 'done', receipt: res.receipt })
        } else if ('unavailable' in res) settle({ text: res.instructions, status: 'unavailable' })
        else
          settle({
            text:
              !res.ok && res.error === 'sensitive_input'
                ? t(
                    'Remova credenciais ou dados privados e envie uma nova mensagem.',
                    'Remove credentials or private data and send a new message.',
                  )
                : !res.ok && ['idempotency_conflict','request_already_submitted'].includes(res.error) ? t('Solicitação já enviada. Confira o histórico antes de iniciar outra.', 'Request already submitted. Check history before starting another.') : !res.ok ? transportError(res.error) : errorText(),
            status: 'error',
          })
      })
      .catch((err: unknown) => {
        clearTimeout(timer)
        if ((err as { name?: string })?.name === 'AbortError') {
          if (inFlight?.messageId !== assistantId) return
          const cancelled = inFlight.cancelled
          inFlight = null
          updateMessage(
            conversationId,
            assistantId,
            cancelled ? { text: cancelledText(), status: 'cancelled' } : { text: errorText(), status: 'error' },
          )
          return
        }
        settle({ text: errorText(), status: 'error' })
      })
  }

  /** Cancela a resposta em andamento (marca a mensagem como `cancelled`). */
  function cancelResponse(): void {
    if (!inFlight) return
    inFlight.cancelled = true
    inFlight.abort.abort()
  }

  /** Mutações do chat (fonte única da verdade + persistência local). */
  const actions = {
    select: (id: string): void => {
      if (state.conversations.some((c) => c.id === id)) commit(state.conversations, id)
    },
    newConversation: (): void => {
      commit(state.conversations, null)
    },
    removeConversation: (id: string): void => serialize(() => {
      if (inFlight && inFlight.conversationId === id) {
        inFlight.cancelled = true
        inFlight.abort.abort()
        inFlight = null
      }
      const next = state.conversations.filter((c) => c.id !== id)
      commit(next, state.activeId === id ? null : state.activeId)
    }),
    send: (...args: Parameters<typeof send>) => {
      const target = state.activeId
      serialize(() => { if (state.activeId === target) send(...args) })
    },
    cancelResponse,
  }

  return {
    actions,
    snapshot: () => state,
    responding: () => !!inFlight,
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      const remove = org
        ? subscribeWorkspace(() => {
            refresh()
            cb()
          })
        : undefined
      if (org) {
        refresh()
        cb()
      }
      return () => {
        listeners.delete(cb)
        remove?.()
      }
    },
  }
}
const legacy = createStore()
export const chatStore = legacy.actions
export const getChatState = legacy.snapshot
const workspaces = new Map<string, ReturnType<typeof createStore>>()
export function chatWorkspace(org: string, executionOrg = org) {
  const key = JSON.stringify([org, executionOrg])
  let store = workspaces.get(key)
  if (!store) {
    store = createStore(org, executionOrg)
    workspaces.set(key, store)
  }
  return store
}

export interface ChatApi {
  storageError: boolean
  conversations: Conversation[]
  activeId: string | null
  active: Conversation | null
  configured: boolean
  /** True enquanto há uma resposta em andamento. */
  responding: boolean
  select: (id: string) => void
  newConversation: () => void
  removeConversation: (id: string) => void
  send: (text: string, context?: unknown, retryId?: string, report?: ToolReport, reviewPoint?: import('./enterprise/june-proposal').ReviewPoint) => void
  cancelResponse: () => void
}

export function useChat(org?: string, executionOrg = org): ChatApi {
  const store = org ? chatWorkspace(org, executionOrg) : legacy
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot)
  return {
    storageError: snapshot.storageError,
    conversations: snapshot.conversations,
    activeId: snapshot.activeId,
    active: snapshot.conversations.find((c) => c.id === snapshot.activeId) ?? null,
    configured: chatTransportConfigured(),
    responding: store.responding(),
    select: store.actions.select,
    newConversation: store.actions.newConversation,
    removeConversation: store.actions.removeConversation,
    send: store.actions.send,
    cancelResponse: store.actions.cancelResponse,
  }
}
