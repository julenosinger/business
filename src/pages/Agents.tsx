import { useErpView } from '@/components/ErpSession'
import { conversationOrg, historyScope } from '@/lib/june-contract'
import { currentScope, canAdopt, adoptPrevious } from '@/lib/ai-profile'
import { readRuns } from '@/lib/business-runs'
import { subscribeWorkspace } from '@/lib/ai-storage'
import { specialtyName } from '@/components/agents/catalog'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCheck,
  ClipboardList,
  Cpu,
  Layers,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import { useWorkspaceDialog } from '@/components/agents/useWorkspaceDialog'
import { PageTop } from '@/components/ds/PageTop'
import { Badge, Button, Modal } from '@/components/ui'
import { AgentCard } from '@/components/agents/AgentCard'
import { AgentDetailsModal } from '@/components/agents/AgentDetailsModal'
import { CreateAgentModal } from '@/components/agents/CreateAgentModal'
import { operationsCatalog } from '@/components/agents/catalog'
import {
  canAnalyze,
  deleteAgent,
  draftAgent,
  duplicateAgent,
  migrateAgents,
  saveAgent,
  useAgentWorkspace,
  useRoutingPreference,
  type AgentConfig,
} from '@/lib/agent-workspace'
import { analysisContext, reportForCopilot } from '@/lib/agent-context'
import { chatWorkspace, migrateChats, useChat } from '@/lib/chat'
import { legacyAvailable, unattributedHistory } from '@/lib/ai-storage'
import { fetchChatStatus, type AiStatus } from '@/lib/ai-runtime'
import { useNav } from '@/lib/nav'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { t } from '@/lib/i18n'

const tabs = ['overview', 'agents', 'catalog', 'activity', 'settings'] as const
type Tab = (typeof tabs)[number]
const recentVerification = (s: AiStatus) =>
  s.kind === 'ready' && !!s.verifiedAt && Date.now() - Date.parse(s.verifiedAt) < 300_000

