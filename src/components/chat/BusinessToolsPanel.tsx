import { LocalEvidence } from './LocalEvidence'
import { FxNotice } from '@/components/accounting/FxNotice'
import { treasuryReportKpis } from '@/lib/accounting/treasury-reports'
import { useEffect, useRef, useState } from 'react'
import { BarChart3, ExternalLink, Play } from 'lucide-react'
import { Button } from '@/components/ui'
import { specialtyName } from '@/components/agents/catalog'
import { aiBackendUrl, type AiStatus } from '@/lib/ai-runtime'
import { specialties, type Capability, type Specialty } from '@/lib/ai-contract'
import { businessDate } from '@/lib/business-date'
import { formatDecimal } from '@/lib/accounting/money'
import {
  fields,
  isStale,
  tools,
  validInput,
  validReport,
  type Finding,
  type Source,
  type ToolInput,
  type ToolReport,
} from '@/lib/business-tools'
import { snapshotReport, precedingPeriod } from '@/lib/business-snapshot'
import { recordRun } from '@/lib/business-runs'
import type { AppData } from '@/lib/types'
import { t } from '@/lib/i18n'

const sourceLabel = (s: Source) =>
  s === 'browser_snapshot' ? t('Dados do navegador', 'Browser snapshot') : t('Registros do servidor', 'Server records')
const qualityLabel = (row: Finding) =>
  row.quality === 'incomplete'
    ? t('Incompleto', 'Incomplete')
    : row.quality === 'unavailable'
      ? t('Indisponível', 'Unavailable')
      : null
const show = (row: Finding) =>
  row.value === null
    ? '—'
    : row.currency
      ? formatDecimal(BigInt(row.value), row.currency) + ' ' + row.currency
      : row.value + (fields[row.key].unit === 'percent' ? '%' : '')
const basis = (row: Finding) =>
  fields[row.key].basis === 'forecast'
    ? t('Projeção · hoje e próximos 29 dias','Projection · today and the next 29 days')
    : fields[row.key].basis === 'closing'
    ? t('Acumulado até o fim do período','Cumulative through period end')
    : fields[row.key].basis === 'position'
    ? t('Posição na consulta', 'Current position')
    : fields[row.key].basis === 'comparison'
      ? t('Período anterior', 'Prior period')
      : t('Período selecionado', 'Selected period')

