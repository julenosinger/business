import { StockPreview } from '@/components/StockCost'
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
import { ClipboardList, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ServicesHeader } from '@/components/ServicesHeader'
import { TCard } from '@/components/ds/Panel'
import { Badge, Button, Empty, Field, Modal, inputCls, textareaCls } from '@/components/ui'
import { fmtDate, formatCurrency, formatMinorCurrency, today, addDays } from '@/lib/format'
import { t } from '@/lib/i18n'
import { catalogPrice } from '@/lib/service-pricing'
import { useNav, type ProfileIntent } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { saleBreakdown, exactAmount } from '@/lib/sale-pricing'
import { contactsForEnvironment, productsForEnvironment } from '@/lib/selectors'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { SaleItemReference, WorkOrder, WorkOrderStatus, WorkOrderInput } from '@/lib/types'
import { orderItemKey, reopenStatus } from '@/lib/work-orders'

const statusLabel = (status: WorkOrderStatus) =>
  ({
    draft: t('Orçamento', 'Quote'),
    approved: t('Aprovada', 'Approved'),
    in_progress: t('Em execução', 'In progress'),
    completed: t('Concluída', 'Completed'),
    canceled: t('Cancelada', 'Canceled'),
  })[status]

interface DraftLine {
  id: string
  item: string
  qty: string
  price: string
  discount: string
}

