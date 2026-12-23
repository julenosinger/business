import { Step, OrderLines, useBuilder } from '@/components/OrderBuilder'
import {LinePurpose} from '@/components/MaterialRoles'
import { OrderUse } from '@/components/OrderUse'
import { validPurposes, canAmend, pendingWarranty } from '@/lib/order-builder'
import { ApprovalReview } from '@/components/CommercialReview'
import { QuoteBreakdown, QuoteHistory } from '@/components/Quotation'
import { quotation } from '@/lib/quotation'
import { WorkPlan } from '@/components/WorkPlan'
import { OrderPerformance } from '@/components/OrderPerformance'
import {validDates} from '@/lib/service-costs'
import { uiAction } from '@/lib/ui-action'
import { ContactModal } from './Contacts'
import { WorkFiles } from '@/components/WorkFiles'
import {billing as orderBalance,potentialSales} from '@/lib/service-billing'
import {BillingFields,OrderBilling,billingLabel,emptyPlan,orderTerms} from '@/components/ServiceBilling'
import { SaleDisclosure } from '@/components/SaleDisclosure'
import { useEffect, useState } from 'react'
import { ClipboardList, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { ServicesHeader } from '@/components/ServicesHeader'
import { TCard } from '@/components/ds/Panel'
import { Badge, Button, Empty, Field, Modal, inputCls, textareaCls } from '@/components/ui'
import { fmtDate, formatCurrency, formatMinorCurrency, today, addDays } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNav, type ProfileIntent } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { contactsForEnvironment } from '@/lib/selectors'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { WorkOrder, WorkOrderStatus } from '@/lib/types'
import { orderItemKey, reopenStatus } from '@/lib/work-orders'

const statusLabel = (status: WorkOrderStatus) =>
  ({
    draft: t('Orçamento', 'Quote'),
    approved: t('Aprovada', 'Approved'),
    in_progress: t('Em execução', 'In progress'),
    completed: t('Concluída', 'Completed'),
    canceled: t('Cancelada', 'Canceled'),
  })[status]

const folded = (s: string) => s.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

type Quote = Extract<ProfileIntent, {kind:'service-quote'}>

