import {allocationCosts} from '@/lib/order-builder'
import {LinePurpose} from './MaterialRoles'
import { useState } from 'react'
import { fmtDate, formatCurrency, formatMinorCurrency, num } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNav } from '@/lib/nav'
import { draftStock, materialBill, stockDecision, type SoldPart } from '@/lib/service-stock'
import type { servicePerformance } from '@/lib/service-profit'
import type { ServiceCost } from '@/lib/service-costs'
import type { AppData, WorkOrder } from '@/lib/types'
import { uiAction } from '@/lib/ui-action'
import { Badge, Button, Field, inputCls } from './ui'
import type { Commit } from './WorkPlan'

type Performance = ReturnType<typeof servicePerformance>
const pending = () => t('Custo pendente', 'Cost pending')

export function StockPreview({
  data,
  order,
  day,
}: {
  data: AppData
  order: Parameters<typeof draftStock>[1]
  day: string
}) {
  const quote = draftStock(data, order, day)
  if (!quote.lines.length) return null
  return (
    <div data-testid="stock-preview" className="space-y-1 rounded-xl bg-fill/5 p-3 text-xs" aria-live="polite">
      <p className="font-semibold">
        {t('Custo estimado dos produtos', 'Estimated inventory cost')} ·{' '}
        {quote.total === null ? pending() : formatMinorCurrency(quote.total, order.currency)}
      </p>
      {quote.lines.map((l, k) => (
        <p key={k} className="break-words text-muted">
          {order.items.find((i) => i.productId === l.productId)?.name} · {num(l.qty)} ×{' '}
          {l.unit === null ? pending() : formatCurrency(l.unit, order.currency, 20)}
        </p>
      ))}
      {t(
        'A aprovação fixa a estimativa. A venda registra a saída.',
        'Approval locks the estimate. The sale records the stock issue.',
      )}
    </div>
  )
}

export function StockTrace({ p, order, links = false }: { p: Performance; order: WorkOrder; links?: boolean }) {
  const { focusLedger } = useNav()
  const forecast=allocationCosts(order.items,p.stockEstimate?.lines??[])
  const actual=allocationCosts(order.items,p.sold?.lines??[])
  if (!p.hasProducts) return null
  const money = (v: bigint | null) => (v === null ? pending() : formatMinorCurrency(v, order.currency))
  if(p.warranty&&p.intact)for(const item of order.items){
    if(!item.use)continue
    const usage=order.costing?.rows.filter(r=>r.warrantyLine===item.use!.id&&r.state==='posted'&&r.currency===order.currency)
    if(usage?.length)actual.set(item,usage.reduce((s,r)=>s+BigInt(r.amountMinor),0n))
  }
  return (
    <div className="min-w-0 space-y-2 break-words text-xs" data-testid="stock-trace">
      {p.stockEstimate?.lines.map((q) => {
        const sale = p.sold?.lines.find((v) => v.productId === q.productId)
        const name = order.items.find((i) => i.productId === q.productId)?.name
        return (
          <div key={q.productId} className="space-y-1.5 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong>{name}</strong>
              <Badge tone="neutral">
                {sale
                  ? t('Consumo de estoque · automático', 'Inventory consumption · automatic')
                  : t('Produto da OS', 'Order product')}
              </Badge>
            </div>
            {order.items.filter(i=>i.productId===q.productId&&i.use).map(i=><div key={i.use!.id}>
             <LinePurpose item={i} items={order.items}/>
             {i.qty} × {i.name} · {t('Previsto','Planned')} {money(forecast.get(i)??null)} · {t('Realizado','Actual')} {money(actual.get(i)??null)}
             {!order.saleId&&!p.warranty&&order.status!=='canceled'&&<p>{t('Saída no faturamento','Stock issue on invoicing')}</p>}
            </div>)}
            <div className="flex flex-wrap justify-between gap-1 text-muted">
              <span>
                {t('Estimativa', 'Estimate')} · {num(q.qty)}
                {q.unit !== null && ' × ' + formatCurrency(q.unit, order.currency, 20)}
              </span>
              <span className="num">{money(q.amount)}</span>
            </div>
            {sale ? (
              <>
                <div className="flex flex-wrap justify-between gap-1 font-medium">
                  <span>
                    {t('CMV realizado', 'Actual COGS')} · {num(sale.qty)} ×{' '}
                    {formatCurrency(sale.unit, order.currency, 20)}
                  </span>
                  <span className="num">{money(sale.amount)}</span>
                </div>
                <details className="space-y-1 break-all">
                  <summary className="cursor-pointer py-1 font-semibold text-sky">
                    {t('Venda e saída de estoque', 'Sale and stock issue')} · {sale.saleId}
                  </summary>
                  <p>
                    {t('Produto', 'Product')} · {sale.productId}
                  </p>
                  <p>
                    {t('Saída', 'Stock out')} · {sale.moveId} · {fmtDate(sale.date)} · {num(sale.qty)}
                  </p>
                  <p>
                    {t('Evento', 'Event')} · {sale.eventId} · {t('Diário', 'Journal')} · {sale.journalId}
                  </p>
                  {sale.fxId && (
                    <p>
                      {t('Câmbio do custo', 'Cost FX')} · {sale.fxId}
                    </p>
                  )}
                  {links && (
                    <Button small variant="subtle" onClick={() => focusLedger(sale.journalId)}>
                      {t('Ver lançamento', 'View journal')} · {sale.journalId}
                    </Button>
                  )}
                </details>
              </>
            ) : (
              order.saleId && (
                <p className="text-warn">
                  {t(
                    'CMV pendente de conferência. Confira venda, saída e diário.',
                    'COGS pending verification. Check the sale, stock issue and journal.',
                  )}
                </p>
              )
            )}
          </div>
        )
      })}
    </div>
  )
}

