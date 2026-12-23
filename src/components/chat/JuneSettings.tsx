import { useEffect, useState } from 'react'
import { juneLabels, resolveJune } from '@/lib/june-client'
import type { JuneStatus } from '@/lib/june-contract'
import { t } from '@/lib/i18n'
import { Button, Field, inputCls } from '@/components/ui'
import { TCard } from '@/components/ds/Panel'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { currentScope } from '@/lib/ai-profile'

const dollars = (v: number) => (v / 1_000_000).toFixed(6)
function limit(value: string) {
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(value)) return -1
  const [d, c = ''] = value.split('.')
  return Number(d) * 1_000_000 + Number(c.padEnd(6, '0'))
}
export function JuneSettings() {
  const { data } = useStore(),
    scope = currentScope(data)
  return <ProviderSettings key={scope} scope={scope} />
}
function ProviderSettings({ scope }: { scope: string }) {
  const [status, setStatus] = useState<JuneStatus | null>(null),
    [ready, setReady] = useState(false)
  const [model, setModel] = useState(''),
    [daily, setDaily] = useState(''),
    [monthly, setMonthly] = useState('')
  const [route, setRoute] = useState('default'),
    [saving, setSaving] = useState(false),
    [issue, setIssue] = useState(false),
    [epoch, refresh] = useState(0)
  useEffect(() => {
    let live = true
    resolveJune(scope)
      .then((v) => {
        if (!live) return
        if (v?.authenticated && v.workspace !== scope) {
          setStatus({ runtime: 'june-edge', state: 'authentication_required', authenticated: false })
          return
        }
        setStatus(v)
        if (v) {
          setModel(v.defaultModel ?? '')
          setRoute(v.routing ?? 'default')
          setDaily(dollars(v.daily ?? 0))
          setMonthly(dollars(v.monthly ?? 0))
        }
      })
      .catch(() => {
        if (live) setIssue(true)
      })
      .finally(() => {
        if (live) setReady(true)
      })
    return () => {
      live = false
    }
  }, [scope, epoch])
  async function save() {
    setSaving(true)
    setIssue(false)
    try {
      const r = await fetch('/api/copilot/settings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1' },
        body: JSON.stringify({ model, routing: route, daily: limit(daily), monthly: limit(monthly), workspace: scope }),
      })
      if (!r.ok) throw Error()
      refresh((n) => n + 1)
    } catch {
      setIssue(true)
    } finally {
      setSaving(false)
    }
  }
  const eligible = status?.models?.filter((m) => m.eligible) ?? []
  return (
    <TCard className="space-y-3 p-4 sm:p-5">
      <h2 className="display text-base font-semibold">{t('Provedores de IA', 'AI providers')}</h2>
      <p className="text-xs text-muted">
        {t('Workspace', 'Workspace')}: <span className="break-all font-mono">{scope}</span>{' '}
        <button type="button" onClick={() => void navigator.clipboard?.writeText(scope)} className="text-accent underline-offset-2 hover:underline">
          {t('Copiar', 'Copy')}
        </button>
      </p>
      <p className="text-sm">June · {juneLabels(ready ? (status?.state ?? 'local_reports_only') : 'connecting', ready ? status?.pilotIssue : undefined)}</p>
      {status?.defaultModel && <p className="break-all text-sm">{t('Modelo padrão','Default model')} · {status.defaultModel}</p>}
      {status?.remainingRequests !== undefined && <p className="text-xs">{t('Solicitações disponíveis no piloto','Available pilot requests')} · {status.remainingRequests}</p>}
      {status?.pilot && <p className="text-xs text-muted">
        {t('Teto cumulativo do piloto','Cumulative pilot ceiling')} · USD {dollars(status.pilot.maxMicroUsd)} · {status.pilot.maxRequests} {t('solicitações','requests')}
      </p>}
      {status?.catalogAt && (
        <p className="text-xs text-muted">
          {t('Catálogo verificado', 'Catalogue checked')} · {new Date(status.catalogAt).toLocaleString()}
        </p>
      )}
      {status?.models && (
        <details className="text-xs">
          <summary>
            {t('Catálogo da conta', 'Account catalogue')} ({status.models.length})
          </summary>
          <ul className="mt-2 max-h-40 overflow-y-auto">
            {status.models.map((m) => (
              <li className="break-all" key={m.id}>
                {m.id} · {m.eligible ? t('Habilitado', 'Enabled') : t('Fora da política', 'Outside policy')}
                {status.interactive && <span> · {t('Tarifa, contexto e suporte nativo a ferramentas não verificados','Pricing, context window and native tool support unverified')}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {status?.daily !== undefined && (
        <dl className="space-y-1 text-xs text-muted">
          <div>
            {t('Limites diário / mensal', 'Daily / monthly limits')} · USD {dollars(status.daily)} /{' '}
            {dollars(status.monthly ?? 0)}
          </div>
          <div>
            {t('Reservado neste mês', 'Reserved this month')} · USD {dollars(status.reservedMonthly ?? 0)}
          </div>
          <div>
            {t('Tokens reportados no mês (entrada / saída)', 'Reported tokens this month (input / output)')} ·{' '}
            {status.inputTokens ?? '—'} / {status.outputTokens ?? '—'}
          </div>
        </dl>
      )}
      {status?.administrator && eligible.length > 0 && (
        <form
          className="grid min-w-0 gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label={t('Modelo padrão', 'Default model')}>
            <select className={inputCls} required value={model} onChange={(e) => setModel(e.target.value)}>
              {eligible.map((m) => (
                <option key={m.id}>{m.id}</option>
              ))}
            </select>
          </Field>
          <Field label={t('Roteamento', 'Routing')}>
            <select className={inputCls} value={route} onChange={(e) => setRoute(e.target.value)}>
              <option value="default">{t('Manter o modelo padrão', 'Use default model')}</option>
              <option value="economical">
                {t('Priorizar menor reserva para tarefas rotineiras', 'Prefer lower reservation for routine tasks')}
              </option>
            </select>
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t('Limite diário (USD)', 'Daily limit (USD)')}>
              <input
                className={inputCls}
                inputMode="decimal"
                value={daily}
                onChange={(e) => setDaily(e.target.value)}
              />
            </Field>
            <Field label={t('Limite mensal (USD)', 'Monthly limit (USD)')}>
              <input
                className={inputCls}
                inputMode="decimal"
                value={monthly}
                onChange={(e) => setMonthly(e.target.value)}
              />
            </Field>
          </div>
          <Button
            small
            type="submit"
            disabled={saving || limit(daily) < 0 || limit(monthly) < limit(daily) || limit(monthly) > 500000}
          >
            {t('Salvar política de IA', 'Save AI policy')}
          </Button>
        </form>
      )}
      {issue && (
        <p role="alert" className="text-xs text-warn">
          {t('Falha na conexão ou na atualização da política.', 'Connection or policy update failed.')}
        </p>
      )}
    </TCard>
  )
}
