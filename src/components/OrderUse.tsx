import { useState } from 'react'
import { toast } from 'sonner'
import { useCommittedStore } from '@/lib/committed-store'
import { t } from '@/lib/i18n'
import { formatCurrency, fmtDate } from '@/lib/format'
import { uiAction } from '@/lib/ui-action'
import type { WorkOrder, WorkOrderLine } from '@/lib/types'
import { pendingWarranty, progressOf } from '@/lib/order-builder'
import { issue } from './CostEditor'
import { LinePurpose } from './MaterialRoles'
import { Button, Field, inputCls } from './ui'

function RecordUnits({ o, item }: { o: WorkOrder; item: WorkOrderLine }) {
  const { data, manageOrder } = useCommittedStore()
  const [qty, set] = useState('')
  const [busy, lock] = useState(false)
  const [id] = useState(() => crypto.randomUUID())
  const n = Number(qty)
  const open = item.productId ? pendingWarranty(o, item) : item.qty - progressOf(o, item.serviceId!)
  const name = item.productId
    ? t('Confirmar saída', 'Confirm stock issue')
    : t('Registrar execução', 'Log progress')
  if (!open)
    return (
      <p className="text-xs text-ok">
        {item.name} · {item.qty}/{item.qty}
      </p>
    )
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={uiAction(async (e) => {
        e.preventDefault()
        if (busy || !Number.isSafeInteger(n) || n < 1 || n > open) return
        lock(true)
        try {
          const err = await manageOrder({
            orderId: o.id,
            orgId: data.ledger.orgId,
            currency: o.currency,
            revision: o.costing?.audit.length ?? 0,
            action: item.serviceId
              ? { kind: 'progress', serviceId: item.serviceId, completed: item.qty - open + n }
              : { kind: 'consume', line: item.use!.id, id, quantity: n },
          })
          if (err) toast.error(issue(err))
          else
            toast.success(
              item.productId ? t('Saída registrada.', 'Stock issued.') : t('Progresso salvo.', 'Progress saved.'),
            )
        } finally {
          lock(false)
        }
      })}
    >
      <div className="min-w-0 flex-1">
        <Field label={item.name + ' · ' + (item.qty - open) + '/' + item.qty}>
          <input
            required
            className={inputCls}
            type="number"
            placeholder={t('Quantidade', 'Quantity')}
            min={1}
            max={open}
            step="1"
            value={qty}
            onChange={(e) => set(e.target.value)}
          />
        </Field>
      </div>
      <Button small type="submit" variant="subtle" disabled={busy || !qty}>
        {name}
      </Button>
    </form>
  )
}
export function OrderUse({ order: o }: { order: WorkOrder }) {
  const { data } = useCommittedStore()
  const track =
    o.status === 'in_progress' &&
    !o.saleId &&
    (o.noCharge || o.items.some((i) => i.serviceId && i.qty > 1) || o.items.filter((i) => i.serviceId).length > 1)
  return (
    <>
      {o.noCharge && (
        <p className="text-sm text-muted">
          {t('Sem cobrança', 'No charge')} · {o.noCharge}
        </p>
      )}
      {o.items.map((i) => {
        const x = i.task
        if (!x || !(x.notes || x.finish || x.requirements || x.work || x.employeeId)) return null
        return (
          <details key={i.serviceId} className="break-words text-xs text-muted">
            <summary className="cursor-pointer text-sky">
              {i.name} · {t('Detalhes do serviço', 'Service details')}
            </summary>
            <p>
              {[
                x.work,
                x.requirements,
                x.notes,
                x.finish && fmtDate(x.finish),
                x.minutes && x.minutes + ' min',
                data.employees.find((e) => e.environment === o.environment && e.id === x.employeeId)?.name,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </details>
        )
      })}
      {o.amendments?.map((a, k) => (
        <details key={k} className="text-sm text-muted">
          <summary className="cursor-pointer text-sky">
            {t('Alteração aprovada', 'Approved amendment')} · {new Date(a.at).toLocaleString(t('pt-BR', 'en-US'))}
          </summary>
          <p>
            {a.reason} · {t('Total anterior', 'Previous total')} {formatCurrency(a.prior.total, o.currency)}
          </p>
          {a.prior.items.map((i, j) => (
            <div key={j}>
              {i.qty} × {i.name} · {formatCurrency(i.price, o.currency)}
              <LinePurpose item={i} items={a.prior.items} />
            </div>
          ))}
        </details>
      ))}
      {track && (
        <div className="space-y-2 rounded-xl border border-line p-3">
          <p className="text-xs text-muted">
            {t(
              'Registre as unidades executadas. Concluir confirma os serviços restantes.',
              'Record completed units. Complete confirms remaining services.',
            )}{' '}
            {o.noCharge &&
              t(
                'Confirme cada saída de estoque antes da conclusão.',
                'Confirm each stock issue before completion.',
              )}
          </p>
          {o.items
            .filter((i) => i.serviceId || (o.noCharge && i.use))
            .map((i) => (
              <RecordUnits
                o={o}
                item={i}
                key={
                  i.serviceId
                    ? i.serviceId + '-' + progressOf(o, i.serviceId)
                    : i.use!.id + '-' + o.costing?.audit.length
                }
              />
            ))}
        </div>
      )}
      {!!o.progressLog?.length && (
        <details className="text-xs text-muted">
          <summary>{t('Execução por serviço', 'Service progress')}</summary>
          {o.progressLog.map((l, k) => (
            <p key={k}>
              {o.items.find((i) => i.serviceId === l.serviceId)?.name} · {l.completed} ·{' '}
              {new Date(l.at).toLocaleString(t('pt-BR', 'en-US'))}
            </p>
          ))}
        </details>
      )}
      {o.saleId && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer text-sky">
            {t('Adicionais e devoluções', 'Add-ons and returns')}
          </summary>
          {t(
            'Para um novo produto, registre uma venda à parte no PDV com o mesmo cliente. Revise o lançamento original antes de estornar. Devoluções parciais e trocas exigem conciliação.',
            'For another product create a separate POS sale for this customer. Review the original entry before reversal. Partial returns and exchanges require reconciliation.',
          )}
        </details>
      )}
    </>
  )
}
