import { t } from '@/lib/i18n'
import { formatMinorCurrency } from '@/lib/format'
import type { servicePerformance } from '@/lib/service-profit'
import type { CurrencyCode } from '@/lib/types'

/** All three drill-downs share the same projection. Cash never enters gross profit. */
export function DirectResult({
  p,
  currency,
}: {
  p: ReturnType<typeof servicePerformance>
  currency: CurrencyCode
}) {
  const c = p.consolidated
  const money = (v?: bigint | null) => (v == null ? '—' : formatMinorCurrency(v, currency))
  const pct = (v: bigint | null) =>
    v === null
      ? '—'
      : (Number(v) / 100).toLocaleString(t('pt-BR', 'en-US'), { minimumFractionDigits: 2 }) + '%'
  const kind = {
    parts: t('Peças e insumos externos', 'External parts and supplies'),
    stock: t('Consumo interno de estoque', 'Internal stock issues'),
    labor: t('Mão de obra alocada', 'Allocated labor'),
    transport: t('Transporte e viagens', 'Transport and travel'),
    contractor: t('Terceirização', 'Subcontracting'),
    fee: t('Taxas e tributos', 'Fees and levies'),
    other: t('Outras despesas diretas', 'Other direct expenses'),
  }
  const line = (label: string, a: string, b: string, strong = false) => (
    <div
      key={label}
      className={
        'grid grid-cols-[1.1fr_1fr_1fr] items-baseline gap-1 py-1 ' +
        (strong ? 'font-semibold text-ink' : 'text-muted')
      }
    >
      <span>{label}</span>
      <span className="num text-right">{a}</span>
      <span className="num text-right">{b}</span>
    </div>
  )
  const totals = p.commercial
  return (
    <details
      className="min-w-0 whitespace-normal rounded-xl border border-line p-3 text-left text-xs [overflow-wrap:anywhere]"
      data-testid="direct-result"
    >
      <summary className="cursor-pointer text-sm font-semibold text-sky">
        {t('Resultado direto da ordem', 'Order direct result')} · {money(c.result)}
        {!c.complete && t(' · parcial', ' · provisional')}
      </summary>
      {totals && (
        <p className="my-2 leading-relaxed">
          {t('Valores líquidos', 'Net prices')} · {t('Serviços', 'Services')} {money(totals.services)} ·{' '}
          {t('Materiais cobrados', 'Billed materials')} {money(totals.materials)} ·{' '}
          {t('Varejo adicional', 'Retail add-ons')} {money(totals.extras)}
          {totals.legacy !== 0n && (
            <>
              {' '}
              · {t('Produtos sem vínculo definido', 'Unspecified products')} {money(totals.legacy)}
            </>
          )}
          <br />
          {t('Descontos já aplicados', 'Discounts already applied')} · {money(totals.discount)}
        </p>
      )}
      <div className="divide-y divide-line">
        {line(t('Composição', 'Breakdown'), t('Previsto', 'Expected'), t('Realizado', 'Actual'), true)}
        {line(
          p.draft
            ? t('Orçamento / receita reconhecida', 'Quote / recognized revenue')
            : t('Aprovado / receita reconhecida', 'Approved / recognized revenue'),
          money(p.quoteValues?.net),
          money(c.revenue),
          true,
        )}
        {!!c.shipping&&line(t('Frete cobrado na fatura','Delivery included in invoice'), '—', money(c.shipping))}
        {(c.delivery===null||!!c.delivery)&&line(t('Custo de entrega','Delivery expense'),'—',c.delivery===null?t('Pendente','Pending'):money(c.delivery))}
        {p.hasProducts &&
          !p.warranty &&
          line(t('CMV de produtos', 'Product COGS'), money(p.stockEstimate?.total), money(p.productCost))}
        {p.costsByOrigin.map((v) => line(kind[v.key], money(v.estimate), money(v.actual)))}
        {line(t('Custos diretos', 'Direct costs'), money(c.estimate), money(c.actual), true)}
        {line(t('Resultado', 'Result'), money(c.expected), money(c.result), true)}
        {line(t('Margem', 'Margin'), pct(c.expectedMargin), pct(p.resultMargin))}
      </div>
      <p className="mt-2">
        {t('Variação de custo', 'Cost variance')} {money(c.variance)} ·{' '}
        {t('Variação de receita', 'Revenue variance')} {money(p.revenueVariance)}
      </p>
      <p className="mt-2 text-muted">
        {p.mixed
          ? t(
              'Moedas diferentes. Consolidação indisponível.',
              'Different currencies. Consolidation unavailable.',
            )
          : c.complete
            ? t('Custos conferidos.', 'Costs reviewed.')
            : t(
                'Provisório. Confira os custos e os lançamentos pendentes.',
                'Provisional. Review costs and outstanding entries.',
              )}{' '}
        {t(
          'O traço indica valor indisponível. Recebimentos e pagamentos ficam no fluxo de caixa.',
          'A dash means unavailable. Receipts and payments appear in cash flow.',
        )}
      </p>
    </details>
  )
}
