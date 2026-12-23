import { useState } from 'react'
import { CalendarDays, PackageCheck } from 'lucide-react'
import { t } from '@/lib/i18n'
import { fmtDate, today } from '@/lib/format'
import { progress } from '@/lib/service-profit'
import type { ServiceDates, WorkOrder } from '@/lib/types'
import { validDates, type CostAction } from '@/lib/service-costs'
import { Badge, Button, Field, Modal } from './ui'
import { DateField } from './DateField'
import { uiAction } from '@/lib/ui-action'

export function WorkPlan({
  plan,
  onChange,
  invalid,
}: {
  plan: ServiceDates
  onChange: (p: ServiceDates) => void
  invalid: (bad: boolean) => void
}) {
  const [issues, set] = useState<Record<string, boolean>>({})
  const date = (field: 'start' | 'finish' | 'delivery', label: string) => (
    <Field label={label}>
      <DateField
        value={plan[field] ?? ''}
        aria-label={label}
        onChange={(date) => onChange({ ...plan, [field]: date })}
        onInvalidChange={(bad) => {
          if (!!issues[field] !== bad) {
            const next = { ...issues, [field]: bad }
            set(next)
            invalid(Object.values(next).some(Boolean))
          }
        }}
      />
    </Field>
  )
  return (
    <>
      {date('start', t('Início previsto', 'Expected start'))}
      {date('finish', t('Conclusão prevista', 'Expected completion'))}
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={!!plan.trackDelivery}
          onChange={(e) => {
            const yes = e.target.checked
            if (!yes) {
              set({ ...issues, delivery: false })
              invalid(!!(issues.start || issues.finish))
            }
            onChange({ ...plan, trackDelivery: yes, delivery: yes ? plan.delivery : undefined })
          }}
        />
        {t('Acompanhar entrega ou retirada', 'Track delivery or pickup')}
      </label>
      {plan.trackDelivery && date('delivery', t('Entrega prevista', 'Expected delivery'))}
      {!validDates(plan) && (
        <p className="col-span-full text-sm text-bad" role="alert">
          {t(
            'Confira a sequência de início, conclusão e entrega.',
            'Check the start, completion and delivery sequence.',
          )}
        </p>
      )}
    </>
  )
}
export type Commit = (a: CostAction) => Promise<boolean>
export function Delivery({ o, zone, submit }: { o: WorkOrder; zone?: string; submit: Commit }) {
  const [editing, edit] = useState<WorkOrder>()
  const [bad, invalid] = useState(false)
  const [plan, update] = useState<ServiceDates>({})
  const [confirm, setConfirm] = useState(false)
  const p = progress(o, today(), zone)
  const dates = (v?: ServiceDates) =>
    [
      v?.start && t('Início', 'Start') + ' ' + fmtDate(v.start),
      v?.finish && t('Conclusão', 'Completion') + ' ' + fmtDate(v.finish),
      v?.delivery && t('Entrega', 'Delivery') + ' ' + fmtDate(v.delivery),
      v?.trackDelivery && !v.delivery && t('Entrega a combinar', 'Delivery to arrange'),
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {o.plan?.start && (
        <span>
          {t('Início previsto', 'Expected start')} · {fmtDate(o.plan.start)}
        </span>
      )}
      {o.plan?.finish && (
        <span className={p.lateFinish ? 'font-medium text-bad' : ''}>
          {p.lateFinish
            ? t('Conclusão em atraso', 'Completion overdue')
            : t('Conclusão prevista', 'Expected completion')}{' '}
          · {fmtDate(o.plan.finish)}
        </span>
      )}
      {o.plan?.delivery && (
        <span className={p.lateDelivery ? 'font-medium text-bad' : ''}>
          {p.lateDelivery ? t('Entrega em atraso', 'Delivery overdue') : t('Entrega prevista', 'Expected delivery')} ·{' '}
          {fmtDate(o.plan.delivery)}
        </span>
      )}
      {p.completed && (
        <span>
          {t('Conclusão efetiva', 'Actual completion')} · {fmtDate(p.completed)}
        </span>
      )}
      {p.awaiting && <Badge tone="warn">{t('Aguardando entrega / retirada', 'Awaiting delivery / pickup')}</Badge>}
      {o.delivered && (
        <Badge tone="ok">
          {t('Entregue', 'Delivered')} · {fmtDate(o.delivered.date)} · {o.delivered.actor}
        </Badge>
      )}
      {!o.delivered && o.status !== 'canceled' && (
        <Button
          small
          variant="ghost"
          onClick={() => {
            edit(o)
            update(o.plan ?? {})
            invalid(false)
          }}
        >
          <CalendarDays size={15} />
          {t('Ajustar prazos', 'Edit schedule')}
        </Button>
      )}
      {p.awaiting && (
        <Button small variant="subtle" onClick={() => setConfirm(true)}>
          <PackageCheck size={16} />
          {t('Confirmar entrega', 'Confirm delivery')}
        </Button>
      )}
      {!!o.scheduleHistory?.length && (
        <details className="w-full text-xs text-muted">
          <summary className="cursor-pointer">{t('Histórico de prazos', 'Schedule history')}</summary>
          {o.scheduleHistory.map((h, i) => (
            <p className="mt-1 break-words" key={i}>
              {h.at} · {h.actor} · {dates(h.previous) || '—'} → {dates(h.plan) || '—'}
            </p>
          ))}
          {o.delivered && (
            <p>
              {o.delivered.at} · {o.delivered.actor} · {t('Entrega confirmada', 'Delivery confirmed')}
            </p>
          )}
        </details>
      )}
      {editing && (
        <Modal title={t('Prazos da ordem', 'Work order schedule')} open onClose={() => edit(undefined)}>
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={uiAction(async (e) => {
              e.preventDefault()
              if (!bad && validDates(plan) && (await submit({ kind: 'plan', plan }))) edit(undefined)
            })}
          >
            <WorkPlan plan={plan} onChange={update} invalid={invalid} />
            {editing !== o && (
              <p className="col-span-full text-warn">
                {t('A ordem mudou. Reabra os prazos.', 'Order changed. Reopen the schedule.')}
              </p>
            )}
            <Button type="submit" className="col-span-full" disabled={bad || !validDates(plan) || editing !== o}>
              {t('Salvar prazos', 'Save schedule')}
            </Button>
          </form>
        </Modal>
      )}
      {confirm && (
        <Modal open onClose={() => setConfirm(false)} title={t('Entrega ou retirada', 'Delivery or pickup')}>
          <p className="mb-4">
            {o.customerName} · {fmtDate(today())}
            <br />
            {t(
              'O cliente já recebeu o serviço? O registro preserva o histórico e não gera cobrança.',
              'Has the customer taken delivery? Confirmation keeps the history and creates no charge.',
            )}
          </p>
          <Button
            onClick={uiAction(async () => {
              if (await submit({ kind: 'deliver' })) setConfirm(false)
            })}
          >
            {t('Registrar entrega', 'Record delivery')}
          </Button>
        </Modal>
      )}
    </div>
  )
}