function WorkOrderEditor({ order, quote, onClose }: { order?: WorkOrder; quote?: Quote; onClose: () => void }) {
  const { data, saveWorkOrder } = useStore()
  const network = useNetwork()
  const [requestId] = useState(() => order?.requestId ?? crypto.randomUUID())
  const [currency] = useState(data.settings.currency)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const seed = quote && data.services.find(s => s.id === quote.serviceId && s.active && s.environment === network)
  const appointmentId = order?.appointmentId ?? quote?.appointmentId
  const [customerId, setCustomer] = useState(order?.customerId ?? quote?.customerId ?? '')
  const [plan,setPlan]=useState(order?.plan??{})
  const [invalidPlan,setInvalidPlan]=useState(false)
  const [info, setInfo] = useState({
    description: order?.description ?? seed?.name ?? '',
    employeeId: order?.employeeId ?? '',
    scheduled: order?.scheduled ?? '',
    duration: order?.durationMinutes?.toString() ?? '',
    priority: order?.priority ?? 'normal',
    instructions: order?.instructions ?? '',
    internalNotes: order?.internalNotes ?? '',
  })
  const [attachments, setAttachments] = useState(order?.attachments ?? [])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const customers = contactsForEnvironment(data, network).filter((c) => c.kind === 'customer')
  const customer = customers.find((c) => c.id === customerId)
  const visible = customers.filter(
    (c) =>
      c.id === customerId ||
      [c.name, c.doc, c.internalCode, c.email, c.phone, c.id].some((v) => v && folded(v).includes(folded(query))),
  )
  const staff = data.employees.filter((e) => e.environment === network && e.active)
  const builder=useBuilder(data,network,currency,order,seed||undefined)
  const {items,amounts,minutes}=builder
  const stale =
    currency !== data.settings.currency ||
    (order && JSON.stringify(data.workOrders.find((o) => o.id === order.id)) !== JSON.stringify(order))
  if (creating)
    return (
      <ContactModal
        kind="customer"
        target="new"
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCustomer(id)
          setQuery('')
        }}
      />
    )

  return (
    <Modal
      open
      size="form"
      title={order ? t('Editar orçamento', 'Edit quote') : t('Nova ordem de serviço', 'New work order')}
      subtitle={t(
        'Salve um orçamento e registre a aprovação antes de iniciar.',
        'Save a quote and record approval before starting.',
      )}
      onClose={onClose}
    >
      <form
        className="space-y-5"
        onSubmit={uiAction(async (event) => {
          event.preventDefault()
          if (saving || loading) return
          setSaving(true)
          try {
            const duration = info.duration ? Number(info.duration) : minutes
            if (
              !stale && !invalidPlan && validDates(plan) &&
              customer &&
              amounts &&
              builder.valid &&
              (await saveWorkOrder(
                {
                  requestId,
                  estimates:builder.estimates,
                  amendment:builder.amend?builder.amendment:undefined,
                  noCharge:amounts.total===0?builder.reason:undefined,
                  appointmentId,
                  customerId,
                  items,
                  description: info.description,
                  employeeId: info.employeeId || undefined,
                  scheduled: info.scheduled || undefined,
                  plan,
                  durationMinutes: duration || undefined,
                  priority: info.priority,
                  internalNotes: info.internalNotes.trim(),
                  instructions: info.instructions.trim(),
                  attachments,
                },
                order?.id,
              ))
            ) {
              onClose()
              toast.success(t('Orçamento salvo.', 'Quote saved.'))
            } else setInvalid(true)
          } finally {
            setSaving(false)
          }
        })}
      >
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Step index={1} label={t('Cliente e trabalho','Customer and job')}/>
            <Button type="button" variant="ghost" disabled={builder.amend} small onClick={() => setCreating(true)}>
              <Plus size={15} />
              {t('Novo cliente', 'New customer')}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Buscar por nome, documento ou contato', 'Search by name, ID or contact')}>
              <input
                disabled={builder.amend}
                type="search"
                className={inputCls}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setCustomer('')
                }}
              />
            </Field>
            <Field label={t('Cliente da ordem', 'Order customer')} required>
              <select
                className={inputCls}
                name="customer" disabled={builder.amend}
                required
                value={customerId}
                onChange={(e) => setCustomer(e.target.value)}
              >
                <option value="">{t('Selecione um cliente', 'Select a customer')}</option>
                {visible.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.internalCode || c.doc || c.id.slice(-6)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {customer && (
            <p className="break-words text-sm text-muted">
              {[customer.phone, customer.email].filter(Boolean).join(' · ')}
            </p>
          )}
          <Field label={t('Trabalho a executar', 'Work description')} required>
            <textarea
              className={textareaCls}
              aria-invalid={invalid && !info.description.trim()}
              rows={2}
              name="description"
              required
              maxLength={1000}
              value={info.description}
              onChange={(e) => setInfo({ ...info, description: e.target.value })}
            />
          </Field>
        </section>
        <details data-testid="schedule" className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium text-sky">{t('Agendamento, responsável e anexos','Scheduling, employee and attachments')}</summary>
          <div className="flex flex-wrap justify-between gap-1">
            <h3 className="font-semibold">{t('Execução', 'Execution')}</h3>
            <span className="text-sm text-muted">
              {t('Data de criação', 'Creation date')} · {fmtDate(order?.date ?? today())}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Responsável', 'Assigned employee')}>
              <select
                className={inputCls}
                name="employee"
                value={info.employeeId}
                onChange={(e) => setInfo({ ...info, employeeId: e.target.value })}
              >
                <option value="">{t('A definir', 'Unassigned')}</option>
                {staff.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('Prioridade', 'Priority')}>
              <select
                className={inputCls}
                name="priority"
                value={info.priority}
                onChange={(e) => setInfo({ ...info, priority: e.target.value as typeof info.priority })}
              >
                {(['normal', 'high', 'urgent'] as const).map((p) => (
                  <option key={p} value={p}>
                    {priorityName(p)}
                  </option>
                ))}
              </select>
            </Field>
            {info.scheduled&&<p className="text-sm text-muted">{t('Agendamento anterior','Legacy schedule')} · {fmtDate(info.scheduled)}</p>}
            <WorkPlan plan={plan} onChange={setPlan} invalid={setInvalidPlan}/>
            <Field label={t('Duração estimada (min)', 'Estimated minutes')}>
              <input
                className={inputCls}
                type="number"
                min={1}
                step={1}
                value={info.duration}
                placeholder={String(minutes || '—')}
                onChange={(e) => setInfo({ ...info, duration: e.target.value })}
              />
            </Field>
            <Field label={t('Instruções do cliente', 'Customer instructions')}>
              <textarea
                className={textareaCls}
                maxLength={2000}
                value={info.instructions}
                onChange={(e) => setInfo({ ...info, instructions: e.target.value })}
              />
            </Field>
            <Field label={t('Notas internas', 'Internal notes')}>
              <textarea
                className={textareaCls}
                maxLength={2000}
                value={info.internalNotes}
                onChange={(e) => setInfo({ ...info, internalNotes: e.target.value })}
              />
            </Field>
          </div>
          <WorkFiles files={attachments} change={setAttachments} loading={setLoading} />
        </details>
        <OrderLines b={builder} invalid={invalid}/>
        <Step index={7} label={t('Aprovação e execução','Approval and execution')}/>
        {!builder.amend&&<p className="text-sm text-muted">{t('Salve para revisar, aprovar e iniciar a execução na ordem.','Save to review, approve and start work on the order.')}</p>}
        {(invalid || stale) && (
          <p role="alert" className="text-sm text-bad">
            {stale
              ? t('A ordem ou a moeda mudou. Reabra para revisar.', 'Order or currency changed. Reopen to review.')
              : t(
                  'Confira o cliente, o texto, os itens e os descontos. Revise custos, materiais e autorizações.',
                  'Check customer, text, items and discounts. Review costs, materials and permissions.',
                )}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('Fechar', 'Close')}
          </Button>
          <Button type="submit" disabled={loading || saving || Boolean(stale)}>
            {builder.amend?t('Aprovar alteração','Approve change'):t('Salvar orçamento', 'Save quote')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function priorityName(value: WorkOrder['priority']) {
  return value === 'urgent' ? t('Urgente', 'Urgent') : value === 'high' ? t('Alta', 'High') : t('Normal', 'Normal')
}

export function WorkOrders() {
  const { data, moveWorkOrder, recordSale } = useStore()
  const { openProfileIntent, profileIntent, clearProfileIntent } = useNav()
  const network = useNetwork()
  const linkedOrder = profileIntent?.kind === 'service-quote' && profileIntent.appointmentId ?
    data.workOrders.find(o => o.environment === network && o.appointmentId === profileIntent.appointmentId && o.status !== 'canceled') : undefined
  useEffect(() => {
    if (profileIntent?.kind === 'service-quote') clearProfileIntent()
  }, [profileIntent, clearProfileIntent])
  const [editor, setEditor] = useState<{ environment: typeof network; order?: WorkOrder; quote?: Quote } | null>(() =>
    profileIntent?.kind === 'service-quote' && !linkedOrder ? {environment:network,quote:profileIntent} : null)
  const [confirm, setConfirm] = useState<{ order: WorkOrder; status: WorkOrderStatus; reopen?: boolean } | null>(null)
  const [billing, setBilling] = useState<WorkOrder | null>(null)
  const [plan,setPlan]=useState(emptyPlan)
  const [posting, setPosting] = useState(false)
  const [due, setDue] = useState('')
  const [reason, setReason] = useState('')
  const [search, setSearch] = useState(linkedOrder?.id ?? '')
  const orders = data.workOrders
    .filter(
      (order) =>
        order.environment === network &&
        folded([order.id, order.description, order.customerName, order.employeeName].join(' ')).includes(
          folded(search),
        ),
    )
    .slice()
    .reverse()

  const move = async (order: WorkOrder, status: WorkOrderStatus, note?: string) => {
    if (status==='canceled'&&order.costing?.rows.some(r=>r.actual&&(r.state==='draft'||r.state==='posted'))){
      toast.error(t('Descarte os rascunhos e resolva os custos confirmados antes de cancelar. Nenhum valor foi estornado.', 'Discard drafts and resolve posted costs before cancellation. No amount was reversed.'))
      return
    }
    if (!data.workOrders.includes(order) || !(await moveWorkOrder(order.id, status, note)))
      toast.error(t('A ordem já foi atualizada.', 'The work order has already been updated.'))
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <ServicesHeader
        section="work-orders"
        subtitle={t(
          'Prepare orçamentos, acompanhe a execução e cobre o valor aprovado no PDV.',
          'Prepare quotes, track work, and charge the approved amount in the POS.',
        )}
        action={
          <Button onClick={() => setEditor({ environment: network })}>
            <Plus size={16} />
            {t('Nova ordem de serviço', 'New work order')}
          </Button>
        }
      />
      <TCard className="p-4 sm:p-5">
        <Field
          label={t(
            'Buscar por ordem, cliente, descrição ou responsável',
            'Search by order, customer, description or employee',
          )}
        >
          <input type="search" value={search} className={inputCls} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        {!orders.length && (
          <Empty
            icon={<ClipboardList size={22} />}
            title={t('Nenhum orçamento ou ordem', 'No quotes or work orders')}
          />
        )}
        <ul className="divide-y divide-line">
          {orders.map((order) => {
            const {sale,state}=orderBalance(data,order)
            const label=statusLabel(order.status)
            const ready=validPurposes(order.items,true)
            const pending=!!order.noCharge&&order.items.some(i=>i.productId&&pendingWarranty(order,i)>0)
            const amounts = quotation(order.items, order.currency, order.total)
            const reopen = reopenStatus(order)
            return (
              <li key={order.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-words">
                    <h2 className="font-semibold">{order.customerName}</h2>
                    <p className="text-xs text-muted">
                      OS-{order.id.slice(-8)} · {t('Criada em','Created')} {fmtDate(order.date)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                  <Badge tone={order.status === 'completed' ? 'ok' : 'neutral'}>{label}</Badge>
                  <Badge tone={state==='paid'?'ok':state==='unbilled'?'neutral':state==='review'?'warn':'accent'}>{order.noCharge?t('Sem cobrança','No charge'):billingLabel(state)}</Badge>
                  </div>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm text-muted">{order.description}</p>
                <p className="text-sm">
                  {[
                    order.priority && priorityName(order.priority),
                    order.employeeName,
                    order.scheduled && t('Agendamento anterior', 'Legacy schedule')+' '+fmtDate(order.scheduled),
                    order.durationMinutes && order.durationMinutes + ' min',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold text-sky">
                    {t('Itens e histórico', 'Items and history')} · {formatCurrency(order.total, order.currency)}
                  </summary>
                  <ul className="space-y-1 pt-2">
                    {order.items.map((item, index) => (
                      <li key={item.use?.id??orderItemKey(item)}>
                        <strong>{item.name}</strong> · {item.qty} × {formatCurrency(item.price, order.currency)}
                        {amounts ? <span className="mt-0.5 block text-xs text-muted">
                          {t('Valor bruto','Gross quotation')} {formatMinorCurrency(amounts.grossLines[index],order.currency)} ·{' '}
                          {t('Desconto','Discount')} {formatMinorCurrency(amounts.grossLines[index]-amounts.netLines[index],order.currency)} ·{' '}
                          {t('Líquido','Net')} {formatMinorCurrency(amounts.netLines[index],order.currency)}
                        </span> : <span> · {t('Detalhamento indisponível','Breakdown unavailable')}</span>}
                        <LinePurpose item={item} items={order.items}/>
                        {item.description && <p className="text-xs text-muted">{item.description}</p>}
                      </li>
                    ))}
                  </ul>
                  <QuoteHistory order={order}/>
                  <div className="mt-2 space-y-2 break-words text-sm">
                    <p className="text-xs text-muted">OS-{order.id}</p>
                    {order.instructions && (
                      <p>
                        <strong>{t('Instruções do cliente', 'Customer instructions')}</strong> · {order.instructions}
                      </p>
                    )}
                    {order.internalNotes && (
                      <p>
                        <strong>{t('Notas internas', 'Internal notes')}</strong> · {order.internalNotes}
                      </p>
                    )}
                    <WorkFiles files={order.attachments ?? []} />
                    {order.history?.map((h, i) => (
                      <p className="text-xs text-muted" key={i}>
                        {new Date(h.at).toLocaleString(t('pt-BR', 'en-US'))} ·{' '}
                        {h.status === 'invoiced' ? t('Faturada', 'Invoiced') : statusLabel(h.status)} {h.reason}
                      </p>
                    ))}
                  </div>
                </details>
                <OrderUse order={order}/>
                <OrderPerformance order={order}/>
                {!order.noCharge&&<OrderBilling order={order}/>}
                {sale && <SaleDisclosure sale={sale} />}
                {sale&&!sale.canceledAt&&data.contacts.some(c=>c.environment===network&&c.id===order.customerId&&c.kind==='customer')&&
                  <Button small variant="ghost" onClick={()=>openProfileIntent({kind:'sale',customerId:order.customerId})}>
                   <Plus size={14}/>{t('Venda adicional no PDV','Separate POS sale')}
                  </Button>}
                <div className="flex flex-wrap gap-2">
                  {order.status === 'draft' && (
                    <>
                      <Button
                        small
                        variant="ghost"
                        disabled={order.currency !== data.settings.currency}
                        onClick={() => setEditor({ environment: network, order })}
                      >
                        {t('Editar', 'Edit')}
                      </Button>
                      {!ready&&<span className="text-sm text-warn">{t('Vincule as peças necessárias antes de aprovar.','Link required parts before approval.')}</span>}
                      <Button small disabled={!ready} onClick={() => setConfirm({ order, status: 'approved' })}>
                        {t('Registrar aprovação', 'Record approval')}
                      </Button>
                    </>
                  )}
                  {canAmend(order)&&state==='unbilled'&&order.currency===data.settings.currency&&!order.costing?.rows.some(r=>r.actual&&['draft','posted'].includes(r.state))&&
                    <Button small variant="ghost" onClick={()=>setEditor({environment:network,order})}>{t('Alterar orçamento','Amend quote')}</Button>}
                  {order.status === 'approved' && (
                    <Button small onClick={uiAction(() => move(order, 'in_progress'))}>
                      {t('Iniciar execução', 'Start work')}
                    </Button>
                  )}
                  {order.status === 'in_progress' && (
                    <Button small disabled={pending} onClick={uiAction(() => move(order, 'completed'))}>
                      {t('Concluir', 'Complete')}
                    </Button>
                  )}
                  {!order.saleId && !order.delivered && ['draft', 'approved', 'in_progress', 'completed'].includes(order.status) && (
                    <Button
                      small
                      variant="ghost"
                      onClick={() => {
                        setReason('')
                        setConfirm({ order, status: 'canceled' })
                      }}
                    >
                      {t('Cancelar', 'Cancel')}
                    </Button>
                  )}
                  {reopen && !order.delivered && (
                    <Button
                      small
                      variant="ghost"
                      onClick={() => {
                        setReason('')
                        setConfirm({ order, status: reopen, reopen: true })
                      }}
                    >
                      {t('Reabrir', 'Reopen')}
                    </Button>
                  )}
                  {order.status === 'completed' &&
                    !order.noCharge && state==='unbilled' && !potentialSales(data,order).length &&
                    (order.currency === data.settings.currency ? (
                      <>
                        <Button
                          small
                          onClick={() => {
                            setPlan(emptyPlan())
                            setDue(addDays(today(), 30))
                            setBilling(order)
                          }}
                        >
                          {t('Faturar a prazo', 'Invoice on credit')}
                        </Button>
                        <Button
                          variant="subtle"
                          small
                          onClick={() => openProfileIntent({ kind: 'work-order', workOrderId: order.id })}
                        >
                          {t('Cobrar no PDV', 'Charge in POS')}
                        </Button>
                      </>
                    ) : (
                      <span className="text-sm text-warn">
                        {t('A moeda da ordem difere da moeda do PDV.', 'The work order and POS currencies differ.')}
                      </span>
                    ))}
                </div>
              </li>
            )
          })}
        </ul>
      </TCard>
      {editor?.environment === network && <WorkOrderEditor order={editor.order} quote={editor.quote} onClose={() => setEditor(null)} />}
      {billing?.environment === network && (
        <Modal open title={t('Faturar a prazo', 'Invoice on credit')} onClose={() => setBilling(null)}>
          <form
            className="space-y-4"
            onSubmit={uiAction(async (e) => {
              e.preventDefault()
              if (posting) return
              setPosting(true)
              try {
                if (!data.workOrders.includes(billing) || !data.ledger.flags.adapters.sales) {
                  toast.error(
                    t(
                      'Revise a ordem e a integração contábil de vendas.',
                      'Review order and sales accounting integration.',
                    ),
                  )
                  return
                }
                const terms=orderTerms(billing,plan,due)
                if(!terms)return
                const res = await recordSale({
                  terms,
                  customerId: billing.customerId,
                  method: 'prazo',
                  workOrderId: billing.id,
                  dueDate: due,
                  items: billing.items,
                  intentId: 'work-order:' + billing.id,
                })
                if(!res.ok)toast.error(t('Revise o título, o saldo e o período contábil.', 'Review the receivable, balance and accounting period.'))
                if (res.ok) {
                  setBilling(null)
                  toast.success(
                    t(
                      'Venda a prazo registrada. Consulte Contas a receber.',
                      'Credit sale recorded. See accounts receivable.',
                    ),
                  )
                }
              } finally {
                setPosting(false)
              }
            })}
          >
            <p className="font-semibold">
              {billing.customerName} · {formatCurrency(billing.total, billing.currency)}
            </p>
            <QuoteBreakdown order={billing}/>
            <ul className="text-sm">
              {billing.items.map((i) => (
                <li className="break-words" key={i.use?.id??orderItemKey(i)}>
                  {i.qty} × {i.name} · {formatCurrency(i.price, billing.currency)}{' '}
                  {i.discount ? ' − ' + formatCurrency(i.discount, billing.currency) : ''}
                  <LinePurpose item={i} items={billing.items}/>
                </li>
              ))}
            </ul>
            <BillingFields order={billing} plan={plan} change={setPlan} due={due} setDue={setDue}/>
            <p className="text-sm text-muted">{t('Cria a venda, o título e as saídas de estoque. Apenas os valores informados como recebidos serão baixados. Sem emissão fiscal.', 'Records a sale, a receivable and stock issues. Only confirmed receipts reduce the balance. No tax invoice.')}</p>
            <Button type="submit" disabled={posting || !orderTerms(billing,plan,due)}>
              {t('Confirmar faturamento', 'Confirm invoice')}
            </Button>
          </form>
        </Modal>
      )}
      {confirm?.order.environment === network && (
        <Modal
          open
          title={
            confirm.reopen
              ? t('Reabrir ordem?', 'Reopen order?')
              : confirm.status === 'approved'
                ? t('Confirmar aprovação?', 'Confirm approval?')
                : t('Confirmar cancelamento?', 'Confirm cancellation?')
          }
          onClose={() => setConfirm(null)}
        >
          <p className="text-sm text-muted">
            {confirm.order.customerName} · {formatCurrency(confirm.order.total, confirm.order.currency)}
          </p>
          {confirm.status === 'approved' && (
            <>
              <ApprovalReview data={data} order={confirm.order} />
              <QuoteBreakdown order={confirm.order} />
              {confirm.order.status === 'draft' && (
                <Button
                  small
                  variant="ghost"
                  onClick={() => {
                    setEditor({ environment: network, order: confirm.order })
                    setConfirm(null)
                  }}
                >
                  {t('Editar itens antes de aprovar', 'Edit items before approval')}
                </Button>
              )}
            </>
          )}
          {confirm.status === 'canceled' && !!confirm.order.advances?.length && (
            <p className="mt-2 text-sm text-warn">{t('O sinal ficará registrado como obrigação para revisão. Cancelar a ordem não devolve dinheiro.', 'The deposit remains a liability for review. Canceling the order does not refund money.')}</p>
          )}
          {(confirm.reopen || confirm.status === 'canceled') && (
            <Field label={t('Motivo', 'Reason')} required>
              <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={400} />
            </Field>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t('Voltar', 'Back')}
            </Button>
            <Button
              disabled={(confirm.reopen || confirm.status === 'canceled') && !reason.trim()}
              onClick={uiAction(async () => {
                await move(
                  confirm.order,
                  confirm.status,
                  confirm.reopen || confirm.status === 'canceled' ? reason : undefined,
                )
                setConfirm(null)
              })}
            >
              {t('Confirmar', 'Confirm')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
