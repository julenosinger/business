import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { CalendarDays, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { DateField } from '@/components/DateField'
import { ServicesHeader } from '@/components/ServicesHeader'
import { TCard } from '@/components/ds/Panel'
import { Badge, Button, Empty, Field, Modal, inputCls } from '@/components/ui'
import { catalogPrice, flexible } from '@/lib/service-pricing'
import { fmtDate, today } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNav } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { contactsForEnvironment, employeesForEnvironment } from '@/lib/selectors'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { Appointment } from '@/lib/types'

function AppointmentEditor({ appointment, onClose }: { appointment?: Appointment; onClose: () => void }) {
  const { data, saveAppointment } = useStore()
  const network = useNetwork()
  const customers = contactsForEnvironment(data, network).filter(item => item.kind === 'customer')
  const professionals = employeesForEnvironment(data, network).filter(item => item.active)
  const services = data.services.filter(item => item.environment === network && item.active)
  const [date, setDate] = useState(() => appointment?.startsAt.slice(0, 10) ?? today())
  const [serviceId, setServiceId] = useState(appointment?.serviceId ?? '')
  const [duration, setDuration] = useState(appointment?.durationMinutes.toString() ?? '')
  const [error, setError] = useState('')
  return <Modal open title={appointment ? t('Reagendar atendimento', 'Reschedule appointment') : t('Novo atendimento', 'New appointment')} onClose={onClose}>
    <form className="space-y-3" onSubmit={uiAction(async event => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const field = (name: string) => {
        const value = fields.get(name)
        return typeof value === 'string' ? value : ''
      }
      const result = (await saveAppointment({
        customerId: field('customer'), serviceId, employeeId: field('professional') || undefined,
        startsAt: date + 'T' + field('time'), durationMinutes: Number(duration),
      }, appointment?.id))
      if (result === 'ok') onClose()
      else setError(result === 'conflict'
        ? t('O profissional ou o cliente já tem um atendimento nesse horário.', 'The professional or customer already has an appointment at that time.')
        : t('Confira o cliente, o serviço, o profissional e o horário.', 'Check the customer, service, professional, and time.'))
    })}>
      <Field label={t('Cliente', 'Customer')}>
        <select className={inputCls} name="customer" required defaultValue={appointment?.customerId ?? ''}>
          <option value="">{t('Selecione um cliente', 'Select a customer')}</option>
          {customers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <Field label={t('Serviço', 'Service')}>
        <select className={inputCls} required value={serviceId} onChange={event => {
          const id = event.target.value
          setServiceId(id)
          setDuration(services.find(item => item.id === id)?.durationMinutes?.toString() ?? '')
        }}>
          <option value="">{t('Selecione um serviço', 'Select a service')}</option>
          {services.map(item => <option key={item.id} value={item.id}>
            {item.name} · {catalogPrice(item, data.settings.currency)}
          </option>)}
        </select>
      </Field>
      <Field label={t('Profissional', 'Professional')}>
        <select className={inputCls} name="professional" defaultValue={appointment?.employeeId ?? ''}>
          <option value="">{t('Titular do negócio', 'Business owner')}</option>
          {professionals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Data', 'Date')}>
          <DateField aria-label={t('Data', 'Date')} value={date} onChange={setDate} />
        </Field>
        <Field label={t('Horário', 'Time')}>
          <input className={inputCls} name="time" type="time" required defaultValue={appointment?.startsAt.slice(11) ?? ''} />
        </Field>
      </div>
      <Field label={t('Duração em minutos', 'Duration in minutes')}>
        <input className={inputCls} type="number" required min={1} max={1440} step={1} value={duration} onChange={event => setDuration(event.target.value)} />
      </Field>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>{t('Fechar', 'Close')}</Button>
        <Button type="submit">{t('Salvar atendimento', 'Save appointment')}</Button>
      </div>
    </form>
  </Modal>
}

export function Agenda() {
  const { data, closeAppointment } = useStore()
  const { openProfileIntent } = useNav()
  const network = useNetwork()
  const [date, setDate] = useState('')
  const [editor, setEditor] = useState<{ network: typeof network; appointment?: Appointment } | null>(null)
  const [pendingCancel, setPendingCancel] = useState<Appointment | null>(null)
  const appointments = data.appointments.filter(item => item.environment === network && (!date || item.startsAt.startsWith(date)))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const close = async (item: Appointment, status: 'canceled' | 'completed') => {
    if (!(await closeAppointment(item.id, status))) toast.error(t('O atendimento já foi atualizado.', 'The appointment has already been updated.'))
  }

  return <div className="space-y-4 sm:space-y-5">
    <ServicesHeader section="agenda" subtitle={t('Organize os horários de atendimento e envie serviços concluídos ao PDV.', 'Manage appointments and send completed services to the POS.')}
      action={<Button onClick={() => setEditor({ network })}><Plus size={16} />{t('Novo atendimento', 'New appointment')}</Button>} />
    <TCard className="p-4 sm:p-5">
      <div className="max-w-xs">
        <Field label={t('Filtrar por data', 'Filter by date')}>
          <DateField aria-label={t('Filtrar por data', 'Filter by date')} value={date} onChange={setDate} />
        </Field>
      </div>
      {appointments.length === 0 ? <Empty icon={<CalendarDays size={22} />} title={t('Nenhum atendimento', 'No appointments')} /> :
        <ul className="mt-4 divide-y divide-line">
          {appointments.map(item => {
            const sale = data.sales.find(row => row.id === item.saleId && row.environment === network)
            const service = data.services.find(row => row.id === item.serviceId && row.environment === network)
            const linked = data.workOrders.find(w => w.appointmentId === item.id && w.environment === network && w.status !== 'canceled')
            const available = data.services.some(row => row.id === item.serviceId && row.environment === network && row.active) &&
              data.contacts.some(row => row.id === item.customerId && row.environment === network && row.kind === 'customer')
            const label = item.saleId
              ? sale?.canceledAt ? t('Venda cancelada', 'Sale canceled') : t('Venda registrada', 'Sale recorded')
              : item.status === 'scheduled' ? t('Agendado', 'Scheduled') : item.status === 'completed' ? t('Concluído', 'Completed') : t('Cancelado', 'Canceled')
            return <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div>
                <h2 className="font-semibold">{item.serviceName} · {item.customerName}</h2>
                <p className="text-sm text-muted">{fmtDate(item.startsAt.slice(0, 10))} · {item.startsAt.slice(11)} · {item.durationMinutes} min · {item.employeeName ?? t('Titular do negócio', 'Business owner')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={item.status === 'completed' ? 'ok' : 'neutral'}>{label}</Badge>
                {item.status === 'scheduled' && <>
                  <Button small variant="ghost" onClick={() => setEditor({ network, appointment: item })}>{t('Reagendar', 'Reschedule')}</Button>
                  <Button small variant="ghost" onClick={() => setPendingCancel(item)}>{t('Cancelar', 'Cancel')}</Button>
                  <Button small onClick={uiAction(() => close(item, 'completed'))}>{t('Concluir', 'Complete')}</Button>
                </>}
                {item.status === 'completed' && !item.saleId && (linked || (service && flexible(service) && available)
                  ? <Button small onClick={() => openProfileIntent({ kind:'service-quote', serviceId:item.serviceId, customerId:item.customerId, appointmentId:item.id })}>
                      {linked ? t('Ver ordem','View order') : t('Orçar serviço','Quote service')}
                    </Button>
                  : available
                  ? <Button small onClick={() => openProfileIntent({ kind: 'appointment', appointmentId: item.id })}>{t('Cobrar no PDV', 'Charge in POS')}</Button>
                  : <span className="text-sm text-warn">{t('Cliente ou serviço indisponível', 'Customer or service unavailable')}</span>)}
              </div>
            </li>
          })}
        </ul>}
    </TCard>
    {editor?.network === network && <AppointmentEditor appointment={editor.appointment} onClose={() => setEditor(null)} />}
    {pendingCancel?.environment === network && <Modal open title={t('Cancelar atendimento?', 'Cancel appointment?')} onClose={() => setPendingCancel(null)}>
      <p className="text-sm text-muted">{pendingCancel.serviceName} · {pendingCancel.customerName}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setPendingCancel(null)}>{t('Voltar', 'Back')}</Button>
        <Button onClick={uiAction(async () => { await close(pendingCancel, 'canceled'); setPendingCancel(null) })}>{t('Confirmar cancelamento', 'Confirm cancellation')}</Button>
      </div>
    </Modal>}
  </div>
}
