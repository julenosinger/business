import { quotation, originalNet } from '@/lib/quotation'
import { formatCurrency, formatMinorCurrency } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { WorkOrder } from '@/lib/types'

export function QuoteBreakdown({
  order,
  showNet = true,
}: {
  order: Pick<WorkOrder, 'items' | 'currency' | 'total'> & Partial<Pick<WorkOrder, 'status'>>
  showNet?: boolean
}) {
  const q = quotation(order.items, order.currency, order.total)
  if (!q) return <span className="text-xs text-muted">{t('Detalhamento indisponível', 'Breakdown unavailable')}</span>
  const money = (n: bigint) => formatMinorCurrency(n, order.currency)
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 break-words text-sm">
      <span>
        {t('Valor bruto', 'Gross quotation')} · <b className="num">{money(q.gross)}</b>
      </span>
      <span>
        {t('Desconto', 'Discount')} · <b className="num">{money(q.discount)}</b>
      </span>
      {showNet && (
        <span>
          {order.status === 'draft'
            ? t('Orçamento líquido', 'Net quotation')
            : t('Orçamento aprovado', 'Approved net quotation')}{' '}
          · <b className="num">{money(q.net)}</b>
        </span>
      )}
    </span>
  )
}

export function QuoteHistory({ order }: { order: WorkOrder }) {
  const revisions = order.quoteRevisions ?? []
  const first = originalNet(order)
  const current = quotation(order.items, order.currency, order.total)
  const legacy = !revisions[0]?.at
  if (revisions.length < 2 && !legacy && first === current?.net) return null
  return (
    <div className="mt-3 space-y-2 break-words border-t border-line pt-2 text-xs">
      {first !== null && (
        <p className="font-semibold">
          {t('Primeiro valor líquido registrado', 'First recorded net amount')} ·{' '}
          {formatMinorCurrency(first, order.currency)}
        </p>
      )}
      {legacy && (
        <p className="text-muted">
          {t(
            'Histórico anterior incompleto. Os valores dos itens disponíveis correspondem à versão registrada.',
            'Earlier history is incomplete. Available item prices reflect the recorded version.',
          )}
        </p>
      )}
      {revisions.map((r, i) => (
        <details key={i} className="rounded-lg bg-fill/5 px-3 py-2">
          <summary className="cursor-pointer font-semibold text-sky">
            {t('Versão', 'Version')} {i + 1} ·{' '}
            {r.at ? new Date(r.at).toLocaleString(t('pt-BR', 'en-US')) : t('Data não registrada', 'Date not recorded')}
          </summary>
          <div className="mt-2 space-y-1">
            <QuoteBreakdown order={{ ...r, status: 'draft' }} />
            {r.items.map((item, j) => (
              <p key={j}>
                {item.name} · {item.qty} × {formatCurrency(item.price, r.currency)}
                {item.discount
                  ? ' · ' + t('Desconto', 'Discount') + ' ' + formatCurrency(item.discount, r.currency)
                  : ''}
              </p>
            ))}
          </div>
        </details>
      ))}
    </div>
  )
}
