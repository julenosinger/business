import { readState } from '@/lib/erp-persistence'
import { parseProposal } from '@/lib/enterprise/june-proposal'
import { ProviderAction } from '@/components/chat/ProviderAction'
import { Fragment } from 'react'
import { EnterpriseDesk } from '@/components/chat/EnterpriseDesk'
import { BusinessToolsPanel } from '@/components/chat/BusinessToolsPanel'
import { currentScope } from '@/lib/ai-profile'
import { useEffect, useRef, useState } from 'react'
import { useWorkspaceDialog } from '@/components/agents/useWorkspaceDialog'
import { Brand } from '@/components/Brand'
import { BRAND_NAME } from '@/lib/brand'
import { Bot, Copy, History, Info, LogIn, LogOut, PanelLeftOpen, Square } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import { ConversationSidebar } from '@/components/chat/ConversationSidebar'
import { ChatMessage } from '@/components/chat/ChatMessage'
import { ChatComposer } from '@/components/chat/ChatComposer'
import { ChatEmptyState } from '@/components/chat/ChatEmptyState'
import { chatWorkspace, useChat } from '@/lib/chat'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { allowedScopes } from '@/lib/ai-contract'
import { canAnalyze, useAgentWorkspace, useRoutingPreference } from '@/lib/agent-workspace'
import { operationsCatalog, capabilityLabel } from '@/components/agents/catalog'
import { juneLabels } from '@/lib/june-client'
import { analysisContext, reportForCopilot } from '@/lib/agent-context'
import { fetchChatStatus, login, logout, type AiStatus } from '@/lib/ai-runtime'
import { useViewport } from '@/lib/sidebar'
import { t } from '@/lib/i18n'

/**
 * Workspace de chat em tela cheia. O Layout entrega uma área sem margens (page === 'chatbot'),
 * então tudo aqui usa flex com min-h-0/min-w-0: só a lista de mensagens rola; o composer fica sempre visível.
 */
