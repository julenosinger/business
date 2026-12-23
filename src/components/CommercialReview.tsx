import { t } from '@/lib/i18n'
import { formatMinorCurrency } from '@/lib/format'
import { saleBreakdown } from '@/lib/sale-pricing'
import { servicePerformance } from '@/lib/service-profit'
import type { AppData, WorkOrder } from '@/lib/types'
import { modeText } from './MaterialRoles'

export function modeHint(mode: Parameters<typeof modeText>[0]) {
  switch (mode) {
    case 'included':
      return t(
        'O preço do serviço já cobre a peça. A baixa de estoque registra apenas o custo.',
        'The service price covers this part. Issuing stock adds cost only.',
      )
    case 'billed':
      return t(
        'O valor líquido da peça entra na conta do cliente. O estoque registra o custo uma vez.',
        'The net part price is added to the bill. Inventory records its cost once.',
      )
    case 'customer':
      return t(
        'Peça do cliente sob sua guarda. Sem cobrança, baixa de estoque ou custo da empresa.',
        'Customer property in your care. No charge, stock issue or company cost.',
      )
    case 'free':
      return t(
        'Material da empresa sem cobrança. A baixa de estoque mantém o custo.',
        'Company material at no charge. Its cost is recorded when stock is issued.',
      )
    case 'extra':
      return t(
        'Venda de varejo independente do serviço. Confira o preço de venda e o desconto.',
        'Retail sale independent of the service. Check the selling price and discount.',
      )
    default:
      return null
  }
}

export function CommercialLines({ items, currency }: Pick<WorkOrder, 'items' | 'currency'>) {
  const net = saleBreakdown(items, currency)
  if (!net) return null
  const free = t('Sem acréscimo', 'No extra charge')
  return (
    <section className="rounded-xl border border-line p-3" data-testid="commercial-review">
      <h4 className="text-sm font-semibold">
        {t('O que entra na conta do cliente', 'What the customer pays for')}
      </h4>
      <ul className="mt-1 divide-y divide-line text-sm">
        {items.map((i, k) => {
          const mode = i.use?.mode
          const kind = i.serviceId
            ? modeText('service')
            : mode === 'included'
              ? t('Incluído no preço do serviço', 'Included in service price')
              : mode === 'billed'
                ? t('Material cobrado à parte', 'Separately charged material')
                : mode === 'free'
                  ? t('Material da empresa sem cobrança', 'Non-billable company material')
                  : mode === 'extra'
                    ? t('Produto adicional de varejo', 'Additional retail product')
                    : modeText()
          const parent = i.use && i.use.mode !== 'extra' ? i.use.forService : undefined
          const job = parent && items.find((s) => s.serviceId === parent)?.name
          const amount = net.subtotals[k]
          return (
            <li key={i.use?.id ?? k} className="py-2">
              <div className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 break-words">
                  {i.qty} × {i.name}
                </span>
                <strong className="num">
                  {amount > 0n ? '+' + formatMinorCurrency(amount, currency) : free}
                </strong>
              </div>
              <div className="text-xs text-muted">
                {kind}
                {job ? ' · ' + job : ''}
                {i.use?.mode === 'extra' && i.use.gift && t(' · Cortesia confirmada', ' · Confirmed gift')}
              </div>
              {i.task?.provided.map((p) => (
                <div key={p.id} className="mt-1 break-words text-xs text-muted">
                  {p.qty} × {p.name} · {modeText('customer')} · {t('Sem baixa de estoque', 'No stock issue')}{' '}
                  · {free}
                </div>
              ))}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function ApprovalReview({ data, order }: { data: AppData; order: WorkOrder }) {
  const p = servicePerformance(data, order)
  const money = (n?: bigint | null) =>
    n == null ? t('Pendente', 'Pending') : formatMinorCurrency(n, order.currency)
  return (
    <div className="space-y-2">
      <CommercialLines {...order} />
      <div className="text-sm font-semibold">
        {t('Total do cliente', 'Customer total')} · {money(p.quoteValues?.net)}
      </div>
      <div className="text-xs leading-relaxed text-muted">
        {p.hasProducts && (
          <p>
            {t('Custo de estoque previsto', 'Estimated inventory cost')} · {money(p.stockEstimate?.total)}
          </p>
        )}
        {t('Resultado previsto com os custos informados', 'Expected result with known costs')} ·{' '}
        {money(p.consolidated.expected)}
      </div>
    </div>
  )
}
