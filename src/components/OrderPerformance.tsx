import { DirectResult } from './DirectResult'
import {pendingWarranty} from '@/lib/order-builder'
import { CompareMaterial, StockTrace } from './StockCost'
import { FeeRecord, feeLabel } from './ServiceFee'
import { approvedEstimate, quantityLabel, realization, startRealization } from '@/lib/service-realization'
import { marginBps } from '@/lib/service-profit'
import { ExpenseHistory } from './ExpensePayment'
import { WorkFiles } from './WorkFiles'
import { useState } from 'react'
import { toast } from 'sonner'
import { Calculator, Plus } from 'lucide-react'
import { fmtDate, formatMinorCurrency, today } from '@/lib/format'
import { useCommittedStore } from '@/lib/committed-store'
import { locale, t } from '@/lib/i18n'
import type { WorkOrder, CurrencyCode } from '@/lib/types'
import { useNav } from '@/lib/nav'
import { uiAction } from '@/lib/ui-action'
import type { CostAction, CostDraft, ServiceCost } from '@/lib/service-costs'
import { expenseStatus, servicePerformance } from '@/lib/service-profit'
import { Badge, Button, Field, Modal, inputCls } from './ui'
import { categoryName, CostEditor, issue, sourceName } from './CostEditor'
import { Delivery, type Commit } from './WorkPlan'

export const valueOf = (n: bigint | null, c: CurrencyCode) => (n === null ? '—' : formatMinorCurrency(n, c))
export function percent(bps: bigint | null, delta = false) {
  if (bps === null) return '—'
  const abs = bps < 0n ? -bps : bps
  const digits = (abs % 100n).toString().padStart(2, '0').replace(/0+$/, '')
  return (
    (bps < 0n ? '−' : '') +
    String(abs / 100n) +
    (digits ? (locale().startsWith('pt') ? ',' : '.') + digits : '') +
    (delta ? ' pp' : '%')
  )
}
export function Measures({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium text-muted">{k}</dt>
          <dd className="num mt-0.5 break-words text-sm font-semibold">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
const state = (r: ServiceCost) =>
  ({
    draft: r.actual ? t('Rascunho', 'Draft') : t('Estimativa', 'Estimate'),
    approved: t('Previsão aprovada', 'Approved estimate'),
    posted: t('Confirmado', 'Confirmed'),
    discarded: t('Descartado', 'Discarded'),
    reversed: t('Estornado', 'Reversed'),
  })[r.state]
const actionTitle = (r: ServiceCost) =>
  r.source === 'bill'
    ? t('Vincular despesa existente', 'Link existing expense')
    : r.payment === 'paid'
      ? t('Confirmar despesa paga', 'Confirm paid expense')
      : r.payment === 'partial'
        ? t('Confirmar despesa parcial', 'Confirm partial expense')
        : r.source === 'stock'
          ? t('Confirmar consumo', 'Confirm consumption')
          : r.source === 'expense' && r.amountMinor !== '0'
            ? t('Confirmar e criar conta a pagar', 'Confirm and create bill')
            : t('Confirmar custo', 'Confirm cost')
const auditText = (kind: CostAction['kind']) =>
  ({
    consume: t('Consumo registrado','Consumption recorded'),
    progress: t('Progresso','Progress'),
    referenceStock:t('Vínculo sem nova despesa','Stock reference without a new expense'),
    reconcileStock: t('Conferência do CMV', 'COGS review'),
    classify: t('Classificação registrada', 'Classification recorded'),
    save: t('Salvo', 'Saved'),
    post: t('Confirmado', 'Confirmed'),
    discard: t('Descartado', 'Discarded'),
    review: t('Custos conferidos', 'Costs reviewed'),
    reverse: t('Estornado', 'Reversed'),
    plan: t('Prazos', 'Schedule'),
    deliver: t('Entrega', 'Delivery'),
  })[kind]
function focusCost(id: string) {
  const row = document.getElementById('order-cost-' + id)
  row?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'center' })
}

