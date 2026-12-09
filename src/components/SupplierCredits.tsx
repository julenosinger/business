import { useState } from 'react'
import { Wallet } from 'lucide-react'
import { Button, Field, inputCls, Modal } from '@/components/ui'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { formatMinorCurrency } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNetwork } from '@/lib/network'
import { useStore } from '@/lib/store'
import { creditTargetBalance, supplierCreditPlan } from '@/lib/supplier-credit'
import type { Account } from '@/lib/types'

export function SupplierCredits({ accounts }: { accounts: Account[] }) {
  const { data } = useStore()
  const network = useNetwork()
  const [selected, setSelected] = useState<string>()
  const rows = accounts.flatMap(source => {
    const plan = supplierCreditPlan(data, source, network)
    return plan ? [{ source, plan }] : []
  })
  const chosen = rows.find(row => row.source.id === selected)
  if (!rows.length) return null
  return <TCard className="p-4 sm:p-5">
    <PanelTitle icon={<Wallet size={18} />} title={t('Créditos de fornecedores', 'Supplier credits')} />
    <ul className="mt-2 divide-y divide-line">
      {rows.map(({ source, plan }) => <li key={source.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div>
          <p className="text-sm font-semibold">{plan.supplier.name} · {source.sourceId}</p>
          <p className="text-xs text-subtle">{plan.credit
            ? t('Saldo disponível', 'Available balance') + ' · ' + formatMinorCurrency(plan.available, plan.currency)
            : t('Aguardando confirmação do fornecedor', 'Awaiting supplier confirmation')}</p>
        </div>
        <Button small variant="ghost" onClick={() => setSelected(source.id)}>{t('Ver crédito', 'View credit')}</Button>
      </li>)}
    </ul>
    {chosen && <CreditModal key={chosen.source.id} {...chosen} accounts={accounts} onClose={() => setSelected(undefined)} />}
  </TCard>
}

function CreditModal({ source, plan, accounts, onClose }: {
  source: Account
  plan: NonNullable<ReturnType<typeof supplierCreditPlan>>
  accounts: Account[]
  onClose: () => void
}) {
  const { data, confirmSupplierCredit, applyCreditToPurchase } = useStore()
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [operation] = useState(() => crypto.randomUUID())
  const targets = plan.credit && plan.available > 0n ? accounts.flatMap(account => {
    const balance = creditTargetBalance(data, source, account)
    return balance === null ? [] : [{ account, balance }]
  }) : []
  const fmt = (value: bigint) => formatMinorCurrency(value, plan.currency)
  const submit = async () => {
    setBusy(true)
    setError(false)
    const ok = plan.credit
      ? await applyCreditToPurchase(source.id, target, amount, operation)
      : await confirmSupplierCredit(source.id, amount, reference)
    setBusy(false)
    if (ok) onClose()
    else setError(true)
  }
  const showForm = !plan.credit || targets.length > 0

  return <Modal open title={t('Crédito de fornecedor', 'Supplier credit')} subtitle={source.sourceId} onClose={onClose}>
    <div className="space-y-3">
      <p className="text-sm">{plan.credit ? t('Disponível', 'Available') : t('Valor máximo', 'Maximum amount')} · <b>{fmt(plan.credit ? plan.available : plan.max)}</b></p>
      {plan.credit && <p className="text-sm text-muted">{plan.credit.reference}</p>}
      {plan.applications.length > 0 && <ul className="text-sm">
        {plan.applications.map(event => <li key={event.id}>
          {String(event.payload.purchaseId)} · {fmt(BigInt(event.amountMinor))} · {event.accountingDate}
        </li>)}
      </ul>}
      {plan.credit && plan.available > 0n && !targets.length && <p className="text-sm text-muted">
        {t('Nenhuma compra recebida e em aberto deste fornecedor está disponível para aplicar o crédito.',
          'No received, open purchase from this supplier is available for this credit.')}
      </p>}
      {showForm && <>
        {plan.credit ? <Field label={t('Compra para aplicar o crédito', 'Purchase to apply credit to')}>
          <select className={inputCls} value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">{t('Selecione uma compra', 'Select a purchase')}</option>
            {targets.map(({ account, balance }) => <option key={account.id} value={account.id}>
              {account.sourceId} · {fmt(balance)}
            </option>)}
          </select>
        </Field> : <Field label={t('Referência da confirmação do fornecedor', 'Supplier confirmation reference')} required>
          <input className={inputCls} maxLength={300} value={reference} onChange={e => setReference(e.target.value)} />
        </Field>}
        <Field label={t('Valor do crédito', 'Credit amount')}>
          <input className={inputCls} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        {error && <p role="alert" className="text-sm text-bad">
          {t('Não foi possível salvar. Confira o saldo, o valor informado e a situação da compra.',
            'Could not save. Check the balance, entered amount and purchase status.')}
        </p>}
        <Button disabled={busy || !amount.trim() || (plan.credit ? !target : reference.trim().length < 3)} onClick={() => void submit()}>
          {plan.credit ? t('Aplicar crédito', 'Apply credit') : t('Confirmar crédito', 'Confirm credit')}
        </Button>
      </>}
    </div>
  </Modal>
}
