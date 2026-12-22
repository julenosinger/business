import type { Account, AdminMethod } from '@/lib/types'
import { t } from '@/lib/i18n'
import { fmtDate, formatMinorCurrency } from '@/lib/format'
import { fromNumber } from '@/lib/accounting/money'
import { methods } from '@/lib/service-payments'
import { Field, inputCls } from './ui'

const methodLabel = (method: AdminMethod) =>
  ({
    pix: 'Pix',
    dinheiro: t('Dinheiro', 'Cash'),
    cartao: t('Cartão', 'Card'),
    transfer: t('Transferência', 'Transfer'),
  })[method]

export function PaymentMethod({ method, change }: { method?: AdminMethod; change: (value?: AdminMethod) => void }) {
  return (
    <Field label={t('Forma de pagamento', 'Payment method')} required>
      <select
        name="paymentMethod"
        required
        className={inputCls}
        value={method ?? ''}
        onChange={(e) => change(methods.find((m) => m === e.target.value))}
      >
        <option value="">{t('Selecionar', 'Select')}</option>
        {methods.map((m) => (
          <option key={m} value={m}>
            {methodLabel(m)}
          </option>
        ))}
      </select>
    </Field>
  )
}

export function ExpenseHistory({ account }: { account: Account }) {
  const c = account.currency
  if (!c || !account.settlements?.length) return null
  return (
    <details className="mt-1 max-w-full text-xs text-muted">
      <summary className="cursor-pointer font-medium text-sky">
        {t('Histórico de baixas', 'Settlement history')} · {account.settlements.length}
      </summary>
      <ol className="space-y-1 py-1">
        {account.settlements.map((s) => {
          const amount = fromNumber(s.amount, c)
          return (
            <li key={s.id} className="break-words">
              {fmtDate(s.date)} · {amount !== null ? formatMinorCurrency(amount, c) : '—'} ·{' '}
              {s.rail || s.treasuryTx ? t('Tesouraria', 'Treasury') : t('Administrativa', 'Administrative')}
              {s.administrative && ' · ' + methodLabel(s.administrative.method)}
              <span className="block break-all">{s.administrative?.reference || s.operationId || s.id}</span>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
