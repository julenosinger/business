import { useState } from 'react'
import { Button, Field, Modal, inputCls } from '@/components/ui'
import { providers, scopes, specialties, type Specialty } from '@/lib/ai-contract'
import { type AgentConfig } from '@/lib/agent-workspace'
import type { AiStatus } from '@/lib/ai-runtime'
import { t } from '@/lib/i18n'
import { capabilityLabel, specialtyName } from './catalog'

export function CreateAgentModal({
  initial,
  editing,
  status,
  onSave,
  onClose,
}: {
  initial: AgentConfig
  editing: boolean
  status: AiStatus
  onSave: (a: AgentConfig) => void
  onClose: () => void
}) {
  const [v, set] = useState(initial)
  const title = editing ? t('Editar agente', 'Edit agent') : t('Criar agente', 'Create agent')
  return (
    <Modal open title={title} onClose={onClose} size="form">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ ...v, name: v.name.trim() })
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Nome', 'Name')}>
            <input
              autoFocus
              required
              maxLength={150}
              className={inputCls}
              value={v.name}
              onChange={(e) => set({ ...v, name: e.target.value })}
            />
          </Field>
          <Field label={t('Especialidade', 'Specialty')}>
            <select
              className={inputCls}
              value={v.specialty}
              onChange={(e) => {
                const specialty = e.target.value as Specialty
                set({ ...v, specialty, capabilities: [...scopes[specialty]] })
              }}
            >
              {specialties.map((s) => (
                <option key={s} value={s}>
                  {specialtyName(s)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t('Descrição', 'Description')}>
          <input
            className={inputCls}
            value={v.description}
            maxLength={2000}
            onChange={(e) => set({ ...v, description: e.target.value })}
          />
        </Field>
        <Field
          label={t('Instruções para análise', 'Analysis instructions')}
          hint={t(
            'Use preferências de análise. Evite dados pessoais ou segredos.',
            'Use analysis preferences. Omit personal data and secrets.',
          )}
        >
          <textarea
            className={inputCls + ' py-2'}
            maxLength={1000}
            value={v.instructions}
            onChange={(e) => set({ ...v, instructions: e.target.value })}
          />
        </Field>
        <fieldset>
          <legend className="label mb-2">{t('Permissões de leitura', 'Read permissions')}</legend>
          <div className="flex flex-wrap gap-2">
            {scopes[v.specialty].map((c) => (
              <label className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm" key={c}>
                <input
                  type="checkbox"
                  checked={v.capabilities.includes(c)}
                  onChange={(e) =>
                    set({
                      ...v,
                      capabilities: e.target.checked ? [...v.capabilities, c] : v.capabilities.filter((k) => k !== c),
                    })
                  }
                />
                {capabilityLabel(c)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Provedor preferido', 'Preferred provider')}>
            <select
              className={inputCls}
              value={v.provider}
              onChange={(e) => set({ ...v, provider: e.target.value as AgentConfig['provider'], model: '' })}
            >
              <option value="default">{t('Padrão do servidor', 'Server default')}</option>
              {Object.entries(providers)
                .filter(([, state]) => state === 'supported')
                .map(([id]) => (
                  <option key={id} value={id}>
                    {id === 'june' ? 'June' : id === 'openai' ? 'OpenAI' : 'Anthropic'}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t('Modelo', 'Model')}>
            <select className={inputCls} value={v.model} onChange={(e) => set({ ...v, model: e.target.value })}>
              <option value="">{t('Padrão do servidor', 'Server default')}</option>
              {[
                ...new Set(
                  [
                    v.model,
                    ...((v.provider==='default'||v.provider==='june') ? status.june?.models?.filter(m=>m.eligible).map(m=>m.id)??[] : []),
                    status.kind === 'ready' && (v.provider === 'default' || v.provider === status.provider)
                      ? status.model
                      : '',
                  ].filter(Boolean),
                ),
              ].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={v.status === 'active'}
            onChange={(e) => set({ ...v, status: e.target.checked ? 'active' : 'paused' })}
          />
          {t('Habilitar configuração', 'Enable configuration')}
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" type="button" onClick={onClose}>
            {t('Cancelar', 'Cancel')}
          </Button>
          <Button disabled={!v.name.trim()} type="submit">
            {t('Salvar agente', 'Save agent')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