export function Agents() {
  const view = useErpView()
  const { data } = useStore()
  if (data.ledger.orgId === 'local' && !data.settings.aiWorkspaceId)
    return (
      <p role="alert">
        {t('Abra uma conexão segura para identificar a empresa.', 'Open a secure connection to identify the company.')}
      </p>
    )
  return <Center key={JSON.stringify([currentScope(data),view])} />
}
function Center() {
  const { data, snapshot } = useStore()
  const scope = currentScope(data)
  const { agents, error } = useAgentWorkspace(scope)
  const [status, setStatus] = useState<AiStatus>({ kind: 'not_configured' })
  const account = useErpView()
  const history = historyScope(scope, status.june, account !== null)
  const org = conversationOrg(data.ledger.orgId, scope, status.june)
  const chat = useChat(history, org)
  const { go } = useNav()
  const [tab, setTab] = useState<Tab>('overview')
  const [view, setView] = useState<AgentConfig | null>(null)
  const [editor, setEditor] = useState<{ value: AgentConfig; original?: AgentConfig } | null>(null)
  const [remove, setRemove] = useState<AgentConfig | null>(null)
  const [problem, setProblem] = useState('')
  const [auto, setAuto] = useRoutingPreference(scope)
  useEffect(() => {
    let mounted = true
    const check = () => {
      void fetchChatStatus(scope).then((s) => {
        if (mounted) setStatus(s)
      })
    }
    check()
    const timer = window.setInterval(check, 60_000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [org, scope])
  const catalog = operationsCatalog()
  const labels = [
    t('Visão geral', 'Overview'),
    t('Meus agentes', 'My agents'),
    t('Catálogo', 'Agent catalog'),
    t('Atividade', 'Activity'),
    t('Configurações', 'Settings'),
  ]
  const messages = chat.conversations
    .flatMap((c) => c.messages.filter((m) => m.role === 'assistant').map((m) => ({ c, m })))
    .sort((a, b) => b.m.at.localeCompare(a.m.at))
  const receiptJson = useSyncExternalStore(subscribeWorkspace, () => {
    try {
      return JSON.stringify(readRuns(scope))
    } catch {
      return 'null'
    }
  })
  const toolRuns = JSON.parse(receiptJson) as ReturnType<typeof readRuns> | null
  const done = messages.filter(({ m }) => m.status === 'done' && m.receipt?.org === org)
  const review = messages.filter(({ m }) => m.status === 'error')
  const verified = recentVerification(status)
  const runtime =
    status.kind === 'ready' && status.org === org
      ? status.provider + ' · ' + status.model
      : status.kind === 'ready'
        ? t('Sessão de outra empresa', 'Session belongs to another company')
        : status.kind === 'no_provider'
          ? t('Provedor não configurado', 'Provider not configured')
          : status.kind === 'unauthenticated'
            ? t('Sessão necessária', 'Sign-in required')
            : t('Backend indisponível', 'Backend unavailable')
  const kpis = [
    [Layers, agents.length, t('Configurados', 'Configured agents')],
    [
      Cpu,
      agents.filter((a) => verified && canAnalyze(status, org, a, scope)).length,
      t('Operacionais', 'Operational agents'),
    ],
    [
      CheckCheck,
      done.length + (toolRuns?.filter((r) => r.outcome === 'completed').length ?? 0),
      t('Tarefas concluídas', 'Completed tasks'),
    ],
    [
      ClipboardList,
      review.length + (toolRuns?.filter((r) => r.outcome === 'review').length ?? 0),
      t('Revisões pendentes', 'Pending reviews'),
    ],
  ] as const
  function act(fn: () => void) {
    try {
      fn()
      setProblem('')
    } catch {
      setProblem(
        t(
          'A alteração não foi salva. Verifique o armazenamento e reabra o registro.',
          'Change could not be saved. Check storage and reopen the record.',
        ),
      )
    }
  }
  const selected = view && (agents.find((a) => a.id === view.id) ?? (view.id.startsWith('template:') ? view : null))
  useWorkspaceDialog(!!selected || !!editor || !!remove)
  const configured = !!selected && agents.some((a) => a.id === selected.id)
  const openChat = (a: AgentConfig, run = false, tools = false) => {
    const store = chatWorkspace(history, org)
    const existing = store.snapshot().conversations.find((c) => c.agent === a.id)
    if (existing) store.actions.select(existing.id)
    else store.actions.newConversation()
    if (run && verified && canAnalyze(status, org, a, scope) && !store.responding())
    {
      const ctx=analysisContext(data,{mode:a.specialty,agent:a.id,instructions:status.june?.synthetic?'':a.instructions,provider:a.provider,model:a.model},status.june?.synthetic?[]:a.capabilities,undefined,org)
      store.actions.send(t('Resuma os indicadores disponíveis e identifique os itens que exigem revisão.','Summarize the available indicators and identify items requiring review.'),ctx,undefined,org===data.ledger.orgId && status.june && !status.june.synthetic ? reportForCopilot(data,ctx):undefined)
    }
    go('chatbot')
    window.history.replaceState(null, '', '/chatbot?agent=' + encodeURIComponent(a.id) + (tools ? '&mode=tools' : ''))
  }
  const section = (title: string, action?: () => void) => (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="display text-lg font-semibold">{title}</h2>
      {action && (
        <button className="flex items-center gap-1 text-sm text-accent" onClick={action}>
          {t('Ver todos', 'View all')} <ArrowRight size={15} />
        </button>
      )}
    </div>
  )
  const catalogCards = (limit: number) => (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {catalog.slice(0, limit).map((v) => (
        <AgentCard
          key={v.key}
          name={v.name}
          description={v.description}
          specialty={v.specialty}
          badge={t('Modelo', 'Template')}
          badgeTone="neutral"
          onView={() =>
            setView({ ...draftAgent(v.specialty, v.name, v.description), id: 'template:' + v.key, status: 'active' })
          }
        />
      ))}
    </div>
  )
  return (
    <div className="space-y-5">
      <PageTop
        title={t('Central de agentes de IA', 'AI Operations Center')}
        subtitle={t(
          'Configure especialistas e acompanhe as análises da sua empresa.',
          'Configure specialists and track analysis across your business.',
        )}
        actions={
          <Button small onClick={() => setEditor({ value: draftAgent('finance') })}>
            <Plus size={16} />
            {t('Criar agente', 'Create agent')}
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1 border-b border-line pb-2" aria-label={t('Seções', 'Sections')}>
        {tabs.map((v, i) => (
          <button
            key={v}
            aria-pressed={tab === v}
            onClick={() => setTab(v)}
            className={
              'rounded-lg px-3 py-2 text-sm font-semibold ' +
              (tab === v ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-fill/10')
            }
          >
            {labels[i]}
          </button>
        ))}
      </div>
      {(error || chat.storageError || problem) && (
        <p role="alert" className="rounded-lg bg-warn/10 p-3 text-warn">
          {problem ||
            t(
              'Armazenamento local ilegível. Os originais estão preservados.',
              'Local storage is unreadable. Originals are preserved.',
            )}
        </p>
      )}
      {tab === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {kpis.map(([Icon, n, label]) => (
              <div key={label} className="tcard min-w-0 p-3 sm:p-4">
                <Icon size={17} className="text-accent" />
                <strong className="display mt-2 block text-2xl">{n}</strong>
                <span className="text-xs text-muted">{label}</span>
              </div>
            ))}
          </div>
          <div className="tcard flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="flex items-center gap-2 text-sm">
              <Activity size={16} className="text-accent" />
              {runtime}
            </span>
            <button onClick={() => setTab('settings')} className="text-xs font-semibold text-accent">
              {t('Ver conexão', 'Connection details')}
            </button>
          </div>
          <a
            className="tcard flex items-center justify-between gap-3 p-4 text-sm font-semibold text-accent"
            href="/chatbot?mode=tools"
          >
            <span>{t('Relatórios empresariais determinísticos', 'Deterministic business reports')}</span>
            <ArrowRight size={16} />
          </a>
          <section>
            {section(labels[2], () => setTab('catalog'))}
            {catalogCards(6)}
          </section>
        </>
      )}
      {tab === 'catalog' && (
        <section>
          {section(t('12 especialidades', '12 specialties'))}
          {catalogCards(12)}
        </section>
      )}
      {tab === 'agents' && (
        <section>
          {section(labels[1])}
          {agents.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {agents.map((a) => (
                <AgentCard
                  key={a.id}
                  {...a}
                  badge={a.status === 'active' ? t('Habilitado', 'Enabled') : t('Pausado', 'Paused')}
                  badgeTone={a.status === 'active' ? 'ok' : 'neutral'}
                  onView={() => setView(a)}
                />
              ))}
            </div>
          ) : (
            <div className="tcard space-y-3 p-6">
              <Bot size={22} className="text-accent" />
              <p className="text-sm text-muted">
                {t(
                  'Crie seu primeiro agente ou escolha uma especialidade no catálogo.',
                  'Create your first agent or choose a specialty from the catalog.',
                )}
              </p>
              <Button small variant="ghost" onClick={() => setTab('catalog')}>
                {labels[2]}
              </Button>
            </div>
          )}
        </section>
      )}
      {tab === 'activity' && (
        <section>
          {section(labels[3])}
          <div className="tcard divide-y divide-line px-4">
            {toolRuns === null && (
              <p role="alert">{t('Histórico de ferramentas ilegível.', 'Tool history could not be read.')}</p>
            )}
            {toolRuns?.map((r) => (
              <div key={r.id} className="py-3 text-sm">
                {specialtyName(r.tool)} · {t('Relatório determinístico', 'Deterministic report')}
                <small className="block break-all text-muted">
                  {r.at} · {r.id} ·{' '}
                  {r.outcome === 'completed'
                    ? t('Concluído', 'Completed')
                    : r.outcome === 'review'
                      ? t('Revisar', 'Review')
                      : t('Indisponível', 'Unavailable')}
                </small>
              </div>
            ))}
            {messages.length ? (
              messages.map(({ c, m }) => (
                <button
                  key={m.id}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm"
                  onClick={() => {
                    chat.select(c.id)
                    go('chatbot')
                  }}
                >
                  <span className="min-w-0 truncate">
                    {c.title}
                    <small className="block text-subtle">{new Date(m.at).toLocaleString()}</small>
                  </span>
                  <Badge>
                    {m.status === 'done'
                      ? t('Concluída', 'Completed')
                      : m.status === 'error'
                        ? t('Revisar', 'Review')
                        : m.status === 'cancelled'
                          ? t('Cancelada', 'Cancelled')
                          : m.status === 'responding'
                            ? t('Em andamento', 'In progress')
                            : t('Indisponível', 'Unavailable')}
                  </Badge>
                </button>
              ))
            ) : toolRuns?.length ? null : (
              <p className="py-5 text-sm text-muted">
                {t(
                  'O histórico aparecerá após uma solicitação no Copiloto.',
                  'History will appear after a request in Copilot.',
                )}
              </p>
            )}
          </div>
        </section>
      )}
      {tab === 'settings' && (
        <section className="tcard space-y-4 p-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <SlidersHorizontal size={17} />
            {t('Conexão e preferências', 'Connection and preferences')}
          </h2>
          <p className="text-sm">{runtime}</p>
          <p className="text-xs text-muted">
            {t(
              'Operacional exige uma resposta do provedor nos últimos cinco minutos. O modelo é definido no servidor.',
              'Operational requires a provider response in the last five minutes. The server sets the model.',
            )}
          </p>
          <Button small variant="ghost" onClick={() => void fetchChatStatus(scope).then(setStatus)}>
            <RefreshCw size={14} />
            {t('Verificar conexão', 'Check connection')}
          </Button>
          <label className="block text-sm">
            <input type="checkbox" checked={auto} onChange={(e) => act(() => setAuto(e.target.checked))} />{' '}
            {t('Preferir seleção automática quando disponível', 'Prefer automatic routing when available')}
          </label>
          <p className="text-xs text-muted">
            {t(
              'A seleção de agente atual é manual. DeepSeek e Gemini estão planejados.',
              'Agent selection is currently manual. DeepSeek and Gemini are planned.',
            )}
          </p>
          {canAdopt(data) && (
            <Button
              small
              variant="ghost"
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      'Confirmar que o histórico anterior pertence a esta empresa?',
                      'Confirm the previous workspace belongs to this company?',
                    ),
                  )
                )
                  void adoptPrevious(data, snapshot)
                    .then(() => window.location.reload())
                    .catch(() =>
                      setProblem(
                        t(
                          'Importação pendente. Verifique a empresa e os conflitos de registros.',
                          'Import pending. Check company ownership and record conflicts.',
                        ),
                      ),
                    )
              }}
            >
              {t('Vincular histórico anterior da empresa', 'Link previous company workspace')}
            </Button>
          )}
          {unattributedHistory() && (
            <p className="text-sm text-warn">
              {t(
                'Há um histórico anterior sem empresa identificada neste navegador. O original está preservado para revisão pelo proprietário.',
                'Previous history has no identified company in this browser. The original is retained for owner review.',
              )}
            </p>
          )}
          {(['agents', 'chat'] as const).map(
            (k) =>
              legacyAvailable(scope, k) && (
                <Button
                  key={k}
                  variant="ghost"
                  onClick={() =>
                    act(() => {
                      if (
                        window.confirm(
                          t(
                            'Confirma que estes registros anteriores pertencem à empresa atual?',
                            'Confirm the previous records belong to the current company?',
                          ),
                        )
                      ) {
                        if (k === 'agents') migrateAgents(scope)
                        else migrateChats(scope)
                      }
                    })
                  }
                >
                  {k === 'agents'
                    ? t('Importar agentes anteriores', 'Import previous agents')
                    : t('Importar conversas anteriores', 'Import previous conversations')}
                </Button>
              ),
          )}
        </section>
      )}
      {selected && !editor && !remove && (
        <AgentDetailsModal
          agent={selected}
          configured={configured}
          model={status.kind === 'ready' ? status.model : ''}
          history={messages.filter((x) => x.c.agent === selected.id).map((x) => x.m)}
          available={verified && canAnalyze(status, org, selected, scope) && !chat.responding}
          onClose={() => setView(null)}
          onChat={() => openChat(selected)}
          onReport={() => openChat(selected, false, true)}
          onRun={() => act(() => openChat(selected, true))}
          onEdit={() =>
            setEditor(
              configured
                ? { value: selected, original: selected }
                : { value: draftAgent(selected.specialty, selected.name, selected.description) },
            )
          }
          onToggle={() =>
            act(() =>
              saveAgent(scope, { ...selected, status: selected.status === 'active' ? 'paused' : 'active' }, selected),
            )
          }
          onDuplicate={() =>
            act(() => {
              setView(duplicateAgent(scope, selected, selected.name + t(' (cópia)', ' (copy)')))
              setTab('agents')
            })
          }
          onDelete={() => setRemove(selected)}
        />
      )}
      {editor && (
        <CreateAgentModal
          initial={editor.value}
          editing={!!editor.original}
          status={status}
          onClose={() => setEditor(null)}
          onSave={(a) =>
            act(() => {
              saveAgent(scope, a, editor.original)
              setEditor(null)
              setView(null)
              setTab('agents')
            })
          }
        />
      )}
      {remove && (
        <Modal open title={t('Excluir agente?', 'Delete agent?')} onClose={() => setRemove(null)}>
          <p className="mb-4 break-words text-sm">
            {remove.name} · {t('O histórico de conversas será preservado.', 'Conversation history will be retained.')}
          </p>
          <Button
            variant="danger"
            onClick={() =>
              act(() => {
                deleteAgent(scope, remove)
                setRemove(null)
                setView(null)
              })
            }
          >
            {t('Confirmar exclusão', 'Confirm deletion')}
          </Button>
        </Modal>
      )}
    </div>
  )
}