export function ResultView({ r, now }: { r: ToolReport; now: number }) {
  const prior = precedingPeriod(r.input.from, r.input.to)
  const comparison = r.rows.filter((row) => ['revenue', 'priorRevenue'].includes(row.key) && row.value !== null)
  const magnitude = (s: string) => {
    const v = BigInt(s)
    return v < 0n ? -v : v
  }
  const max = comparison.reduce((a, row) => {
    const n = magnitude(row.value!)
    return a > n ? a : n
  }, 1n)
  const actionable = r.rows.find(
    (x) =>
      ['identity', 'low', 'review', 'overdue', 'discrepancies', 'missingFiscal'].includes(x.key) &&
      x.value !== null &&
      Number(x.value) > 0,
  )
  return (
    <section aria-label={t('Resultado do relatório', 'Report result')} className="min-w-0 space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        {r.rows.slice(0, 3).map((row) => (
          <div key={row.key} className="tcard min-w-0 p-3">
            <div className="text-xs text-muted">{t(fields[row.key].pt, fields[row.key].en)}</div>
            <strong className="mt-1 block break-all font-mono">{show(row)}</strong>
            <span className="text-xs text-muted">{qualityLabel(row) ?? basis(row)}</span>
          </div>
        ))}
      </div>
      <div className="tcard min-w-0 p-3">
        <p className="text-sm font-medium">
          {sourceLabel(r.source)} · {r.input.from} – {r.input.to}
        </p>
        <p className="break-words text-xs text-muted">
          {t('Empresa', 'Organization')} {r.input.org} · Arc Mainnet · {r.input.currency} · {t('Gerado em', 'Generated')}{' '}
          {r.generatedAt}
        </p>
        <p className="break-all text-xs text-muted">
          {t('Recibo', 'Receipt')} {r.input.id}
        </p>
        {r.observedAt && (
          <p className="text-xs text-muted">
            {t('Fonte observada em', 'Source observed at')} {r.observedAt}
          </p>
        )}
        {r.source === 'server_verified' && r.rows.some((x) => x.value !== null) && (
          <p className="text-xs text-muted">
            {t(
              'Projeção derivada de registros consultados no SQLite da empresa.',
              'Projection derived from records read from the organization’s SQLite database.',
            )}
          </p>
        )}
        {r.source === 'browser_snapshot' && (
          <p className="text-xs text-muted">
            {t(
              'Projeção local. O servidor e a blockchain não verificaram estes registros nesta consulta.',
              'Local projection. Server and blockchain verification were not performed for this snapshot.',
            )}
          </p>
        )}
        {isStale(r, now) && (
          <p className="text-xs text-warn">
            {t(
              'Fonte com mais de cinco minutos. Confira a atualização.',
              'Source is over five minutes old. Check for updates.',
            )}
          </p>
        )}
        {comparison.length === 2 && (
          <figure className="my-3 space-y-1">
            <figcaption className="text-xs text-muted">
              {t('Comparação de receita', 'Revenue comparison')} · {prior.from} – {prior.to}
            </figcaption>
            {comparison.map((row) => (
              <div key={row.key} className="text-xs">
                {t(fields[row.key].pt, fields[row.key].en)} · {show(row)}
                <div aria-hidden="true" className="h-1.5 rounded bg-fill/10">
                  <div
                    className="h-full rounded bg-accent"
                    style={{ width: String((magnitude(row.value!) * 100n) / max) + '%' }}
                  />
                </div>
              </div>
            ))}
          </figure>
        )}
        <table className="mt-3 w-full table-fixed text-left text-xs">
          <thead>
            <tr>
              <th>{t('Indicador', 'Indicator')}</th>
              <th>{t('Valor', 'Value')}</th>
              <th>{t('Evidência', 'Evidence')}</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.key} className="border-t border-line align-top">
                <td className="py-2 pr-1">
                  {t(fields[row.key].pt, fields[row.key].en)}
                  <small className="block text-muted">{basis(row)}</small>
                </td>
                <td className="break-all py-2 pr-1 font-mono">
                  {show(row)}
                  <small className="block text-warn">{qualityLabel(row)}</small>
                </td>
                <td className="break-words py-2 text-muted">
                  <details>
                    <summary>{fields[row.key].source}</summary>
                    <span className="break-all">
                      {row.refs.join(', ') || t('Sem referências individuais', 'No individual references')}
                    </span>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.detail && (
          <details className="my-3 border-t border-line py-2 text-xs">
            <summary>
              {r.detail.kind === 'trial_balance'
                ? t('Balancete por conta', 'Trial balance by account')
                : t('Classificações fiscais', 'Tax classifications')}{' '}
              · {r.detail.lines.length}/{r.detail.total}
            </summary>
            {r.detail.kind === 'trial_balance' ? (
              <table className="mt-2 w-full table-fixed">
                <thead>
                  <tr>
                    <th>{t('Conta', 'Account')}</th>
                    <th>{t('Débito', 'Debit')}</th>
                    <th>{t('Crédito', 'Credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.detail.lines.map((l) => (
                    <tr key={l.code} className="text-center">
                      <td>{l.code}</td>
                      <td className="break-all">{formatDecimal(BigInt(l.debit), r.input.currency)}</td>
                      <td className="break-all">{formatDecimal(BigInt(l.credit), r.input.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <ul>
                {r.detail.lines.map((l) => (
                  <li className="break-all" key={l.id}>
                    {l.id} · {l.validated ? t('Validada', 'Validated') : t('Pendente', 'Pending')}
                  </li>
                ))}
              </ul>
            )}
          </details>
        )}
        {r.rows.some((x) => x.quality !== 'available') && (
          <p className="text-xs text-warn">
            {t(
              'Há indicadores com evidência insuficiente nesta fonte.',
              'Some indicators have insufficient evidence in this source.',
            )}
          </p>
        )}
        {actionable && (
          <p className="mt-2 text-sm">
            {t('Prioridade de revisão', 'Review priority')} · {t(fields[actionable.key].pt, fields[actionable.key].en)}
          </p>
        )}
        <a className="mt-2 inline-flex items-center gap-1 text-sm text-accent" href={tools[r.input.tool].route}>
          {t('Abrir módulo de origem', 'Open source module')} <ExternalLink size={13} />
        </a>
      </div>
    </section>
  )
}
interface Props {
  data: AppData
  scope: string
  selection: string
  suggested?: Specialty
  specialty?: Specialty
  caps: readonly Capability[]
  disabled: boolean
  status: AiStatus
}
export function BusinessToolsPanel({ data, scope, selection, specialty, suggested, caps, disabled, status }: Props) {
  const [day] = useState(() => businessDate(new Date(), data.settings.accountingTimeZone))
  const [tool, setTool] = useState<Specialty>(specialty ?? suggested ?? 'executive'),
    [source, setSource] = useState<Source>('browser_snapshot')
  const [from, setFrom] = useState(day.slice(0, 7) + '-01'),
    [to, setTo] = useState(day),
    [result, setResult] = useState<ToolReport | null>(null)
  const [running, setRunning] = useState(false),
    [error, setError] = useState(''),
    [clock, setClock] = useState(Date.now)
  const active = useRef<AbortController | null>(null),
    retry = useRef<ToolInput | null>(null)
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 30000)
    return () => {
      clearInterval(id)
      active.current?.abort()
    }
  }, [])
  function change(fn: () => void) {
    active.current?.abort()
    active.current = null
    retry.current = null
    setRunning(false)
    setResult(null)
    setError('')
    fn()
  }
  const [readFrom, setReadFrom] = useState<AppData | null>(null)
  // Server reports may read the signed-in company independently of an empty
  // browser profile. Never adopt that profile, its records or its history.
  const verified = source === 'server_verified' && status.june?.enterprise && status.june.authenticated &&
    status.june.org && status.june.workspace === status.june.org &&
    (data.ledger.orgId === 'local' || data.ledger.orgId === status.june.org) ? status.june.org : undefined
  const availableCaps =
    status.kind === 'ready' || status.kind === 'no_provider'
      ? caps.filter((c) => (verified || (status.org === data.ledger.orgId && (!status.workspaceId || status.workspaceId===scope))) && status.capabilities?.includes(c))
      : caps
  const permitted = !disabled && tools[tool].permissions.every((c) => availableCaps.includes(c))
  async function run() {
    if (active.current || !permitted) return
    const controller = new AbortController()
    active.current = controller
    setRunning(true)
    setError('')
    setResult(null)
    try {
      const q: ToolInput = retry.current ?? {
        version: 1,
        id: crypto.randomUUID(),
        tool,
        workspace: verified ?? scope,
        org: verified ?? data.ledger.orgId,
        agent: selection,
        currency: data.settings.currency,
        from,
        to,
      }
      if (!validInput(q)) throw Error('invalid_input')
      retry.current = q
      let r: ToolReport
      if (source === 'browser_snapshot') r = snapshotReport(data, q, scope, availableCaps)
      else {
        const res = await fetch((aiBackendUrl() ?? '') + '/api/ai/tools/run', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1' },
          body: JSON.stringify(q),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        })
        if (!res.ok) throw Error(String(res.status))
        const payload: unknown = await res.json()
        if (!validReport(payload, q, source)) throw Error('invalid_receipt')
        r = payload
      }
      if (controller.signal.aborted) return
      setReadFrom(data)
      if (!verified) recordRun(scope, r) // Verified receipt stays in the server's per-user audit.
      setResult(r)
      setClock(Date.now())
      retry.current = null
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'unavailable')
    } finally {
      if (active.current === controller) {
        active.current = null
        setRunning(false)
      }
    }
  }
  const choices = specialty ? [specialty] : specialties
  const controls = 'min-w-0 w-full rounded-lg border border-line bg-panel px-2 py-2 text-sm text-ink'
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
      <div className="mx-auto max-w-4xl space-y-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <BarChart3 size={18} />
          {t('Análise determinística', 'Deterministic analysis')}
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-muted">
            {t('Relatório', 'Report')}
            <select
              aria-label={t('Relatório', 'Report')}
              className={controls}
              value={tool}
              onChange={(e) => change(() => setTool(e.target.value as Specialty))}
            >
              {choices.map((id) => (
                <option key={id} value={id}>
                  {specialtyName(id)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            {t('Fonte', 'Data source')}
            <select
              aria-label={t('Fonte', 'Data source')}
              className={controls}
              value={source}
              onChange={(e) => change(() => setSource(e.target.value as Source))}
            >
              {(['browser_snapshot', 'server_verified'] as const).map((s) => (
                <option key={s} value={s}>
                  {sourceLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            {t('De', 'From')}
            <input className={controls} type="date" value={from} onChange={(e) => change(() => setFrom(e.target.value))} />
          </label>
          <label className="text-xs text-muted">
            {t('Até', 'Through')}
            <input className={controls} type="date" value={to} onChange={(e) => change(() => setTo(e.target.value))} />
          </label>
        </div>
        {verified && <p className="text-xs text-muted">{t('Empresa da sessão do ERP', 'ERP session organization')} · {verified}</p>}
        <Button small disabled={!permitted || running} onClick={() => void run()}>
          <Play size={14} />
          {running ? t('Consultando…', 'Reading…') : t('Executar relatório', 'Run report')}
        </Button>
        {!permitted && (
          <p role="status" className="text-xs text-warn">
            {t(
              'Revise a empresa, as permissões e o estado do agente.',
              'Check the organization, permissions and agent configuration.',
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-warn">
            {error === 'invalid_input'
              ? t('Informe um período válido de até 366 dias.', 'Enter a valid period of up to 366 days.')
              : error === '401' || error === '403'
                ? t(
                    'Verifique a sessão, a empresa vinculada e as permissões do modelo.',
                    'Check your session, linked organization and template permissions.',
                  )
                : t(
                    'Consulta indisponível. Confira a fonte e tente novamente.',
                    'Report unavailable. Check the source and retry.',
                  )}{' '}
            {/^\d{3}$/.test(error) ? 'HTTP ' + error : ''}
          </p>
        )}
        {result && readFrom !== data && (
          <p role="status" className="text-xs text-warn">
            {t('Os dados mudaram. Execute novamente.', 'Source data changed. Run the report again.')}
          </p>
        )}
        {result && readFrom === data && result.source === 'browser_snapshot' && ['sales','intelligence','executive'].includes(result.input.tool) && (
          <FxNotice lines={treasuryReportKpis(result.input.tool === 'sales' ? {...data,entries:[]} : data,'mainnet',
            {from:result.input.from,to:result.input.to,label:''}).pending.filter(l => result.input.tool !== 'sales' || data.sales.some(s=>s.id===l.id))}
            currency={result.input.currency} />
        )}
        {result && readFrom === data && <><ResultView r={result} now={clock} />
          {permitted && result.source==='browser_snapshot' && <LocalEvidence data={data} r={result}/>}</>}
      </div>
    </div>
  )
}
