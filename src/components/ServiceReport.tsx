import { DirectResult } from './DirectResult'
import { feeLabel } from './ServiceFee'
import { useState } from 'react'
import { ChartNoAxesCombined } from 'lucide-react'
import { t } from '@/lib/i18n'
import { today } from '@/lib/format'
import { useCommittedStore } from '@/lib/committed-store'
import type { Period } from '@/lib/selectors'
import { useNetwork } from '@/lib/network'
import { feeBreakdown, serviceRows, summarize, type ServiceRow } from '@/lib/service-profit'
import { Measures, percent, valueOf } from './OrderPerformance'
import { PanelTitle, TCard } from './ds/Panel'
import { Field, inputCls } from './ui'

function groupBy(rows: ServiceRow[], field: 'client' | 'category' | 'id' | 'currency') {
  const map = new Map<string, ServiceRow[]>()
  for (const row of rows) {
    const key = row[field]
    const group = map.get(key)
    if (group) group.push(row)
    else map.set(key, [row])
  }
  return [...map.entries()]
}
function stats(rows: ServiceRow[]): [string, string][] {
  const k = summarize(rows)
  const goods = rows.some((r) => r.details?.hasProducts)
  const money = (n: bigint | null) => valueOf(n, rows[0].currency)
  return [
    [
      goods
        ? t('Receita de serviços e produtos', 'Service and product revenue')
        : t('Receita de serviços', 'Service revenue'),
      money(k.revenue),
    ],
    [t('Custos registrados', 'Recorded costs'), money(k.actual)],
    [
      goods
        ? t('Lucro bruto consolidado', 'Combined gross profit')
        : t('Lucro bruto de serviços', 'Gross service profit'),
      money(k.profit),
    ],
    [t('Margem bruta', 'Gross margin'), percent(k.margin)],
    [t('Custo estimado', 'Estimated cost'), money(k.estimate)],
    [t('Saldo das vendas', 'Sales outstanding'), money(k.due)],
  ]
}
export function ServiceReport({ period }: { period: Period }) {
  const { data } = useCommittedStore()
  const env = useNetwork()
  const [customer, filter] = useState('')
  const [service, select] = useState('')
  const [by, group] = useState<'id' | 'client' | 'category'>('id')
  const all = serviceRows(data, env, period, today())
  const rows = all.filter((r) => (!customer || customer === r.client) && (!service || r.serviceIds.includes(service)))
  const fees = feeBreakdown(rows)
  const count = (key: 'finished' | 'awaiting' | 'delivered' | 'lateFinish' | 'lateDelivery') =>
    String(rows.filter((r) => !!r.status?.[key]).length)
  function title(r: ServiceRow) {
    if (by === 'category')
      return r.category === '__products'
        ? t('Somente produtos', 'Products only')
        : r.category === '__mixed'
          ? t('Várias categorias', 'Multiple categories')
          : r.category || t('Sem categoria registrada', 'No recorded category')
    if (by === 'client') return r.name + ' · ' + r.client.slice(-8)
    return (r.status ? 'OS-' : t('Venda ', 'Sale ')) + r.id.slice(-8) + ' · ' + r.name
  }
  return (
    <TCard id="service-performance" className="space-y-4 p-4 sm:p-5">
      <PanelTitle
        icon={<ChartNoAxesCombined size={18} />}
        title={t('Desempenho dos serviços', 'Service performance')}
        subtitle={t(
          'Por data de faturamento ou de criação para ordens ainda sem venda.',
          'By invoice date or creation date for unbilled orders.',
        )}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('Cliente', 'Customer')}>
          <select className={inputCls} value={customer} onChange={(e) => filter(e.target.value)}>
            <option value="">{t('Todos os clientes', 'All customers')}</option>
            {groupBy(all, 'client').map(([id, group]) => (
              <option key={id} value={id}>
                {group[0].name} · {id.slice(-8)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Serviço na ordem', 'Service on order')}>
          <select value={service} className={inputCls} onChange={(e) => select(e.target.value)}>
            <option value="">{t('Todos os serviços', 'All services')}</option>
            {[...new Set(all.flatMap((r) => r.serviceIds))].map((id) => (
              <option key={id} value={id}>
                {data.services.find((s) => s.id === id && s.environment === env)?.name ?? id}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Agrupar por', 'Group by')}>
          <select className={inputCls} value={by} onChange={(e) => group(e.target.value as typeof by)}>
            <option value="id">{t('Ordem de serviço', 'Work order')}</option>
            <option value="category">{t('Categoria', 'Category')}</option>
            <option value="client">{t('Cliente', 'Customer')}</option>
          </select>
        </Field>
      </div>
      {!rows.length ? (
        <p className="text-sm text-muted">
          {t('Nenhum serviço para este período e filtro.', 'No services match the period and filters.')}
        </p>
      ) : (
        <>
          <Measures
            rows={[
              [t('Concluídas', 'Completed'), count('finished')],
              [t('Entregues', 'Delivered'), count('delivered')],
              [t('Aguardando entrega', 'Awaiting delivery'), count('awaiting')],
              [t('Conclusão em atraso', 'Completion overdue'), count('lateFinish')],
              [t('Entrega em atraso', 'Delivery overdue'), count('lateDelivery')],
            ]}
          />
          {fees === null ? (
            <p className="text-xs text-warn">
              {t(
                'Confira os comprovantes antes de totalizar as taxas.',
                'Check the supporting entries before totaling fees.',
              )}
            </p>
          ) : (
            fees.length > 0 && (
              <div className="space-y-2 rounded-xl border border-line p-3" data-testid="fee-report">
                <h3 className="text-sm font-semibold">
                  {t('Taxas e tributos nos custos diretos', 'Fees and taxes in direct costs')}
                </h3>
                <Measures
                  rows={fees.map((f) => [feeLabel(f.kind) + ' · ' + f.currency, valueOf(f.amount, f.currency)])}
                />
                <p className="text-xs text-muted">
                  {t(
                    'Incluídos nos custos registrados, independentemente das baixas.',
                    'Included in recorded costs regardless of settlement.',
                  )}
                </p>
              </div>
            )
          )}
          {groupBy(rows, 'currency').map(([c, items]) => {
            const k = summarize(items)
            return (
              <section key={c} className="space-y-3 border-t border-line pt-3">
                <h3 className="text-sm font-semibold">
                  {c} · {period.label}
                </h3>
                <Measures rows={stats(items)} />
                {items
                  .filter((item) => item.details?.mixed)
                  .map((item) => (
                    <div key={item.id} className="rounded-xl bg-fill/5 p-3 text-sm">
                      <b>
                        {item.name} · OS-{item.id.slice(-8)}
                      </b>
                      <p>
                        {t(
                          'Custos por moeda. Lucro consolidado indisponível sem conversão validada.',
                          'Costs by currency. Consolidated profit unavailable without verified conversion.',
                        )}
                      </p>
                      {item.details?.currencies.map((v) => (
                        <span key={v.currency} className="num mr-3 inline-block">
                          {v.currency} · {valueOf(v.actual, v.currency)}
                        </span>
                      ))}
                    </div>
                  ))}
                {!!k.missing && (
                  <p className="text-sm text-warn" role="status">
                    {t(
                      'Faturamentos sem custos completos ou com vínculo a conferir',
                      'Invoices missing complete costs or requiring review',
                    )}{' '}
                    · {k.missing}
                  </p>
                )}
                <details className="rounded-xl border border-line p-3 text-sm">
                  <summary className="cursor-pointer font-semibold text-sky">
                    {t('Detalhar resultado', 'View breakdown')} · {groupBy(items, by).length}
                  </summary>
                  {groupBy(items, by).map(([id, subset]) => (
                    <section key={id} className="mt-3 space-y-2 border-t border-line pt-3">
                      <h4 className="break-words font-semibold">{title(subset[0])}</h4>
                      <Measures rows={stats(subset)} />
                      {by === 'id' && subset[0].details && (
                        <DirectResult p={subset[0].details} currency={subset[0].currency} />
                      )}
                      {by === 'id' &&
                        subset[0].details &&
                        (() => {
                          const job = subset[0].details
                          const money = (n: bigint | null) => valueOf(n, subset[0].currency)
                          return (
                            <Measures
                              rows={[
                                [t('Valor bruto', 'Gross quotation'), money(job.quoteValues?.gross ?? null)],
                                [t('Desconto', 'Discount'), money(job.quoteValues?.discount ?? null)],
                                [
                                  job.draft
                                    ? t('Orçamento líquido', 'Net quotation')
                                    : t('Orçamento aprovado', 'Approved net quotation'),
                                  money(job.quoteValues?.net ?? null),
                                ],
                                ...(job.hasProducts
                                  ? ([
                                      ...(job.purposes&&job.product!==null?[
                                        [t('Materiais cobrados','Billed materials'),money(job.purposes.materials)],
                                        [t('Produtos adicionais','Additional products'),money(job.purposes.extras)],
                                      ]:[[t('Produtos vendidos', 'Goods sold'), money(job.product)]]),
                                      [t('Receita de serviços', 'Service revenue'), money(job.recognized)],
                                      [
                                        t('Custo estimado dos produtos', 'Estimated inventory cost'),
                                        money(job.stockEstimate?.total ?? null),
                                      ],
                                      [
                                        t('CMV de produtos', 'Product COGS'),
                                        job.productCost === null && subset[0].invoiced
                                          ? t('Custo pendente', 'Cost pending')
                                          : money(job.productCost),
                                      ],
                                      [t('Outros custos diretos', 'Other direct costs'), money(job.actual)],
                                    ] as [string, string][])
                                  : []),
                                [
                                  job.consolidated.preliminary
                                    ? t('Previsão parcial', 'Partial projection')
                                    : t('Lucro previsto', 'Expected profit'),
                                  money(job.consolidated.expected),
                                ],
                                [t('Margem prevista', 'Expected margin'), percent(job.consolidated.expectedMargin)],
                                [
                                  job.consolidated.complete
                                    ? t('Variação dos custos', 'Cost variance')
                                    : t('Realizado até agora − previsão total', 'Actual to date − total estimate'),
                                  money(job.consolidated.variance),
                                ],
                                [t('Recebido administrativamente', 'Administrative receipts'), money(job.cashIn)],
                                [t('Despesas pagas', 'Paid expenses'), money(job.paid)],
                                [t('Despesas em aberto', 'Open expenses'), money(job.pending)],
                                [t('Caixa administrativo da OS', 'Administrative cash flow'), money(job.flow)],
                              ]}
                            />
                          )
                        })()}
                    </section>
                  ))}
                </details>
              </section>
            )
          })}
          <p className="text-xs leading-5 text-muted">
            {t(
              'Valores do ERP local. Resultado bruto das ordens faturadas com custos completos, incluindo produtos e CMV. Custos registrados incluem ordens em execução. O saldo inclui produtos em vendas mistas. Filtros selecionam ordens inteiras e categorias múltiplas ficam juntas, sem rateio presumido.',
              'Local ERP data. Gross profit includes products and COGS on invoiced work orders with complete costs. Recorded costs include work in progress. Outstanding totals include goods on mixed sales. Filters select whole orders. Mixed categories stay together without assumed allocations.',
            )}
          </p>
        </>
      )}
    </TCard>
  )
}
