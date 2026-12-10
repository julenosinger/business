import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { ClipboardList, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ServicesHeader } from '@/components/ServicesHeader'
import { TCard } from '@/components/ds/Panel'
import { Badge, Button, Empty, Field, Modal, inputCls } from '@/components/ui'
import { fmtDate, formatCurrency, formatMinorCurrency, parseNum } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNav } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { saleBreakdown } from '@/lib/sale-pricing'
import { contactsForEnvironment, productsForEnvironment } from '@/lib/selectors'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { SaleItemReference, WorkOrder, WorkOrderStatus } from '@/lib/types'
import { orderItemKey } from '@/lib/work-orders'

const statusLabel = (status: WorkOrderStatus) => ({
  draft: t('Orçamento', 'Quote'),
  approved: t('Aberta', 'Open'),
  in_progress: t('Em execução', 'In progress'),
  completed: t('Concluída', 'Completed'),
  canceled: t('Cancelada', 'Canceled'),
})[status]

interface DraftLine { id: string; item: string; qty: string; price: string }

const blankLine = (): DraftLine => ({ id: crypto.randomUUID(), item: '', qty: '1', price: '' })

function WorkOrderEditor({ order, onClose }: { order?: WorkOrder; onClose: () => void }) {
  const { data, saveWorkOrder } = useStore()
  const network = useNetwork()
  const currency = data.settings.currency
  const customers = contactsForEnvironment(data, network).filter(item => item.kind === 'customer')
  const catalog = [
    ...data.services.filter(item => item.environment === network && item.active).map(item => ({
      name: item.name, price: item.price, ref: { serviceId: item.id } satisfies SaleItemReference,
    })),
    ...productsForEnvironment(data, network).map(item => ({
      name: item.name, price: item.price, ref: { productId: item.id } satisfies SaleItemReference,
    })),
  ]
  const [lines, setLines] = useState<DraftLine[]>(() => order?.items.map(item => ({
    id: crypto.randomUUID(), item: orderItemKey(item), qty: String(item.qty), price: String(item.price),
  })) ?? [blankLine()])
  const [invalid, setInvalid] = useState(false)
  const itemFor = (key: string) => catalog.find(item => orderItemKey(item.ref) === key)
  const change = (id: string, patch: Partial<DraftLine>) =>
    setLines(current => current.map(line => line.id === id ? { ...line, ...patch } : line))
  const items = lines.flatMap(line => {
    const item = itemFor(line.item)
    return item ? [{ ...item.ref, name: item.name, qty: parseNum(line.qty), price: parseNum(line.price) }] : []
  })
  const amounts = items.length === lines.length ? saleBreakdown(items, currency) : null

  return <Modal open size="form" title={order ? t('Editar orçamento', 'Edit quote') : t('Novo orçamento', 'New quote')} onClose={onClose}>
    <form className="space-y-4" onSubmit={uiAction(async event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const customerId = data.get('customer')
      const description = data.get('description')
      if (typeof customerId === 'string' && typeof description === 'string' && amounts &&
          (await saveWorkOrder({ customerId, description, items }, order?.id))) onClose()
      else setInvalid(true)
    })}>
      <Field label={t('Cliente', 'Customer')}>
        <select className={inputCls} name="customer" required defaultValue={order?.customerId ?? ''}>
          <option value="">{t('Selecione um cliente', 'Select a customer')}</option>
          {customers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <Field label={t('Trabalho a executar', 'Work description')}>
        <textarea className={inputCls} name="description" rows={3} required maxLength={1000} defaultValue={order?.description} />
      </Field>
      <div className="space-y-2">
        {lines.map(line => <div key={line.id} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
          <Field label={t('Serviço ou peça', 'Service or part')}>
            <select className={inputCls} required value={line.item} onChange={event => {
              const key = event.target.value
              const item = itemFor(key)
              change(line.id, { item: key, price: item ? String(item.price) : '' })
            }}>
              <option value="">{t('Selecione um item', 'Select an item')}</option>
              {line.item && !itemFor(line.item) && <option value={line.item} disabled>{t('Item indisponível', 'Unavailable item')}</option>}
              {catalog.map(item => <option key={orderItemKey(item.ref)} value={orderItemKey(item.ref)}>
                {'serviceId' in item.ref ? t('Serviço', 'Service') : t('Produto', 'Product')} · {item.name}
              </option>)}
            </select>
          </Field>
          <Field label={t('Quantidade', 'Quantity')}>
            <input className={inputCls} type="number" min={1} step={1} required value={line.qty} onChange={event => change(line.id, { qty: event.target.value })} />
          </Field>
          <Field label={t('Preço unitário', 'Unit price') + ' (' + currency + ')'}>
            <input className={inputCls} inputMode="decimal" required value={line.price} onChange={event => change(line.id, { price: event.target.value })} />
          </Field>
          <Button type="button" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(current => current.filter(row => row.id !== line.id))}
            aria-label={t('Remover item', 'Remove item')}><Trash2 size={16} /></Button>
        </div>)}
        <Button type="button" small variant="ghost" onClick={() => setLines(current => [...current, blankLine()])}><Plus size={16} />{t('Adicionar item', 'Add item')}</Button>
      </div>
      <p className="text-right font-semibold">{t('Total do orçamento', 'Quote total')} · {amounts ? formatCurrency(amounts.total, currency) : '—'}</p>
      {invalid && <p role="alert" className="text-sm text-bad">{t('Confira o cliente, a descrição e os itens. Lance cada serviço ou produto uma vez.', 'Check the customer, description, and items. List each service or product once.')}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>{t('Fechar', 'Close')}</Button>
        <Button type="submit">{t('Salvar orçamento', 'Save quote')}</Button>
      </div>
    </form>
  </Modal>
}