// This review affects only analytical attribution. No payment or journal action.
export function CompareMaterial({
  row,
  order,
  parts,
  busy,
  submit,
}: {
  row: ServiceCost
  order: WorkOrder
  parts: SoldPart[]
  busy: boolean
  submit: Commit
}) {
  const [move, setMove] = useState('')
  const [reason, note] = useState('')
  const [choice, decide] = useState<'included' | 'separate'>()
  if (!parts.length || !materialBill(row) || row.state !== 'posted') return null
  const previous = stockDecision(order, row.id)
  const selected = parts.find((i) => i.moveId === move)
  const same = selected && row.currency === order.currency && String(selected.amount) === row.amountMinor
  return (
    <details className="my-2 space-y-2 text-xs">
      <summary className="cursor-pointer py-1 font-medium text-sky">
        {previous?.choice === 'included'
          ? t('Já incluído no CMV · conferir vínculo', 'Already included in COGS · review link')
          : previous
            ? t('Custo independente · conferir vínculo', 'Independent cost · review link')
            : t('Conferir com o CMV do produto', 'Reconcile with product COGS')}
      </summary>
      <p>
        {t(
          'Compare os documentos. Somente o resultado da OS muda. O diário, a conta e as baixas permanecem intactos.',
          'Compare the documents. Only work order profitability changes. The journal, bill and settlements stay intact.',
        )}
      </p>
      {previous && (
        <p>
          {t('Saída vinculada', 'Linked issue')} · {previous.moveId} · {previous.journalId}
        </p>
      )}
      <Field label={t('Saída da venda', 'Sale stock issue')}>
        <select
          className={inputCls}
          value={move}
          onChange={(e) => {
            setMove(e.target.value)
            decide(undefined)
          }}
        >
          <option value="">—</option>
          {parts.map((i) => (
            <option key={i.moveId} value={i.moveId}>
              {i.name} · {formatMinorCurrency(i.amount, order.currency)} · {i.moveId}
            </option>
          ))}
        </select>
      </Field>
      {!!selected && (
        <>
          <Field label={t('Relação com o CMV', 'COGS relationship')}>
            <select
              className={inputCls}
              value={choice ?? ''}
              onChange={(e) =>
                decide(
                  e.target.value === 'included' ? 'included' : e.target.value === 'separate' ? 'separate' : undefined,
                )
              }
            >
              <option value="">—</option>
              {same && (
                <option value="included">
                  {t('Mesmo custo integral · contar uma vez', 'Same full cost · count once')}
                </option>
              )}
              <option value="separate">{t('Despesa independente', 'Independent expense')}</option>
            </select>
          </Field>
          {!same && (
            <p>
              {t(
                'Os valores ou moedas diferem. Confira a origem antes de tratar como despesa independente.',
                'Amounts or currencies differ. Check the source before marking it as independent.',
              )}
            </p>
          )}
          <Field label={t('Documento e justificativa', 'Document and reason')}>
            <input className={inputCls} value={reason} maxLength={400} onChange={(e) => note(e.target.value)} />
          </Field>
          <Button
            small
            variant="subtle"
            type="button"
            disabled={busy || !choice || reason.trim().length < 3}
            onClick={uiAction(async () => {
              if (
                choice &&
                (await submit({ kind: 'reconcileStock', id: row.id, moveId: move, choice, note: reason }))
              ) {
                note('')
                setMove('')
                decide(undefined)
              }
            })}
          >
            {t('Registrar conferência', 'Record review')}
          </Button>
        </>
      )}
    </details>
  )
}
