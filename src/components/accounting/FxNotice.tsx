import { formatDecimal } from '@/lib/accounting/money'
import { t } from '@/lib/i18n'
import type { FxLine } from '@/lib/reporting-fx'
import type { CurrencyCode } from '@/lib/types'

/** Repeated contributions (e.g. the same cash income in two KPI cards) retain a single notice. */
export function FxNotice({ lines, currency }: { lines: FxLine[]; currency: CurrencyCode }) {
  const pending = [
    ...new Map(
      lines.filter((l) => l.issue).map((l) => [JSON.stringify([l.id, l.amount, l.source.currency, l.issue]), l]),
    ).values(),
  ]
  if (!pending.length) return null
  return (
    <div role="status" className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
      <strong>
        {pending.some(line => line.issue === 'unverified_cost') ? t('Custo pendente de comprovação', 'Cost evidence pending') : t('Conversão pendente', 'Pending currency conversion')} · {currency}
      </strong>
      <p>{t('Totais afetados estão incompletos.', 'Affected totals are incomplete.')}</p>
      <ul>
        {pending.map((l, i) => (
          <li key={i}>
            {l.source.currency && l.minor !== null ? formatDecimal(l.minor, l.source.currency) : l.amount}{' '}
            {l.source.currency ?? t('moeda de origem desconhecida', 'unknown source currency')} · {l.date} · {l.id}
            {l.issue === 'invalid_rate' && t(' · cotação inválida', ' · invalid FX rate')}
            {l.issue === 'conflicting_currency' &&
              t(' · evidências divergentes', ' · conflicting currency evidence')}
          </li>
        ))}
      </ul>
    </div>
  )
}
