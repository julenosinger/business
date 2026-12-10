import { MessageSquare, Play, Pencil, Copy, Trash2, Plus } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { t } from '@/lib/i18n'
import { capabilityLabel, specialtyIcon, specialtyName } from './catalog'
import type { AgentConfig } from '@/lib/agent-workspace'
import type { ChatMessage } from '@/lib/chat'

export function AgentDetailsModal({
  agent,
  configured,
  history,
  available,
  model,
  onClose,
  onChat,
  onReport,
  onEdit,
  onDuplicate,
  onDelete,
  onToggle,
  onRun,
}: {
  agent: AgentConfig
  configured: boolean
  history: ChatMessage[]
  available: boolean
  model: string
  onClose: () => void
  onReport?: () => void
  onChat: () => void
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
  onToggle: () => void
  onRun: () => void
}) {
  return (
    <Modal
      open
      size="form"
      title={agent.name}
      subtitle={specialtyName(agent.specialty)}
      icon={specialtyIcon(agent.specialty)}
      onClose={onClose}
    >
      <p className="text-sm text-muted">{agent.description}</p>
      <dl className="my-4 grid gap-3 rounded-xl border border-line p-4 text-sm sm:grid-cols-2">
        {[
          [
            t('Configuração', 'Configuration'),
            configured
              ? agent.status === 'active'
                ? t('Habilitada', 'Enabled')
                : t('Pausada', 'Paused')
              : t('Modelo do catálogo', 'Catalog template'),
          ],
          [t('Execução', 'Runtime'), available ? t('Disponível', 'Available') : t('Indisponível', 'Unavailable')],
          [
            t('Provedor e modelo', 'Provider and model'),
            [agent.provider === 'default' ? t('Padrão do servidor', 'Server default') : agent.provider, agent.model || model]
              .filter(Boolean)
              .join(' · '),
          ],
          [
            t('Fonte dos dados', 'Data source'),
            t('Resumo local da empresa · somente leitura', 'Company browser snapshot · read only'),
          ],
          [t('Permissões', 'Permissions'), agent.capabilities.map(capabilityLabel).join(' · ') || t('Nenhuma', 'None')],
          [
            t('Instruções', 'Instructions'),
            agent.instructions || t('Usar a especialidade do agente', 'Use the agent specialty'),
          ],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-subtle">{label}</dt>
            <dd className="mt-1 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="text-sm font-semibold">{t('Histórico de execução', 'Execution history')}</h3>
      {history.length ? (
        <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs">
          {history.map((m) => (
            <li key={m.id}>
              {new Date(m.at).toLocaleString()} · {m.receipt?.model || t('Requer revisão', 'Needs review')}
            </li>
          ))}
        </ul>
      ) : (
        <p className="my-2 text-xs text-subtle">{t('Nenhuma execução registrada.', 'No recorded executions.')}</p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button small onClick={onChat}>
          <MessageSquare size={15} />
          {t('Abrir conversa', 'Open chat')}
        </Button>
        {onReport && (
          <Button small variant="ghost" onClick={onReport}>
            {t('Relatório determinístico', 'Deterministic report')}
          </Button>
        )}
        <Button small variant="ghost" onClick={onEdit}>
          {configured ? <Pencil size={15} /> : <Plus size={15} />}{' '}
          {configured ? t('Editar agente', 'Edit agent') : t('Usar modelo', 'Use template')}
        </Button>
        <Button small variant="ghost" disabled={!available} onClick={onRun}>
          <Play size={14} />
          {t('Executar análise', 'Run analysis')}
        </Button>
        {configured && (
          <>
            <Button small variant="ghost" onClick={onToggle}>
              {agent.status === 'active' ? t('Pausar', 'Pause') : t('Habilitar', 'Enable')}
            </Button>
            <Button small variant="ghost" onClick={onDuplicate}>
              <Copy size={14} />
              {t('Duplicar', 'Duplicate')}
            </Button>
            <Button small variant="danger" onClick={onDelete}>
              <Trash2 size={14} />
              {t('Excluir', 'Delete')}
            </Button>
          </>
        )}
      </div>
    </Modal>
  )
}