function EstimateProgress({
  o,
  plan,
  open,
  busy,
}: {
  o: WorkOrder
  plan: ServiceCost
  open: (draft: CostDraft) => void
  busy: boolean
}) {
  const s = realization(o, plan)
  const references = o.costing?.audit.filter(h=>h.consumption?.estimateId===plan.id) ?? []
  const money = (n: bigint | null) => valueOf(n, plan.currency)
  const label = {
    pending: t('Não realizada', 'Not yet realized'),
    partial: t('Realização parcial', 'Partially realized'),
    full: t('Realização completa', 'Fully realized'),
    reversed: t('Realização estornada', 'Reversed'),
  }[s.status]
  const targets =
    o.costing?.rows.filter((r) => r.estimateId === plan.id && ['posted', 'reversed'].includes(r.state)) ?? []
  const variance = s.variance
  return (
    <div className="space-y-2 rounded-xl border border-line bg-fill/[.025] p-3" data-realization={s.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={s.status === 'full' ? 'ok' : s.status === 'partial' ? 'warn' : 'neutral'}>{label}</Badge>
          {s.corrected && !!s.used && <span>{t('Com correção', 'Corrected')}</span>}
          <span className="num text-muted">
            {t('Quantidade', 'Quantity')} · {quantityLabel(s.used)} / {quantityLabel(s.capacity)}
            {plan.source === 'labor' ? ' min' : ''}
          </span>
        </div>
        {o.status !== 'canceled' && s.left > 0n && (
          <Button
            small
            disabled={busy}
            variant={s.draft ? 'subtle' : 'primary'}
            onClick={() => {
              const x = startRealization(o, plan.id, today())
              if (x) open(x)
              else toast.error(issue('allocation'))
            }}
          >
            {s.draft ? t('Retomar rascunho', 'Resume draft') : t('Registrar realização', 'Record actual cost')}
          </Button>
        )}
      </div>
      {references.map((h) => (
        <p className="break-words text-xs text-muted" key={h.id}>
          {t(
            'Consumo vinculado sem criar despesa. Registre apenas custos adicionais.',
            'Stock issue linked without a new expense. Record only additional costs.',
          )}{' '}
          · {h.consumption?.moveId}
        </p>
      ))}
      {s.active.length > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-muted">{t('Previsto para a quantidade', 'Planned for quantity')}</dt>
              <dd className="num font-semibold">{money(s.allocated)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('Custo realizado', 'Actual cost')}</dt>
              <dd className="num font-semibold">{Array.from(s.amounts, ([c, n]) => valueOf(n, c)).join(' + ')}</dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-muted">{t('Variação do custo', 'Cost variance')}</dt>
              <dd className="num font-semibold">
                {variance === null ? (
                  t('Moedas distintas', 'Different currencies')
                ) : (
                  <>
                    {money(variance)} · {percent(marginBps(variance, s.allocated))}
                  </>
                )}
              </dd>
            </div>
          </dl>
          {s.left > 0n && s.estimated !== null && s.allocated !== null && (
            <p className="text-xs text-muted">
              {t('Ainda previsto', 'Still planned')} · {quantityLabel(s.left)}
              {plan.source === 'labor' ? ' min' : ''} · {money(s.estimated - s.allocated)}
            </p>
          )}
        </>
      )}
      {targets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {targets.map((r) => (
            <Button small variant="ghost" key={r.id} onClick={() => focusCost(r.id)}>
              {r.state === 'reversed' ? t('Ver estorno', 'View reversal') : t('Ver realização', 'View actual')} · #
              {r.allocation} · {valueOf(BigInt(r.amountMinor), r.currency)}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

export function OrderPerformance({ order: o }: { order: WorkOrder }) {
  const { data, manageOrder } = useCommittedStore()
  const { go, focusLedger } = useNav()
  const [edit, set] = useState<{ original: WorkOrder; draft: CostDraft }>()
  const [reverse, ask] = useState<ServiceCost>()
  const [note, reason] = useState('')
  const [busy, lock] = useState(false)
  if (
    (o.costing && o.costing.orgId !== data.ledger.orgId) ||
    (o.inventoryEstimate && o.inventoryEstimate.orgId !== data.ledger.orgId)
  )
    return <p role="alert">{issue('access')}</p>
  const p = servicePerformance(data, o)
  const file = o.costing
  const rows = file?.rows ?? []
  const planned = o.status === 'draft'
  const mutable = o.status !== 'canceled'
  const money = (n: bigint | null) => valueOf(n, o.currency)
  const submit: Commit = async (action) => {
    if (busy) return false
    lock(true)
    try {
      if ((edit && edit.original !== o) || (reverse && !rows.includes(reverse))) {
        toast.error(issue('stale'))
        return false
      }
      const error = await manageOrder({
        orgId: data.ledger.orgId,
        currency: o.currency,
        orderId: o.id,
        revision: file?.audit.length ?? 0,
        action,
      })
      if (error) {
        toast.error(issue(error))
        return false
      }
      toast.success(t('Ordem atualizada.', 'Work order updated.'))
      return true
    } catch {
      toast.error(
        t(
          'Não foi possível salvar. Reabra a ordem e confira o histórico antes de tentar novamente.',
          'Unable to save. Reopen the order and check the history before retrying.',
        ),
      )
      return false
    } finally {
      lock(false)
    }
  }
  const add = () =>
    set({
      original: o,
      draft: {
        id: crypto.randomUUID(),
        date: today(),
        due: today(),
        description: '',
        reference: '',
        unit: '',
        quantity: '1',
        source: 'expense',
        category: 'other',
        actual: !planned,
      },
    })
  const changes = rows.some((r) => r.actual && r.state === 'draft') || !!(p.warranty && o.items.some(i=>i.productId&&pendingWarranty(o,i)>0))
  const totals = p.consolidated
  const stockPending = t('Custo pendente', 'Cost pending')
  const summary =
    p.hasProducts && !p.mixed
      ? totals.profit !== null
        ? t('Lucro bruto da OS', 'Order gross profit') + ' · ' + money(totals.profit) + ' · ' + percent(totals.margin)
        : o.saleId
          ? totals.actual === null
            ? stockPending
            : t('Custo parcial', 'Partial cost') + ' · ' + money(totals.actual)
          : totals.estimate === null
            ? stockPending
            : t('Estimativa', 'Estimate') + ' · ' + money(totals.estimate)
      : p.mixed
        ? t('Custos por moeda', 'Costs by currency')
        : p.profit === null
          ? p.actual === null
            ? p.estimated === null
              ? t('Custos não informados', 'Costs not recorded')
              : t('Estimativa', 'Estimate') + ' · ' + money(p.estimated)
            : t('Custos registrados', 'Recorded costs') + ' · ' + money(p.actual)
          : t('Lucro bruto', 'Gross profit') + ' · ' + money(p.profit) + ' · ' + percent(p.margin)
  return (
    <>
      <Delivery o={o} zone={data.settings.accountingTimeZone} submit={submit} />
      <details data-testid="costs" className="group rounded-xl border border-line bg-fill/[.025] text-sm">
        <summary className="cursor-pointer rounded-xl p-3 font-semibold focus-visible:outline-accent">
          <span className="inline-flex max-w-full flex-wrap items-center gap-2 align-middle">
            <Calculator size={16} className="text-sky" />
            {t('Custos e rentabilidade', 'Costs & profitability')}
            <Badge tone={totals.profit === null ? 'neutral' : totals.profit < 0n ? 'bad' : 'ok'}>{summary}</Badge>
          </span>
        </summary>
        <div className="space-y-4 px-3 pb-4 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <h3 className="font-semibold">
              {p.hasProducts
                ? t('Resultado da ordem', 'Order performance')
                : t('Resultado do serviço', 'Service performance')}
            </h3>
            {mutable && (
              <Button small disabled={busy} onClick={add}>
                <Plus size={15} />
                {planned ? t('Adicionar estimativa', 'Add estimate') : t('Adicionar custo', 'Add cost')}
              </Button>
            )}
          </div>
          <DirectResult p={p} currency={o.currency} />
          {p.hasProducts ? (
            <section className="space-y-3" data-testid="order-profit">
              <Measures
                rows={[
                  [t('Valor bruto', 'Gross quotation'), money(p.quoteValues?.gross ?? null)],
                  [t('Desconto', 'Discount'), money(p.quoteValues?.discount ?? null)],
                  [
                    planned ? t('Orçamento líquido', 'Net quotation') : t('Orçamento aprovado', 'Approved quote'),
                    money(p.quoteValues?.net ?? null),
                  ],
                  [t('Receita reconhecida', 'Recognized revenue'), money(totals.revenue)],
                ]}
              />
              <div className="space-y-2 rounded-xl bg-fill/5 p-3">
                <h4 className="font-semibold">{t('Previsão', 'Estimate')}</h4>
                <Measures
                  rows={[
                    [
                      t('Custo estimado dos produtos', 'Estimated inventory cost'),
                      p.stockEstimate?.total == null ? stockPending : money(p.stockEstimate.total),
                    ],
                    [t('Outras estimativas', 'Other estimates'), money(p.estimated)],
                    [t('Custo total previsto', 'Total estimated cost'), money(totals.estimate)],
                    [t('Resultado previsto', 'Expected result'), money(totals.expected)],
                    [t('Margem prevista', 'Expected margin'), percent(totals.expectedMargin)],
                  ]}
                />
                {totals.preliminary && (
                  <p className="text-xs text-muted">
                    {t(
                      'Previsão parcial, sem estimativas de serviço.',
                      'Partial projection without service estimates.',
                    )}
                  </p>
                )}
                {!planned && !o.inventoryEstimate && (
                  <p className="text-xs text-muted">
                    {t('Sem custo de estoque preservado na aprovação.', 'No inventory estimate was saved at approval.')}
                  </p>
                )}
              </div>
              <div className="space-y-2 rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">{t('Realizado', 'Actual')}</h4>
                  <Badge tone={totals.complete ? 'ok' : 'neutral'}>
                    {totals.complete
                      ? t('Documentado', 'Documented')
                      : o.saleId
                        ? t('Provisório', 'Provisional')
                        : t('Sem faturamento', 'Not invoiced')}
                  </Badge>
                </div>
                <Measures
                  rows={[
                    ...(p.purposes && p.product!==null ? [
                      [t('Materiais cobrados','Billed materials'),money(p.purposes.materials)],
                      [t('Produtos adicionais','Additional products'),money(p.purposes.extras)],
                    ] as [string,string][] : [[t('Produtos vendidos', 'Goods sold'), money(p.product)] as [string,string]]),
                    [t('Receita de serviços', 'Service revenue'), money(p.recognized)],
                    [t('CMV de produtos', 'Product COGS'), o.saleId && !p.sold ? stockPending : money(p.productCost)],
                    [t('Outros custos diretos', 'Other direct costs'), money(p.actual)],
                    [t('Custo direto total', 'Total direct cost'), money(totals.actual)],
                    [
                      totals.complete
                        ? t('Lucro bruto da OS', 'Order gross profit')
                        : t('Resultado provisório', 'Provisional result'),
                      money(totals.result),
                    ],
                    [t('Margem realizada', 'Actual margin'), percent(totals.margin)],
                    [t('Realizado − previsto', 'Actual − estimate'), money(totals.variance)],
                  ]}
                />
                {!!p.overlap.pending.size && (
                  <p role="status" className="text-warn text-xs">
                    {t(
                      'Confira a origem das despesas vinculadas antes de consolidar o CMV.',
                      'Review linked expenses before consolidating COGS.',
                    )}
                  </p>
                )}
              </div>
              {p.hasServices && !p.bundled && (
                <details className="space-y-2 text-xs">
                  <summary className="cursor-pointer font-semibold text-sky">
                    {t('Somente serviços', 'Services only')}
                  </summary>
                  <Measures
                    rows={[
                      [t('Serviços orçados', 'Quoted services'), money(p.approved)],
                      [t('Custo estimado dos serviços', 'Estimated service costs'), money(p.estimated)],
                      [t('Lucro previsto', 'Expected profit'), money(p.planned)],
                      [t('Margem prevista', 'Expected margin'), percent(p.projected)],
                      [t('Lucro bruto do serviço', 'Gross service profit'), money(p.profit)],
                      [t('Margem realizada', 'Actual margin'), percent(p.margin)],
                      [t('Variação da margem', 'Margin change'), percent(p.delta, true)],
                    ]}
                  />
                </details>
              )}
              <StockTrace p={p} order={o} links />
            </section>
          ) : (
            <Measures
              rows={[
                [t('Primeiro valor líquido registrado', 'First recorded net amount'), money(p.quote)],
                [
                  planned ? t('Serviços orçados', 'Quoted services') : t('Serviços aprovados', 'Approved services'),
                  money(p.approved),
                ],
                [t('Receita reconhecida', 'Recognized revenue'), money(p.recognized)],
                [t('Lucro bruto do serviço', 'Gross service profit'), money(p.profit)],
                [t('Custos estimados', 'Estimated costs'), money(p.estimated)],
                [t('Custos realizados', 'Actual costs'), money(p.actual)],
                [
                  p.reviewed
                    ? t('Realizado − previsto', 'Actual − estimate')
                    : t('Realizado até agora − previsão total', 'Actual to date − total estimate'),
                  money(p.variance),
                ],
                [t('Lucro previsto', 'Expected profit'), money(p.planned)],
                [t('Margem prevista', 'Expected margin'), percent(p.projected)],
                [t('Margem realizada', 'Actual margin'), percent(p.margin)],
                [t('Variação da margem', 'Margin change'), percent(p.delta, true)],
              ]}
            />
          )}
          {!p.intact ? (
            <p role="alert" className="text-bad">
              {issue('ledger')}
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="max-w-xl text-xs text-muted">
                {p.warranty ? t('Serviço sem cobrança. O consumo confirmado é um custo, sem venda nem recebimento.', 'No charge. Confirmed usage is a cost without a sale or receipt.') : planned
                  ? t('Estimativas ficam fixas ao aprovar o orçamento.', 'Estimates are frozen on quote approval.')
                  : p.mixed
                    ? t(
                        'Há custos em outra moeda. Sem taxa validada, lucro e margem consolidados ficam indisponíveis.',
                        'Costs include another currency. Consolidated profit and margin are unavailable without a verified rate.',
                      )
                    : p.hasProducts
                      ? totals.complete
                        ? t(
                            'O CMV já está incluído. Conferir a ordem não altera estoque nem caixa.',
                            'COGS is already included. Reviewing the order does not change stock or cash.',
                          )
                        : t(
                            'A venda registra automaticamente o CMV. Confira os demais custos da execução em separado.',
                            'The sale records COGS automatically. Review other job costs separately.',
                          )
                      : p.actual === null
                        ? t(
                            'Custos não informados. Para custo zero, registre o motivo e a referência.',
                            'Costs not recorded. For zero cost, record a reason and reference.',
                          )
                        : p.reviewed
                          ? t(
                              'Custos conferidos. O lucro usa a receita faturada do serviço, líquida de descontos.',
                              'Costs reviewed. Profit uses invoiced service revenue net of discounts.',
                            )
                          : t(
                              'Total parcial. Conclua o trabalho, confirme todos os custos e confira o total para calcular a margem após o faturamento.',
                              'Partial total. Complete the work, confirm all costs and review the total to calculate margin after invoicing.',
                            )}
              </p>
              {o.status === 'completed' &&
                !changes &&
                (p.actual !== null || p.mixed || p.overlap.excluded.size > 0 || (p.sold && o.items.some(i=>i.use))) &&
                !p.reviewed &&
                !p.overlap.pending.size && (
                  <Button
                    small
                    variant="subtle"
                    onClick={uiAction(async () => {
                      await submit({ kind: 'review' })
                    })}
                  >
                    {t('Confirmar custos completos', 'Confirm all costs recorded')}
                  </Button>
                )}
            </div>
          )}
          <div className="space-y-3 rounded-xl bg-fill/5 p-3">
            <h3 className="font-semibold">{t('Caixa administrativo da OS', 'Administrative cash flow')}</h3>
            <Measures
              rows={[
                [t('Recebido com sinais', 'Received incl. deposits'), money(p.cashIn)],
                [t('Despesas pagas', 'Paid expenses'), money(p.paid)],
                [t('Fluxo de caixa', 'Cash flow'), money(p.flow)],
                [t('Faturado a receber', 'Invoice outstanding'), money(p.due)],
                [t('Despesas a pagar', 'Bills outstanding'), money(p.pending)],
                [t('Recebido externamente', 'External receipts'), money(p.externalIn)],
                [t('Pago externamente', 'External payments'), money(p.externalCosts)],
              ]}
            />
            <p className="text-xs text-muted">
              {t(
                'Registros administrativos não comprovam transferências. Caixa inclui a ordem inteira e só as baixas diretamente vinculadas. Compras entram só quando a OS consumiu toda a compra vinculada. Folha e compras compartilhadas ficam separadas.',
                'Administrative records do not prove transfers. Cash includes the entire order and only directly linked settlements. Only purchases fully consumed by this order are included. Payroll and shared purchases are separate.',
              )}
            </p>
            {p.mixed &&
              p.currencies.map((v) => (
                <div key={v.currency} className="space-y-2 border-t border-line pt-3">
                  <h5 className="font-semibold">{v.currency}</h5>
                  <Measures
                    rows={[
                      [t('Custos realizados', 'Actual costs'), valueOf(v.actual, v.currency)],
                      [t('Despesas pagas', 'Paid expenses'), valueOf(v.paid, v.currency)],
                      [t('Despesas a pagar', 'Bills outstanding'), valueOf(v.pending, v.currency)],
                      [t('Fluxo de caixa', 'Cash flow'), valueOf(v.flow, v.currency)],
                      [t('Pago externamente', 'External payments'), valueOf(v.external, v.currency)],
                    ]}
                  />
                </div>
              ))}
            {!!(p.exclusivePurchases + p.sharedPurchases) && (
              <p className="text-xs text-muted">
                {t('Compras integrais incluídas', 'Whole purchases included')} · {p.exclusivePurchases} /{' '}
                {t('Sem rateio de caixa', 'No cash allocated')} · {p.sharedPurchases}
              </p>
            )}
          </div>
          {(['estimate', 'actual'] as const).map((group) => {
            const selected = rows.filter((r) => r.actual === (group === 'actual') && r.state !== 'discarded')
            return (
              selected.length > 0 && (
                <div key={group} className="divide-y divide-line">
                  <h4 className="pb-2 font-semibold">
                    {group === 'actual'
                      ? t('Custos da execução', 'Execution costs')
                      : t('Previsão do orçamento', 'Quote estimates')}
                  </h4>
                  {selected.map((r) => {
                    const status = r.state === 'posted' ? expenseStatus(data, o, r) : null
                    const account =
                      status && data.accounts.find((a) => a.id === r.accountId && a.environment === o.environment)
                    const money = (n: bigint | null) => valueOf(n, r.currency)
                    const stamp = file?.audit.filter((a) => a.id === r.id).slice(-1)[0]
                    const purchase = r.purchaseId
                      ? data.purchases.find((v) => v.id === r.purchaseId && v.environment === o.environment)
                      : undefined
                    const supplierBill = r.purchaseAccountId
                      ? data.accounts.find((a) => a.id === r.purchaseAccountId && a.environment === o.environment)
                      : undefined
                    return (
                      <div
                        key={r.id}
                        id={'order-cost-' + r.id}
                        tabIndex={-1}
                        className="scroll-mt-24 space-y-2 break-words rounded-lg py-3 focus-visible:outline-sky"
                        data-cost={r.id}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold">{r.description}</p>
                            {r.jobServiceId&&<p className="text-xs text-muted">{o.items.find(i=>i.serviceId===r.jobServiceId)?.name}</p>}
                            <p className="text-xs text-muted">
                              {categoryName(r.category)} · {sourceName(r.source)} · {fmtDate(r.date)}{' '}
                              {r.sourceName && ' · ' + r.sourceName}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              tone={
                                r.state === 'posted' ? 'accent' : r.state === 'draft' && r.actual ? 'warn' : 'neutral'
                              }
                            >
                              {state(r)}
                            </Badge>
                            <strong className="num">
                              {money(/^\d{1,16}$/.test(r.amountMinor) ? BigInt(r.amountMinor) : null)}
                            </strong>
                          </div>
                        </div>
                        {p.sold && (
                          <CompareMaterial row={r} order={o} parts={p.sold.lines} busy={busy} submit={submit} />
                        )}
                        <p className="text-xs text-muted">
                          {r.quantity}
                          {r.source === 'labor' ? ' min × ' + r.unit + '/' + t('hora', 'hour') : ' × ' + r.unit}{' '}
                          {r.currency} {r.reference && ' · ' + r.reference}
                          {r.source === 'labor' &&
                            ' · ' +
                              t('Apropriação interna, sem nova folha', 'Internal allocation, no additional payroll')}
                        </p>
                        {r.category === 'fee' && <FeeRecord o={o} r={r} submit={submit} busy={busy} />}
                        {r.state === 'approved' && !r.actual && (
                          <EstimateProgress o={o} plan={r} open={(draft) => set({ original: o, draft })} busy={busy} />
                        )}
                        {r.estimateId && approvedEstimate(o, r.estimateId) && (
                          <Button small variant="subtle" onClick={() => focusCost(r.estimateId!)}>
                            {t('Ver estimativa', 'View estimate')} · {approvedEstimate(o, r.estimateId)?.description} ·
                            #{r.allocation}
                          </Button>
                        )}
                        {r.actual && r.state === 'draft' && r.source === 'expense' && r.payment && (
                          <p className="text-xs text-muted">
                            {r.payment === 'paid'
                              ? t('Já pago', 'Already paid')
                              : r.payment === 'partial'
                                ? t('Parcialmente pago', 'Partially paid') + ' · ' + r.paidAmount + ' ' + r.currency
                                : t('A pagar', 'Pay later')}
                          </p>
                        )}
                        {status && (
                          <p className="flex flex-wrap items-center gap-1.5 text-sm">
                            <Badge tone={status.open === 0n ? 'ok' : 'warn'}>
                              {status.open === 0n
                                ? t('Pago', 'Paid')
                                : status.admin + status.external > 0n
                                  ? t('Parcial', 'Partial')
                                  : t('A pagar', 'Pay later')}
                            </Badge>
                            {t('Baixa administrativa', 'Administrative settlement')} · {money(status.admin)} ·{' '}
                            {t('Em aberto', 'Outstanding')} · {money(status.open)}
                            {status.external > 0n && ' · ' + t('Externo', 'External') + ' ' + money(status.external)}
                          </p>
                        )}
                        {account && <ExpenseHistory account={account} />}
                        <details className="text-xs text-muted">
                          <summary className="cursor-pointer text-sky">
                            {t('Origem e referências', 'Source and references')}
                          </summary>
                          <p className="mt-1">
                            {[
                              r.id,
                              r.estimateId,
                              stamp?.actor,
                              stamp?.at,
                              r.eventId,
                              r.journalId,
                              r.reversalId,
                              r.accountId,
                              r.employeeId,
                              r.productId,
                              r.moveId,
                              r.returnId,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {r.evidence && (
                            <p>
                              {r.evidence === 'declared'
                                ? t(
                                    'Comprovante informado pelo comerciante, sem verificação externa.',
                                    'Merchant-declared receipt, without external verification.',
                                  )
                                : r.evidence === 'generated'
                                  ? t('Referência interna gerada pelo ERP', 'Internal ERP reference')
                                  : t('Controle interno do comerciante', 'Merchant reference')}
                            </p>
                          )}
                          {!!r.files?.length && <WorkFiles files={r.files} />}
                          {purchase && (
                            <p>
                              {[
                                purchase.supplierName,
                                purchase.supplierId,
                                r.purchaseId,
                                r.itemRef,
                                r.shipmentId,
                                r.receiptId,
                                r.inboundId,
                                r.purchaseAccountId,
                                supplierBill &&
                                  (supplierBill.status === 'paid'
                                    ? t('Compra liquidada', 'Purchase settled')
                                    : t('Compra em aberto', 'Purchase open')),
                                ...data.ledger.events
                                  .filter(
                                    (e) =>
                                      e.orgId === data.ledger.orgId &&
                                      e.environment === o.environment &&
                                      e.payload.purchaseId === r.purchaseId,
                                  )
                                  .map((e) => e.id),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </details>
                        <div className="flex flex-wrap gap-2">
                          {mutable && r.state === 'draft' && (
                            <>
                              <Button small variant="subtle" onClick={() => set({ original: o, draft: r })}>
                                {t('Editar custo', 'Edit cost')}
                              </Button>
                              {r.inventoryIntent === 'pending' && (
                                <Badge tone="neutral">
                                  {t('Origem pendente · edite o custo', 'Source pending · edit cost')}
                                </Badge>
                              )}
                              {r.actual && r.inventoryIntent !== 'pending' && (
                                <Button
                                  small
                                  disabled={busy}
                                  onClick={uiAction(async () => {
                                    await submit({ kind: 'post', id: r.id })
                                  })}
                                >
                                  {actionTitle(r)}
                                </Button>
                              )}
                              <Button
                                small
                                variant="ghost"
                                onClick={uiAction(async () => {
                                  await submit({ kind: 'discard', id: r.id })
                                })}
                              >
                                {t('Descartar', 'Discard')}
                              </Button>
                            </>
                          )}
                          {r.journalId && (
                            <Button small variant="ghost" onClick={() => focusLedger(r.journalId!)}>
                              {t('Ver lançamento', 'View journal')} · {r.journalId}
                            </Button>
                          )}
                          {status && (
                            <Button small variant="subtle" onClick={() => go('finance')}>
                              {t('Contas a pagar', 'Accounts payable')}
                            </Button>
                          )}
                          {r.state === 'posted' && (
                            <Button
                              small
                              variant="ghost"
                              onClick={() => {
                                ask(r)
                                reason('')
                              }}
                            >
                              {r.source === 'bill' ? t('Desvincular', 'Unlink') : t('Estornar custo', 'Reverse cost')}
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            )
          })}
          {!!file?.audit.length && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer font-semibold">{t('Histórico dos custos', 'Cost history')}</summary>
              {file.audit.map((h, i) => (
                <p className="mt-1 break-words" key={i}>
                  {[
                    h.at,
                    h.actor,
                    auditText(h.action),
                    h.id,
                    h.note,
                    h.consumption &&
                      [
                        h.consumption.estimateId,
                        h.consumption.productId,
                        h.consumption.moveId,
                        h.consumption.saleId,
                        h.consumption.serviceCostId,
                        h.consumption.eventId,
                        h.consumption.journalId,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    h.stock &&
                      [
                        h.stock.saleId,
                        h.stock.productId,
                        h.stock.moveId,
                        h.stock.journalId,
                        h.stock.choice === 'included'
                          ? t('Incluído no CMV', 'Included in COGS')
                          : t('Independente', 'Independent'),
                      ].join(' · '),
                    h.correction &&
                      [
                        h.correction.originalCategory,
                        h.correction.originalJournal,
                        h.correction.fromCode + ' → ' + h.correction.toCode,
                        feeLabel(h.correction.serviceFee),
                        h.correction.reason,
                        h.correction.evidence,
                        h.correction.journalId,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    h.before?.description,
                    h.before && valueOf(BigInt(h.before.amountMinor), h.before.currency),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ))}
            </details>
          )}
        </div>
      </details>
      {edit && <CostEditor o={o} initial={edit.draft} close={() => set(undefined)} submit={submit} />}
      {reverse && (
        <Modal
          open
          title={t('Correção de custo', 'Cost correction')}
          subtitle={reverse.description + ' · ' + valueOf(BigInt(reverse.amountMinor), reverse.currency)}
          onClose={() => ask(undefined)}
        >
          <form
            className="space-y-4"
            onSubmit={uiAction(async (ev) => {
              ev.preventDefault()
              if (await submit({ kind: 'reverse', id: reverse.id, note })) ask(undefined)
            })}
          >
            <p className="text-sm">
              {reverse.source === 'stock'
                ? t(
                    'Confirme a devolução física ao estoque e o estorno do consumo.',
                    'Confirm physical return to stock and reversal of consumption.',
                  )
                : reverse.source === 'expense'
                  ? t(
                      'Estorna a despesa e cancela a conta somente se estiver intacta e sem baixas.',
                      'Reverses the expense and cancels only an untouched, unpaid bill.',
                    )
                  : t(
                      'Remove apenas a apropriação nesta ordem. O registro de origem será preservado.',
                      'Remove only the allocation on this order. The original record is preserved.',
                    )}
            </p>
            <Field label={t('Justificativa', 'Reason')} required>
              <input
                name="reason"
                required
                minLength={3}
                maxLength={300}
                className={inputCls}
                value={note}
                onChange={(e) => reason(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {t('Confirmar correção', 'Confirm correction')}
            </Button>
          </form>
        </Modal>
      )}
    </>
  )
}
