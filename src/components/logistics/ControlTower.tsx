import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { CalendarClock, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Field, inputCls } from '@/components/ui'
import { TCard } from '@/components/ds/Panel'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { employeesForEnvironment } from '@/lib/selectors'
import { remainingPurchaseAllocation } from '@/lib/receiving'
import { originalDeadline } from '@/lib/logistics'
import { fmtDate, num } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { ShipmentIncident } from '@/lib/control-tower'
import type { IncidentFollowUp, Shipment } from '@/lib/types'
import { dateTimeText, documentLabel, eventTitle, eventDetail, eventSource, routeText, statusLabel, StatusBadge } from './labels'

const reasonLabel = ({ shipment, reason }: ShipmentIncident) => ({
  delay: shipment.status === 'delayed' ? t('Atraso registrado', 'Recorded delay') : t('Atraso previsto', 'Expected delay'),
  damage: t('Avaria no recebimento', 'Damage on receipt'),
  documents: t('Checklist documental incompleto', 'Incomplete document checklist'),
  stalled: t('Sem atualização há 3 dias ou mais', 'No update for at least 3 days'),
  exception: t('Exceção em andamento', 'Shipment exception'),
  no_tracking: t('Sem código de rastreio', 'Missing tracking number'),
  awaiting_receipt: t('Conferência pendente', 'Awaiting goods receipt'),
})[reason]
const keyOf = (i: ShipmentIncident) => i.shipment.id + '/' + i.reason

