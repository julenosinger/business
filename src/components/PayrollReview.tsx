import { useState } from 'react'
import { toast } from 'sonner'
import type { Account, AppData, CurrencyCode, Employee } from '@/lib/types'
import { t } from '@/lib/i18n'
import { uiAction } from '@/lib/ui-action'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { addMonthsIso, isValidIso } from '@/lib/dates'
import { fmtDate, formatCurrency, formatMinorCurrency, monthTitle, originalMoney } from '@/lib/format'
import { payrollNeedsProof } from '@/lib/payroll-payment'
import { payrollTerms, payrollTotals, pendingPayroll, salaryPosting } from '@/lib/payroll-review'
import { Badge, Button, Modal, Field } from './ui'
import { DateField } from './DateField'

export function salaryTotal(team: Employee[], currency: CurrencyCode) {
  const totals = payrollTotals(team, currency)
  if (!totals) return t('Revisar valores', 'Review amounts')
  return [...totals].map(([c, minor]) => formatMinorCurrency(minor, c)).join(' · ') || formatCurrency(0, currency)
}

export function salaryState(data: AppData, a: Account) {
  if (a.canceledAt) return t('Cancelada', 'Canceled')
  if (payrollNeedsProof(data, a)) return t('Baixa em revisão', 'Settlement under review')
  if (a.status === 'paid')
    return a.treasuryTx && a.settlements?.some((s) => s.verified)
      ? t('Pagamento verificado', 'Payment verified')
      : t('Baixa administrativa', 'Administrative settlement')
  return a.settlements?.length ? t('Parcial', 'Partial') : t('A pagar', 'Payable')
}

export function PayrollLinks({ accounts }: { accounts: Account[] }) {
  const { data } = useCommittedStore()
  if (!accounts.length) return null
  return (
    <details className="mt-4 border-t border-line pt-3 text-sm">
      <summary className="cursor-pointer font-semibold text-sky">
        {t('Obrigações e lançamentos', 'Liabilities and journal entries')} · {accounts.length}
      </summary>
      <ul className="divide-y divide-line">
        {accounts.map((a) => {
          const posted = salaryPosting(data, a)
          return (
            <li key={a.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {a.contactName} · {originalMoney(a.amount, a.currency)}
                </strong>
                <Badge tone={posted ? 'ok' : 'warn'}>
                  {posted ? t('Apropriada', 'Accrued') : t('Conferir lançamento', 'Check posting')}
                </Badge>
              </div>
              <p>
                {salaryState(data, a)} · {t('Vencimento', 'Due date')} {fmtDate(a.dueDate)}
              </p>
              <div className="break-all text-xs text-muted">
                <p>
                  {t('Contas a pagar', 'Accounts payable')} · {a.id}
                </p>
                {posted && (
                  <>
                    <p>
                      {t('Evento', 'Event')} · {posted.event.id}
                    </p>
                    <p>
                      {t('Lançamento', 'Journal')} · {posted.journal.id} · {fmtDate(posted.journal.accountingDate)}
                    </p>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

export function PayrollReview({ month, onClose }: { month: string; onClose: () => void }) {
  const { data, runPayroll } = useCommittedStore()
  const network = useNetwork()
  const [team] = useState(() => pendingPayroll(data, network, month))
  const [currency] = useState(data.settings.currency)
  const [selected, setSelected] = useState(() => team.map((e) => e.id))
  const [due, setDue] = useState(() => addMonthsIso(month + '-05', 1))
  const [review, setReview] = useState(false)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const rows = team.filter((e) => selected.includes(e.id))
  const terms = rows.map((e) => ({ id: e.id, terms: payrollTerms(e, currency) }))
  const stale = pendingPayroll(data, network, month, terms).length !== rows.length
  return (
    <Modal
      open
      size="form"
      title={review ? t('Confirmar folha', 'Confirm payroll') : t('Preparar folha', 'Prepare payroll')}
      subtitle={monthTitle(month)}
      onClose={onClose}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          {review
            ? t(
                'Registra despesa de folha a débito e salários a pagar a crédito. Não movimenta caixa nem envia pagamentos.',
                'Debits payroll expense and credits payroll payable. No cash movement or payment.',
              )
            : t(
                'Selecione os funcionários ativos admitidos até o fim da competência e sem obrigação neste mês.',
                'Select active employees hired by month-end without a liability for this period.',
              )}
        </p>
        {!team.length && (
          <p role="status">
            {t(
              'Sem novas obrigações disponíveis. Confira admissões, salários, integrações e a folha já lançada.',
              'No new liabilities available. Check hire dates, salaries, integrations and existing payroll.',
            )}
          </p>
        )}
        <ul className="divide-y divide-line">
          {(review ? rows : team).map((e) => (
            <li key={e.id}>
              <label className="flex items-center gap-3 py-3">
                {!review && (
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={selected.includes(e.id)}
                    onChange={(ev) =>
                      setSelected(ev.target.checked ? [...selected, e.id] : selected.filter((id) => id !== e.id))
                    }
                  />
                )}
                <span className="min-w-0 flex-1 break-words">
                  {e.name}
                  <span className="block text-xs text-muted">
                    {[e.registration, e.department, e.costCenter].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <strong className="num text-sm">{formatCurrency(e.salary, e.salaryCurrency ?? currency)}</strong>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-fill/5 p-3 font-semibold">
          <span>
            {t('Total selecionado', 'Selected total')} ({rows.length})
          </span>
          <span className="num">{salaryTotal(rows, currency)}</span>
        </div>
        {review ? (
          <p>
            {t('Vencimento', 'Due date')} · {fmtDate(due)}
          </p>
        ) : (
          <Field label={t('Vencimento', 'Due date')}>
            <DateField value={due} onChange={setDue} />
          </Field>
        )}
        {(stale || error) && (
          <p role="alert" className="text-sm text-bad">
            {t(
              'Nada lançado nesta tentativa. Reabra a folha e confira os dados, a competência e o período contábil.',
              'Nothing posted in this attempt. Reopen payroll and check employee details, month and accounting period.',
            )}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={review ? () => setReview(false) : onClose}>
            {review ? t('Voltar', 'Back') : t('Cancelar', 'Cancel')}
          </Button>
          {!review ? (
            <Button disabled={!rows.length || stale || !isValidIso(due)} onClick={() => setReview(true)}>
              {t('Revisar folha', 'Review payroll')}
            </Button>
          ) : (
            <Button
              disabled={busy || stale || error}
              onClick={uiAction(async () => {
                if (busy) return
                setBusy(true)
                try {
                  const n = await runPayroll(month, due, terms)
                  if (n !== rows.length) {
                    setError(true)
                    return
                  }
                  toast.success(
                    n === 1
                      ? t('Folha lançada · 1 obrigação.', 'Payroll accrued · 1 liability.')
                      : t(`Folha lançada · ${n} obrigações.`, `Payroll accrued · ${n} liabilities.`),
                  )
                  onClose()
                } finally {
                  setBusy(false)
                }
              })}
            >
              {t('Confirmar apropriação', 'Confirm accrual')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