export function Chatbot() {
  const { data } = useStore()
  if (data.ledger.orgId === 'local' && !data.settings.aiWorkspaceId)
    return (
      <p role="alert">
        {t('Abra uma conexão segura para identificar a empresa.', 'Open a secure connection to identify the company.')}
      </p>
    )
  return <Copilot key={currentScope(data)} />
}
function Copilot() {
  const { data } = useStore()
  const org = data.ledger.orgId
  const scope = currentScope(data)
  const chat = useChat(scope, org)
  const { agents, error } = useAgentWorkspace(scope)
  const [auto, setAuto] = useRoutingPreference(scope)
  const [draft, setDraft] = useState(() => new URLSearchParams(window.location.search).get('agent') || 'general')
  const catalog = operationsCatalog()
  const selection = chat.active ? (chat.active.agent ?? 'general') : draft
  const tpl = catalog.find((v) => 'template:' + v.key === selection)
  const agent =
    agents.find((v) => v.id === selection) ??
    (tpl
      ? {
          ...tpl,
          id: selection,
          status: 'active' as const,
          instructions: '',
          provider: 'default' as const,
          model: '',
          capabilities: [...allowedScopes(tpl.specialty)],
        }
      : undefined)
  const missing = selection !== 'general' && !agent
  const writeSelection = (id: string) => {
    setDraft(id)
    window.history.replaceState(null, '', id === 'general' ? '/chatbot' : '/chatbot?agent=' + encodeURIComponent(id))
  }
  const vp = useViewport()
  // Desktop: histórico fixo ao lado (recolhível). Tablet e celular: gaveta sobreposta.
  const inline = vp === 'desktop'
  const [reports, setReports] = useState(() => new URLSearchParams(location.search).get('mode') === 'tools')
  const [offerAction,setOfferAction]=useState(false)
  const [composer, setComposer] = useState('')
  const [focusTick, setFocusTick] = useState(0)
  const [drawerOpen, setDrawerOpen] = useState(false)
  useWorkspaceDialog(drawerOpen)
  const [collapsed, setCollapsed] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [secret, setSecret] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [status, setStatus] = useState<AiStatus>({ kind: 'not_configured' })
  const scrollRef = useRef<HTMLDivElement>(null)

  const [choice,setChoice]=useState<{id:string|null;model:string}|null>(null)
  const active = chat.active
  const selectedModel=agent?.model || (choice?.id===chat.activeId?choice?.model:active?.model) || ''
  const count = active?.messages.length ?? 0
  const responding = chat.responding
  const permitted = !missing && !error && !chat.storageError && canAnalyze(status, org, agent, scope)
  const caps = agent?.capabilities ?? (status.kind === 'ready' ? status.capabilities : allowedScopes('general'))
  const [checkedAt, setCheckedAt] = useState(Date.now)
  const [contextError, setContextError] = useState(false)
  const [loginError, setLoginError] = useState(false)

  const refreshStatus = () => {
    void fetchChatStatus().then(setStatus)
  }

  // Estado real de conexão (transporte + backend + sessão + provedor).
  useEffect(() => {
    let mounted = true
    void fetchChatStatus().then((s) => {
      if (mounted) setStatus(s)
    })
    const timer = window.setInterval(() => {
      void fetchChatStatus().then((s) => {
        if (mounted) {
          setStatus(s)
          setCheckedAt(Date.now())
        }
      })
    }, 60_000)
    return () => {
      clearInterval(timer)
      mounted = false
    }
  }, [chat.configured])

  // Mantém a última mensagem à vista ao enviar ou trocar de conversa.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [count, chat.activeId])

  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  const send = async (text: string, retryId?: string) => {
    if (!permitted || responding) return
    try {
      const context=analysisContext(
          data,
          {
            agent: selection,
            mode: agent?.specialty ?? 'general',
            instructions: agent?.instructions ?? '',
            provider: agent?.provider ?? 'default',
            model: status.june ? selectedModel : (agent?.model ?? ''),
          },
          caps,
        )
      const state = offerAction && status.june?.interactive && selection==='general' ? await readState() : undefined
      if(state && (chatWorkspace(scope,org).snapshot().activeId!==chat.activeId || currentScope(state.data)!==scope || JSON.stringify(data)!==JSON.stringify(state.data))) throw Error('stale')
      chat.send(text, context, retryId, status.june ? reportForCopilot(data,context):undefined,
        state ? {revision:state.revision,generation:state.generation} : undefined)
      setOfferAction(false)
      setContextError(false)
    } catch {
      setContextError(true)
      return
    }
    setComposer('')
  }

  const doLogin = async () => {
    if (!secret.trim() || loginBusy) return
    setLoginBusy(true)
    const ok = await login(secret.trim())
    setLoginBusy(false)
    setLoginError(!ok)
    if (ok) {
      setSecret('')
      setLoginOpen(false)
      refreshStatus()
    }
  }

  const doLogout = async () => {
    await logout()
    refreshStatus()
  }

  const authenticated = status.kind === 'ready' || status.kind === 'no_provider'
  const otherOrg = status.kind === 'ready' && status.org !== org
  const statusLabel = status.june&&!otherOrg ? juneLabels(status.june.state) : otherOrg
    ? t('Outra empresa', 'Different company')
    : status.kind === 'ready'
      ? t('Conectado', 'Connected')
      : status.kind === 'unavailable'
        ? t('Indisponível', 'Unavailable')
        : status.kind === 'no_provider'
          ? t('Sem provedor', 'No provider')
          : status.kind === 'unauthenticated'
            ? t('Não autenticado', 'Not authenticated')
            : t('Não configurado', 'Not configured')
  const statusSub = status.june&&!otherOrg ? ('June · '+juneLabels(status.june.state)) : otherOrg
    ? t('A sessão pertence a outra empresa', 'Session belongs to another company')
    : status.kind === 'ready'
      ? [status.provider, status.model].join(' · ')
      : status.kind === 'unavailable'
        ? t('Backend indisponível', 'Backend unavailable')
        : status.kind === 'no_provider'
          ? t('Provedor de IA não configurado', 'AI provider not configured')
          : status.kind === 'unauthenticated'
            ? t(`Entre no ${BRAND_NAME} para conversar`, `Sign in to ${BRAND_NAME} to chat`)
            : t('Backend não configurado', 'Backend not configured')

  const suggest = (text: string) => {
    if (text) setComposer(text)
    setFocusTick((n) => n + 1)
  }

  const historyLabel = t('Histórico de conversas', 'Conversation history')
  const showHistoryButton = !inline || collapsed

  const panel = (onCollapse: () => void, afterPick?: () => void) => (
    <ConversationSidebar
      conversations={chat.conversations}
      activeId={chat.activeId}
      onSelect={(id) => {
        writeSelection(chat.conversations.find((c) => c.id === id)?.agent ?? 'general')
        chat.select(id)
        afterPick?.()
      }}
      onNew={() => {
        chat.newConversation()
        writeSelection('general')
        setComposer('')
        setFocusTick((n) => n + 1)
        afterPick?.()
      }}
      onRemove={chat.removeConversation}
      onCollapse={onCollapse}
    />
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-bg/40">
      {inline && !collapsed ? (
        <aside className="flex w-72 shrink-0 flex-col border-r border-line bg-panel/60 xl:w-80">
          {panel(() => setCollapsed(true))}
        </aside>
      ) : null}

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5 sm:gap-3 sm:px-5">
          {showHistoryButton ? (
            <button
              type="button"
              onClick={() => (inline ? setCollapsed(false) : setDrawerOpen(true))}
              aria-label={inline ? t('Expandir histórico', 'Expand history') : historyLabel}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line text-muted transition hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              {inline ? <PanelLeftOpen size={17} /> : <History size={17} />}
            </button>
          ) : null}
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-violet/15 text-violet">
            <Bot size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="display truncate text-sm font-semibold sm:text-base">eStockMerge Copilot</h1>
            <p className="truncate text-[11px] text-subtle">{statusSub}</p>
          </div>
          <span className="hidden sm:inline-flex">
            <Badge tone={status.kind === 'ready' && !otherOrg ? 'ok' : 'warn'}>{statusLabel}</Badge>
          </span>
          {authenticated ? (
            <button
              type="button"
              onClick={() => void doLogout()}
              aria-label={t('Sair', 'Sign out')}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line text-muted transition hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <LogOut size={16} />
            </button>
          ) : status.kind === 'unauthenticated' ? (
            <button
              type="button"
              onClick={() => setLoginOpen((v) => !v)}
              aria-expanded={loginOpen}
              aria-label={t('Conectar', 'Connect')}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line text-muted transition hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <LogIn size={16} />
            </button>
          ) : null}
          {responding ? (
            <button
              type="button"
              onClick={chat.cancelResponse}
              aria-label={t('Cancelar resposta', 'Cancel response')}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line text-muted transition hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <Square size={14} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setInfoOpen((v) => !v)}
            aria-expanded={infoOpen}
            aria-label={t('Sobre o assistente', 'About the assistant')}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line text-muted transition hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <Info size={16} />
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2 sm:px-5">
          <select
            aria-label={t('Selecionar agente', 'Select agent')}
            value={selection}
            className="min-h-9 min-w-0 max-w-full rounded-lg border border-line bg-panel px-2 text-sm"
            onChange={(e) => {
              chat.newConversation()
              writeSelection(e.target.value)
              setComposer('')
            }}
          >
            <option value="general">{t('Assistente geral', 'General assistant')}</option>
            {missing && <option value={selection}>{t('Agente arquivado', 'Archived agent')}</option>}
            {agents.length > 0 && (
              <optgroup label={t('Meus agentes', 'My agents')}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t('Catálogo', 'Agent catalog')}>
              {catalog.map((a) => (
                <option key={a.key} value={'template:' + a.key}>
                  {a.name}
                </option>
              ))}
            </optgroup>
          </select>
          {status.june && <select aria-label={t('Modelo de IA','AI model')} className="min-h-9 min-w-0 max-w-full rounded-lg border border-line bg-panel px-2 text-xs"
            value={selectedModel} disabled={responding||!status.june.models?.some(m=>m.eligible)||!!agent?.model} onChange={e=>setChoice({id:chat.activeId,model:e.target.value})}>
            <option value="">{t('Modelo automático','Auto model')}</option>
            {status.june.models?.filter(m=>m.eligible).map(m=><option key={m.id}>{m.id}</option>)}
          </select>}
          <button
            aria-pressed={reports}
            className="shrink-0 rounded-lg border border-line px-2 py-1 text-xs text-accent"
            onClick={() => setReports((v) => !v)}
          >
            {reports ? t('Conversa', 'Conversation') : t('Relatórios', 'Reports')}
          </button>
          <span className="hidden sm:inline-flex">
            <Badge tone="accent">
              {status.kind === 'ready'
                ? `${status.model} · ${status.capabilities.length} ${t('capacidades', 'capabilities')}`
                : status.june?.state
                  ? juneLabels(status.june.state)
                  : t('Assistente de IA', 'AI assistant')}
            </Badge>
          </span>
        </div>
        {(chat.storageError ||
          error ||
          missing ||
          agent?.status === 'paused' ||
          (status.kind === 'ready' && !permitted)) && (
          <p role="status" className="bg-warn/10 px-4 py-2 text-xs text-warn">
            {t(
              'Envio indisponível. Verifique a empresa, a configuração do agente, as permissões e o armazenamento.',
              'Sending unavailable. Check the company, agent configuration, permissions and storage.',
            )}
          </p>
        )}
        {contextError && (
          <p role="alert" className="px-4 py-2 text-xs text-warn">
            {t('Revise os indicadores de origem e tente novamente.', 'Review the source indicators and try again.')}
          </p>
        )}
        {loginOpen && loginError && (
          <p role="alert" className="px-4 text-xs text-warn">
            {t(
              'Falha ao entrar. Confira o acesso e tente novamente.',
              'Sign-in failed. Check your credentials and try again.',
            )}
          </p>
        )}
        {loginOpen ? (
          <form
            className="flex shrink-0 flex-col gap-2 border-b border-line px-3 py-2.5 sm:px-5"
            aria-label={t(`Acesso ao ${BRAND_NAME}`, `${BRAND_NAME} sign-in`)}
            onSubmit={(e) => {
              e.preventDefault()
              void doLogin()
            }}
          >
            <div className="flex w-full items-center gap-2 text-xs text-muted">
              <span className="min-w-0 truncate">
                {t('Workspace', 'Workspace')}: <span className="font-mono">{scope}</span>
              </span>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(scope)}
                aria-label={t('Copiar workspace', 'Copy workspace')}
                className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-line text-muted transition hover:bg-fill/10 hover:text-ink"
              >
                <Copy size={13} />
              </button>
            </div>
            <div className="flex w-full items-center gap-2">
              <Brand className="text-sm max-sm:[&_span]:sr-only" />
              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={t('Segredo de acesso', 'Access secret')}
                aria-label={t('Segredo de acesso', 'Access secret')}
                className="min-h-10 min-w-0 flex-1 rounded-xl border border-line bg-fill/5 px-3 text-sm text-ink outline-none placeholder:text-subtle focus:border-accent focus:ring-2 focus:ring-accent/30"
              />
              <Button type="submit" small disabled={!secret.trim() || loginBusy}>
                {loginBusy ? t('Conectando…', 'Connecting…') : t('Conectar', 'Connect')}
              </Button>
            </div>
          </form>
        ) : null}

        {infoOpen ? (
          <div className="shrink-0 border-b border-warn/25 bg-warn/10 px-4 py-2.5 text-xs text-warn sm:px-5">
            <p>
              {t('Origem: resumo do navegador', 'Source: browser snapshot')} · {data.settings.currency} · Arc Mainnet ·{' '}
              {t('mês atual e posição na consulta', 'current month and as-of position')}
            </p>
            <p className="mt-1">
              {status.june ? t('O histórico completo fica neste navegador. A June recebe a pergunta, indicadores selecionados e até três turnos anteriores da mesma conversa. O Preview mantém a memória recente por 24 horas.', 'Full history stays in this browser. June receives the question, selected indicators and up to three previous turns from this conversation. Preview keeps recent memory for 24 hours.') : t(
                'Cada solicitação usa a pergunta atual e os indicadores selecionados. O histórico permanece neste navegador.',
                'Each request uses the current question and selected indicators. Conversation history stays in this browser.',
              )}
            </p>
            <p className="mt-1">{caps.map(capabilityLabel).join(' · ')}</p>
            <label className="mt-2 block">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{' '}
              {t(
                'Preferir roteamento automático quando disponível (seleção atual manual)',
                'Prefer automatic routing when available (currently manual)',
              )}
            </label>
          </div>
        ) : null}

        {reports ? (
          <BusinessToolsPanel
            key={[
              scope,
              selection,
              agent?.status,
              agent?.capabilities.join(','),
              status.kind,
              'sessionView' in status ? status.sessionView : '',
              'org' in status ? status.org : '',
              'capabilities' in status ? status.capabilities?.join(',') : '',
            ].join('|')}
            data={data}
            scope={scope}
            selection={selection}
            specialty={agent?.specialty}
            caps={caps}
            status={status}
            disabled={missing || !!error || chat.storageError || agent?.status === 'paused'}
          />
        ) : (
          <>
            <div
              ref={scrollRef}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
              role="log"
              aria-live="polite"
              aria-label={t('Mensagens', 'Messages')}
            >
              {active && active.messages.length > 0 ? (
                <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-5 sm:px-5">
                  {active.messages.map((m, i) => {
                    const interrupted =
                      m.status === 'responding' &&
                      !responding &&
                      (!m.at.includes('T') || checkedAt - Date.parse(m.at) > 60_000)
                    const previous = active.messages[i - 1]
                    const proposal = status.june?.interactive && status.june.authenticated && status.june.org===org && status.june.workspace===scope && selection==='general' && m.role==='assistant' && m.status==='done' && m.receipt?.provider==='june' ? parseProposal(m.text) : null
                    const retryable =
                      interrupted || m.status === 'error' || m.status === 'unavailable' || m.status === 'cancelled'
                    return (
                      <Fragment key={m.id}><ChatMessage
                        now={checkedAt}
                        message={
                          interrupted
                            ? { ...m, status: 'error', text: t('Resposta interrompida.', 'Response interrupted.') }
                            : m
                        }
                        onRetry={
                          retryable && permitted && !responding && previous?.role === 'user'
                            ? () => void send(previous.text, m.id)
                            : undefined
                        }
                      />{proposal && m.receipt && <ProviderAction action={proposal} request={m.receipt.id} conversation={active.id} scope={scope} org={org}/>}</Fragment>
                    )
                  })}
                </div>
              ) : (
                <ChatEmptyState
                  onSuggestion={suggest}
                  agent={
                    agent
                      ? {
                          name: agent.name,
                          description: agent.description,
                          prompt: t('Resuma', 'Summarize') + ' ' + agent.capabilities.map(capabilityLabel).join(', '),
                        }
                      : undefined
                  }
                />
              )}
            </div>

            {selection === 'general' && <EnterpriseDesk key={scope+':'+chat.activeId} scope={scope} thread={chat.activeId??'draft'} onExcerpt={chat.activeId && permitted && status.june?.interactive ? text=>{setOfferAction(false);setComposer(text);setFocusTick(n=>n+1)}:undefined}/>}
            {selection==='general' && permitted && status.june?.interactive && <label className="px-3 text-xs"><input type="checkbox" checked={offerAction} onChange={e=>setOfferAction(e.target.checked)}/> {t('Permitir proposta para revisão nesta mensagem','Allow a proposal for review in this message')}</label>}
            <ChatComposer
              value={composer}
              onChange={setComposer}
              onSend={text=>void send(text)}
              focusTick={focusTick}
              disabled={responding}
              sendAvailable={permitted}
            />
          </>
        )}
      </section>

      {/* Gaveta de histórico (tablet e celular). */}
      {!inline && drawerOpen ? (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={historyLabel}>
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
          <aside className="absolute inset-y-0 left-0 flex w-[min(20rem,calc(100vw-3rem))] flex-col border-r border-line bg-panel pb-[env(safe-area-inset-bottom)]">
            {panel(
              () => setDrawerOpen(false),
              () => setDrawerOpen(false),
            )}
          </aside>
        </div>
      ) : null}
    </div>
  )
}