export function ControlTower({ incidents, arrivals, onOpen }: {
  incidents: ShipmentIncident[]
  arrivals: Shipment[]
  onOpen: (id: string) => void
}) {
  const { data, trackIncident } = useStore()
  const network = useNetwork()
  const [selected, select] = useState('')
  const [resolved, showResolved] = useState(false)
  const employees = employeesForEnvironment(data, network)
  const unassigned = t('Sem responsável', 'Unassigned')
  const assigneeName = (id?: string) => id === 'owner' ? data.settings.owner || t('Titular', 'Owner') :
    id ? employees.find(e => e.id === id)?.name || t('Cadastro indisponível', 'Unavailable employee') : unassigned
  const visible = incidents.filter(i => (i.followUp.status === 'resolved') === resolved)
  const incident = visible.find(i => keyOf(i) === selected) ?? visible[0]
  const ship = incident?.shipment
  const followUp = incident?.followUp
  const last = ship?.events.reduce<typeof ship.events[number] | undefined>((latest, e) =>
    !latest || (e.occurredAt ?? e.at) >= (latest.occurredAt ?? latest.at) ? e : latest, undefined)
  const checkpoints = ship?.events.filter(e => e.toStatus && (e.kind === 'status' || e.kind === 'created'))
    .sort((a, b) => a.at.localeCompare(b.at)).slice(-3) ?? []
  const purchase = ship?.orderRef?.kind === 'purchase' && ship.orderRef.id
    ? data.purchases.find(p => p.environment === network && p.id === ship.orderRef?.id) : undefined
  const pending = purchase?.awaitsReceipt
    ? [...remainingPurchaseAllocation(purchase, data.receipts).values()].flat().reduce((sum, line) => sum + line.qty, 0)
    : undefined
  const update = async (patch: Partial<Pick<IncidentFollowUp, 'assignee' | 'status'>>) => {
    if (incident && !(await trackIncident(incident.shipment.id, incident.reason, patch)))
      toast.error(t('Não foi possível salvar o acompanhamento.', 'Could not save the follow-up.'))
  }
  const heading = 'display text-lg font-semibold'
  return (
    <section className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <TCard className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={heading}>{t('Ocorrências prioritárias', 'Priority incidents')}</h2>
            <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={resolved} onChange={e => showResolved(e.target.checked)} />{t('Ver resolvidas', 'View resolved')}</label>
          </div>
          {visible.length > 0 && <div aria-hidden="true" className="mt-3 hidden gap-3 border-t border-line px-3 pt-3 text-xs font-semibold text-muted sm:grid sm:grid-cols-[1fr_1.7fr_1fr]">
            <span>{t('Remessa', 'Shipment')}</span><span>{t('Ocorrência', 'Incident')}</span><span>{t('Responsável', 'Assignee')}</span>
          </div>}
          <ul className="mt-2 divide-y divide-line">
            {visible.map(i => {
              const active = incident === i
              return <li key={keyOf(i)}><button type="button" aria-pressed={active} onClick={() => select(keyOf(i))}
                className={`grid w-full gap-1 rounded-lg p-3 text-left text-sm sm:grid-cols-[1fr_1.7fr_1fr] sm:gap-3 ${active ? 'bg-violet/15' : 'hover:bg-fill/5'}`}>
                <strong>{i.shipment.id}</strong><span>{reasonLabel(i)}</span><span className="break-words text-muted">{assigneeName(i.followUp.assignee)}</span>
              </button></li>
            })}
          </ul>
          {!visible.length && <p className="pt-4 text-sm text-muted">{resolved ? t('Nenhuma ocorrência resolvida nesta fila.', 'No resolved incidents in this queue.') : t('Nenhuma ocorrência aberta.', 'No open incidents.')}</p>}
        </TCard>
        <TCard className="p-4 sm:p-5">
          <h2 className={heading}>{t('Próximas chegadas', 'Upcoming arrivals')}</h2>
          <ul className="mt-2 divide-y divide-line">{arrivals.map(s =>
            <li key={s.id}><button type="button" onClick={() => onOpen(s.id)} className="flex w-full items-center gap-3 rounded-lg py-3 text-left hover:bg-fill/5">
              <Truck size={20} className="shrink-0 text-violet" /><span className="min-w-0 flex-1"><strong>{s.id}</strong><span className="block break-words text-sm text-muted">{routeText(s)}</span></span>
              <span className="text-xs">{fmtDate(s.estimatedDelivery ?? '')}</span>
            </button></li>)}</ul>
          {!arrivals.length && <p className="mt-3 text-sm text-muted">{t('Nenhuma chegada com previsão futura.', 'No upcoming arrivals with an ETA.')}</p>}
        </TCard>
      </div>
      {ship && incident && <TCard className="min-w-0 space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="display text-2xl font-semibold">{ship.id}</h2><p className="text-muted">{routeText(ship)}</p></div><Badge tone="warn">{reasonLabel(incident)}</Badge></div>
        <div className="grid grid-cols-2 gap-2">{[
          [t('Previsão inicial', 'Initial ETA'), originalDeadline(ship)],
          [t('Previsão atual', 'Current ETA'), ship.estimatedDelivery],
        ].map(([label, date]) => <div key={label} className="rounded-xl border border-line p-3"><CalendarClock size={16} className="mb-2 text-muted" /><p className="text-xs text-muted">{label}</p><strong>{date ? fmtDate(date) : t('Não informado', 'Unknown')}</strong></div>)}</div>
        {ship.orderRef && <p className="text-sm">{ship.orderRef.kind === 'purchase' ? t('Compra', 'Purchase') : t('Venda', 'Sale')} · <strong>{ship.orderRef.id || ship.orderRef.label}</strong></p>}
        {pending !== undefined && pending > 0 && <p className="text-sm">{t('Quantidade da compra aguardando recebimento', 'Purchase quantity awaiting receipt')} · {num(pending)}</p>}
        {incident.reason === 'documents' && <p className="text-sm">{t('Documentos sem registro', 'Documents not recorded')} · {(['invoice', 'packing_list'] as const)
          .filter(type => !ship.documents.some(doc => doc.type === type)).map(documentLabel).join(', ')}</p>}
        {incident.damage && <p className="text-sm">{t('Quantidade avariada', 'Damaged quantity')} · {num(incident.damage)}</p>}
        <div className="space-y-2 border-y border-line py-3">
          {checkpoints.length > 1 ? <ol aria-label={t('Histórico de status', 'Status history')} className="flex pb-2">
            {checkpoints.map(e => <li key={e.id} className="flex-1 border-t-2 border-violet/40 pt-2 text-xs">
              <span className="block font-semibold">{statusLabel(e.toStatus!)}</span>
              <time className="text-muted" dateTime={e.at}>{dateTimeText(e.at)}</time>
            </li>)}
          </ol> : <StatusBadge status={ship.status} />}
          <h3 className="text-xs font-semibold text-muted">{t('Último evento', 'Last event')}</h3>
          {last ? <><p className="text-sm">{eventTitle(last)} {eventDetail(last)}</p><p className="text-xs text-muted">{dateTimeText(last.occurredAt ?? last.at)} · {eventSource(last)}</p></> : <p>{t('Sem evento registrado', 'No recorded event')}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Responsável', 'Assignee')}><select aria-label={t('Responsável', 'Assignee')} className={inputCls} value={followUp?.assignee ?? ''} onChange={uiAction(e => update({ assignee: e.target.value || undefined }))}>
            <option value="">{unassigned}</option><option value="owner">{assigneeName('owner')}</option>
            {followUp?.assignee && followUp.assignee !== 'owner' && !employees.some(e => e.id === followUp.assignee) && <option value={followUp.assignee}>{assigneeName(followUp.assignee)}</option>}
            {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
          <Field label={t('Status da ocorrência', 'Incident status')}><select aria-label={t('Status da ocorrência', 'Incident status')} className={inputCls} value={followUp?.status ?? 'open'} onChange={uiAction(e => update({ status: e.target.value as IncidentFollowUp['status'] }))}>
            <option value="open">{t('Aberta', 'Open')}</option><option value="working">{t('Em atendimento', 'In progress')}</option><option value="resolved">{t('Resolvida', 'Resolved')}</option></select></Field>
        </div>
        {!!followUp?.history?.length && <details className="text-sm">
          <summary className="cursor-pointer font-semibold">{t('Resoluções anteriores', 'Previous resolutions')} ({followUp.history.length})</summary>
          <ul className="mt-2 space-y-2">{followUp.history.map((record, index) => <li key={index}>
            {record.at ? dateTimeText(record.at) : t('Data desconhecida', 'Unknown date')} · {assigneeName(record.assignee)}
            {incident.reason === 'damage' && <span className="block text-xs text-muted">{record.evidenceIds.join(', ')}</span>}
          </li>)}</ul>
        </details>}
        <Button onClick={() => onOpen(ship.id)}>{t('Abrir remessa', 'Open shipment')}</Button>
      </TCard>}
    </section>
  )
}