const blankLine = (): DraftLine => ({ id: crypto.randomUUID(), item: '', qty: '1', price: '', discount: '' })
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
  const catalog = [
    ...data.services
      .filter((s) => s.environment === network && s.active && (!s.currency || s.currency === currency))
      .map((s) => ({
        name: s.name,
        price: s.price,
        service: s,
        minutes: s.durationMinutes,
        ref: { serviceId: s.id } satisfies SaleItemReference,
      })),
    ...productsForEnvironment(data, network).map((p) => ({
      name: p.name,
      price: p.price,
      service: undefined,
      minutes: undefined,
      ref: { productId: p.id } satisfies SaleItemReference,
    })),
  ]
  const [lines, setLines] = useState<DraftLine[]>(
    () =>
      order?.items.map((item) => ({
        id: crypto.randomUUID(),
        item: orderItemKey(item),
        qty: String(item.qty),
        price: String(item.price),
        discount: item.discount?.toString() ?? '',
      })) ?? [seed ? {...blankLine(),item:orderItemKey({serviceId:seed.id}),price:seed.price?.toString() ?? ''} : blankLine()],
  )
  const itemFor = (key: string) => catalog.find((item) => orderItemKey(item.ref) === key)
  const change = (id: string, patch: Partial<DraftLine>) =>
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)))
  const items: WorkOrderInput['items'] = lines.flatMap((line) => {
    const item = itemFor(line.item)
    return item
      ? [
          {
            ...item.ref,
            name: item.name,
            qty: Number(line.qty),
            price: exactAmount(line.price, currency),
            discount: line.discount.trim() ? exactAmount(line.discount, currency) : 0,
          },
        ]
      : []
  })
  const validQuote = (line: DraftLine) => {
    const s = itemFor(line.item)?.service
    if (!s || !s.pricing || s.pricing === 'fixed') return true
    const price = exactAmount(line.price, currency)
    return price > 0 && (s.pricing !== 'starting' || (s.price !== undefined && price >= s.price))
  }
  const complete = lines.every(validQuote) && items.length === lines.length && items.every((i) => Number.isSafeInteger(i.qty) && i.qty > 0)
  const amounts = complete ? saleBreakdown(items, currency) : null
  const minutes = lines.reduce((n, l) => n + (itemFor(l.item)?.minutes ?? 0) * Number(l.qty), 0)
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
              amounts.total > 0 &&
              (await saveWorkOrder(
                {
                  requestId,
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
            <h3 className="font-semibold">{t('Cliente', 'Customer')}</h3>
            <Button type="button" variant="ghost" small onClick={() => setCreating(true)}>
              <Plus size={15} />
              {t('Novo cliente', 'New customer')}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Buscar por nome, documento ou contato', 'Search by name, ID or contact')}>
              <input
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
                name="customer"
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
        <section className="space-y-3 border-t border-line pt-4">
          <h3 className="font-semibold">
            {t('Serviços e produtos', 'Services and products')} · {currency}
          </h3>
          {lines.map((line, index) => {
            const service = itemFor(line.item)?.service
            const negotiated = service?.pricing === 'quote' || service?.pricing === 'starting'
            const priceError = !validQuote(line) && (invalid || Boolean(line.price))
            const subtotal =
              line.item && itemFor(line.item) && Number.isSafeInteger(Number(line.qty)) && Number(line.qty) > 0
                ? saleBreakdown(
                    [
                      {
                        qty: Number(line.qty),
                        price: exactAmount(line.price, currency),
                        discount: line.discount.trim() ? exactAmount(line.discount, currency) : 0,
                      },
                    ],
                    currency,
                  )
                : null
            return (
              <fieldset key={line.id} className="space-y-2 rounded-xl border border-line bg-fill/[0.03] p-3">
                <legend className="sr-only">
                  {t('Item', 'Item')} {index + 1}
                </legend>
                <div className="flex items-end gap-2">
                  <label className="block min-w-0 flex-1">
                    <span className="label mb-1.5 block">{t('Serviço ou produto', 'Service or product')}</span>
                    <select
                      className={inputCls}
                      required
                      value={line.item}
                      name="item"
                      onChange={(e) => {
                        const item = itemFor(e.target.value)
                        change(line.id, { item: e.target.value, price: item?.price?.toString() ?? '', discount: '' })
                      }}
                    >
                      <option value="">{t('Selecione um item', 'Choose an item')}</option>
                      {catalog.map((item) => (
                        <option
                          key={orderItemKey(item.ref)}
                          value={orderItemKey(item.ref)}
                          disabled={lines.some((l) => l.id !== line.id && l.item === orderItemKey(item.ref))}
                        >
                          {'serviceId' in item.ref ? t('Serviço', 'Service') : t('Produto', 'Product')} · {item.name}
                          {item.service?.pricing && item.service.pricing !== 'fixed' && ' · ' + catalogPrice(item.service, currency)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {lines.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={t('Remover item', 'Remove item')}
                      onClick={() => setLines((ls) => ls.filter((l) => l.id !== line.id))}
                    >
                      <Trash2 size={16} />
                    </Button>
                  )}
                </div>
                {service && negotiated && (
                  <p id={'price-' + line.id} role={priceError ? 'alert' : undefined}
                     className={priceError ? 'text-sm text-bad' : 'text-sm text-muted'}>
                    {service.pricing === 'quote'
                      ? t('Sob orçamento. Informe o preço unitário combinado, maior que zero.', 'By quotation. Enter the agreed positive unit price.')
                      : catalogPrice(service,currency) + t(' por unidade. Registre reduções em Desconto.', ' per unit. Record reductions under Discount.')}
                  </p>
                )}
                <div className="grid grid-cols-[0.65fr_1fr_1fr] gap-2">
                  <Field label={t('Qtd.', 'Qty')}>
                    <input
                      className={inputCls}
                      name="qty"
                      required
                      type="number"
                      min={1}
                      step={1}
                      value={line.qty}
                      onChange={(e) => change(line.id, { qty: e.target.value })}
                    />
                  </Field>
                  <Field label={t('Unitário', 'Unit price')}>
                    <input
                      className={inputCls}
                      name="price"
                      aria-describedby={negotiated ? 'price-' + line.id : undefined}
                      aria-invalid={priceError}
                      placeholder={negotiated ? currency : undefined}
                      required
                      inputMode="decimal"
                      value={line.price}
                      onChange={(e) => change(line.id, { price: e.target.value })}
                    />
                  </Field>
                  <Field label={t('Desconto', 'Discount')}>
                    <input
                      className={inputCls}
                      name="discount"
                      inputMode="decimal"
                      placeholder="0"
                      value={line.discount}
                      onChange={(e) => change(line.id, { discount: e.target.value })}
                    />
                  </Field>
                </div>
                <p className="text-right text-xs text-muted">
                  {t('Total do item', 'Line total')} ·{' '}
                  {subtotal ? formatMinorCurrency(subtotal.subtotals[0], currency) : '—'}
                </p>
              </fieldset>
            )
          })}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              small
              variant="subtle"
              onClick={() => setLines((current) => [...current, blankLine()])}
            >
              <Plus size={16} />
              {t('Adicionar item', 'Add item')}
            </Button>
            <strong aria-live="polite">
              {t('Total líquido', 'Net total')} · {amounts ? formatCurrency(amounts.total, currency) : '—'}
            </strong>
          </div>
          {complete && <StockPreview data={data} day={today()} order={{items,environment:network,currency}}/>}
          {amounts && <QuoteBreakdown order={{items,currency,total:amounts.total,status:'draft'}} showNet={false}/>}
          <p className="text-xs text-muted">
            {t(
              'Desconto por linha. Os produtos vendidos saem do estoque ao faturar.',
              'Fixed discount per line. Sold goods leave stock on invoicing.',
            )}
          </p>
        </section>
        <section className="space-y-3 border-t border-line pt-4">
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
        </section>
        {(invalid || stale) && (
          <p role="alert" className="text-sm text-bad">
            {stale
              ? t('A ordem ou a moeda mudou. Reabra para revisar.', 'Order or currency changed. Reopen to review.')
              : t(
                  'Confira o cliente, o texto, os itens e os descontos. O total deve ser positivo.',
                  'Check customer, text, items and discounts. Total must be positive.',
                )}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('Fechar', 'Close')}
          </Button>
          <Button type="submit" disabled={loading || saving || Boolean(stale)}>
            {t('Salvar orçamento', 'Save quote')}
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
                  <Badge tone={state==='paid'?'ok':state==='unbilled'?'neutral':state==='review'?'warn':'accent'}>{billingLabel(state)}</Badge>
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
                      <li key={orderItemKey(item)}>
                        <strong>{item.name}</strong> · {item.qty} × {formatCurrency(item.price, order.currency)}
                        {amounts ? <span className="mt-0.5 block text-xs text-muted">
                          {t('Valor bruto','Gross quotation')} {formatMinorCurrency(amounts.grossLines[index],order.currency)} ·{' '}
                          {t('Desconto','Discount')} {formatMinorCurrency(amounts.grossLines[index]-amounts.netLines[index],order.currency)} ·{' '}
                          {t('Líquido','Net')} {formatMinorCurrency(amounts.netLines[index],order.currency)}
                        </span> : <span> · {t('Detalhamento indisponível','Breakdown unavailable')}</span>}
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
                <OrderPerformance order={order}/>
                <OrderBilling order={order}/>
                {sale && <SaleDisclosure sale={sale} />}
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
                      <Button small onClick={() => setConfirm({ order, status: 'approved' })}>
                        {t('Registrar aprovação', 'Record approval')}
                      </Button>
                    </>
                  )}
                  {order.status === 'approved' && (
                    <Button small onClick={uiAction(() => move(order, 'in_progress'))}>
                      {t('Iniciar execução', 'Start work')}
                    </Button>
                  )}
                  {order.status === 'in_progress' && (
                    <Button small onClick={uiAction(() => move(order, 'completed'))}>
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
                    state==='unbilled' && !potentialSales(data,order).length &&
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
                <li className="break-words" key={orderItemKey(i)}>
                  {i.qty} × {i.name} · {formatCurrency(i.price, billing.currency)}{' '}
                  {i.discount ? ' − ' + formatCurrency(i.discount, billing.currency) : ''}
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
          {confirm.status === 'approved' && <QuoteBreakdown order={confirm.order}/>}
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