export function WorkOrders() {
  const { data, moveWorkOrder } = useStore()
  const { openProfileIntent } = useNav()
  const network = useNetwork()
  const [editor, setEditor] = useState<{ environment: typeof network; order?: WorkOrder } | null>(null)
  const [confirm, setConfirm] = useState<{ order: WorkOrder; status: 'approved' | 'canceled' } | null>(null)
  const orders = data.workOrders.filter(order => order.environment === network).slice().reverse()

  const move = async (order: WorkOrder, status: WorkOrderStatus) => {
    if (!(await moveWorkOrder(order.id, status))) toast.error(t('A ordem já foi atualizada.', 'The work order has already been updated.'))
  }

  return <div className="space-y-4 sm:space-y-5">
    <ServicesHeader section="work-orders" subtitle={t('Prepare orçamentos, acompanhe a execução e cobre o valor aprovado no PDV.', 'Prepare quotes, track work, and charge the approved amount in the POS.')}
      action={<Button onClick={() => setEditor({ environment: network })}><Plus size={16} />{t('Novo orçamento', 'New quote')}</Button>} />
    <TCard className="p-4 sm:p-5">
      {!orders.length && <Empty icon={<ClipboardList size={22} />} title={t('Nenhum orçamento ou ordem', 'No quotes or work orders')} />}
      <ul className="divide-y divide-line">
        {orders.map(order => {
          const sale = data.sales.find(row => row.id === order.saleId && row.environment === network)
          const label = order.saleId ? sale?.canceledAt ? t('Venda cancelada', 'Sale canceled') : t('Venda registrada', 'Sale recorded') : statusLabel(order.status)
          const amounts = saleBreakdown(order.items, order.currency)
          return <li key={order.id} className="space-y-2 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{order.customerName} · {fmtDate(order.date)}</h2>
              <Badge tone={order.status === 'completed' ? 'ok' : 'neutral'}>{label}</Badge>
            </div>
            <p className="whitespace-pre-wrap text-sm text-muted">{order.description}</p>
            <details className="text-sm">
              <summary className="cursor-pointer">{t('Itens', 'Items')} · {formatCurrency(order.total, order.currency)}</summary>
              <ul className="space-y-1 pt-2">
                {order.items.map((item, index) => <li key={orderItemKey(item)}>{item.qty} × {item.name} · {amounts ? formatMinorCurrency(amounts.subtotals[index], order.currency) : '—'}</li>)}
              </ul>
            </details>
            <div className="flex flex-wrap gap-2">
              {order.status === 'draft' && <>
                <Button small variant="ghost" disabled={order.currency !== data.settings.currency} onClick={() => setEditor({ environment: network, order })}>{t('Editar', 'Edit')}</Button>
                <Button small onClick={() => setConfirm({ order, status: 'approved' })}>{t('Registrar aprovação', 'Record approval')}</Button>
              </>}
              {order.status === 'approved' && <Button small onClick={uiAction(() => move(order, 'in_progress'))}>{t('Iniciar execução', 'Start work')}</Button>}
              {order.status === 'in_progress' && <Button small onClick={uiAction(() => move(order, 'completed'))}>{t('Concluir', 'Complete')}</Button>}
              {['draft', 'approved', 'in_progress'].includes(order.status) &&
                <Button small variant="ghost" onClick={() => setConfirm({ order, status: 'canceled' })}>{t('Cancelar', 'Cancel')}</Button>}
              {order.status === 'completed' && !order.saleId && (order.currency === data.settings.currency
                ? <Button small onClick={() => openProfileIntent({ kind: 'work-order', workOrderId: order.id })}>{t('Cobrar no PDV', 'Charge in POS')}</Button>
                : <span className="text-sm text-warn">{t('A moeda da ordem difere da moeda do PDV.', 'The work order and POS currencies differ.')}</span>)}
            </div>
          </li>
        })}
      </ul>
    </TCard>
    {editor?.environment === network && <WorkOrderEditor order={editor.order} onClose={() => setEditor(null)} />}
    {confirm?.order.environment === network && <Modal open title={confirm.status === 'approved' ? t('Confirmar aprovação?', 'Confirm approval?') : t('Confirmar cancelamento?', 'Confirm cancellation?')} onClose={() => setConfirm(null)}>
      <p className="text-sm text-muted">{confirm.order.customerName} · {formatCurrency(confirm.order.total, confirm.order.currency)}</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setConfirm(null)}>{t('Voltar', 'Back')}</Button>
        <Button onClick={uiAction(async () => { await move(confirm.order, confirm.status); setConfirm(null) })}>{t('Confirmar', 'Confirm')}</Button>
      </div>
    </Modal>}
  </div>
}
