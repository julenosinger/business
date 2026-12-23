import { useState } from 'react'
import { Wallet } from 'lucide-react'
import { Button, Field, inputCls, Modal } from '@/components/ui'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { formatMinorCurrency } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNetwork } from '@/lib/network'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { creditTargetBalance, reversibleCreditApplication, supplierCreditPlan, type SupplierRefundAction } from '@/lib/supplier-credit'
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
      <CreditApplications source={source} plan={plan} />
      {plan.credit && plan.available > 0n && !targets.length && <p className="text-sm text-muted">
        {t('Nenhuma compra recebida e em aberto deste fornecedor está disponível para aplicar o crédito.',
          'No received, open purchase from this supplier is available for this credit.')}
      </p>}
      {plan.credit && <SupplierRefunds source={source} plan={plan} />}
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

function CreditApplications({ source, plan }: { source: Account; plan: NonNullable<ReturnType<typeof supplierCreditPlan>> }) {
  const { data, reverseSupplierCredit } = useStore()
  const [selected, setSelected] = useState<string>()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const applications = plan.applications.filter(event => !event.payload.supplierRefundId)
  if (!applications.length && !plan.reversedApplications.length) return null

  const reverse = async (eventId: string) => {
    setBusy(true)
    const ok = await reverseSupplierCredit(source.id, eventId, reason)
    setBusy(false)
    setError(!ok)
    if (ok) { setSelected(undefined); setReason('') }
  }

  return <section className="space-y-2">
    <h3 className="text-sm font-semibold">{t('Histórico de aplicações', 'Application history')}</h3>
    <ul className="space-y-2 text-sm">
      {applications.map(event => <li key={event.id} className="space-y-2 rounded-lg border border-line p-2">
        <p>{String(event.payload.purchaseId)} · {formatMinorCurrency(BigInt(event.amountMinor), plan.currency)} · {event.accountingDate}</p>
        {reversibleCreditApplication(data, source, event) && (selected === event.id ? <>
          <Field label={t('Motivo do estorno', 'Reversal reason')} required>
            <textarea className={inputCls} value={reason} maxLength={300} onChange={e => setReason(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button small disabled={busy || reason.trim().length < 3} onClick={() => void reverse(event.id)}>
              {t('Confirmar estorno', 'Confirm reversal')}
            </Button>
            <Button small variant="ghost" disabled={busy} onClick={() => { setSelected(undefined); setError(false) }}>
              {t('Voltar', 'Back')}
            </Button>
          </div>
        </> : <Button small variant="ghost" disabled={busy} onClick={() => { setSelected(event.id); setReason(''); setError(false) }}>
          {t('Estornar aplicação', 'Reverse application')}
        </Button>)}
      </li>)}
      {plan.reversedApplications.map(({ event, reversal }) => <li key={event.id} className="rounded-lg border border-line p-2">
        <p>{String(event.payload.purchaseId)} · {formatMinorCurrency(BigInt(event.amountMinor), plan.currency)} · {t('Estornado', 'Reversed')}</p>
        <p className="text-muted">{reversal.postedAt.slice(0, 10)} · {reversal.postedBy.id} · {reversal.reason}</p>
      </li>)}
    </ul>
    {error && <p role="alert" className="text-sm text-bad">{t('Estorno indisponível. Confira a situação da conta e do período contábil.',
      'Reversal unavailable. Check the payable and accounting period.')}</p>}
  </section>
}

function SupplierRefunds({ source, plan }: { source: Account; plan: NonNullable<ReturnType<typeof supplierCreditPlan>> }) {
  const { recordSupplierRefund } = useStore()
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [selected, setSelected] = useState<string>()
  const [evidence, setEvidence] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const execute = async (action: SupplierRefundAction) => {
    setBusy(true)
    setError(false)
    const ok = await recordSupplierRefund(source.id, action)
    setBusy(false)
    if (!ok) setError(true)
    else {
      setSelected(undefined)
      setEvidence('')
      if (action.kind === 'request') {
        setAmount('')
        setReference('')
        setRequestId(crypto.randomUUID())
      }
    }
  }
  return <section className="space-y-3 rounded-xl border border-line p-3">
    <h3 className="font-semibold">{t('Reembolsos', 'Refunds')}</h3>
    {plan.reserved > 0n && <p className="text-sm text-muted">
      {t('Reservado para reembolso', 'Reserved for refunds')} · {formatMinorCurrency(plan.reserved, plan.currency)}
    </p>}
    {plan.refunds.map(refund => <div key={refund.id} className="space-y-2 border-b border-line pb-2 text-sm">
      <p>{formatMinorCurrency(BigInt(refund.amountMinor), plan.currency)} · {refund.status === 'pending'
        ? t('Pendente', 'Pending') : refund.status === 'confirmed' ? t('Recebido', 'Received') : t('Cancelado', 'Canceled')}</p>
      <p className="text-muted">{refund.reference}{refund.paymentReference && ' · ' + refund.paymentReference}</p>
      {refund.status === 'pending' && (selected === refund.id ? <>
        <Field label={t('Referência do dinheiro recebido', 'Reference for funds received')}>
          <input className={inputCls} value={evidence} maxLength={300} onChange={event => setEvidence(event.target.value)} />
        </Field>
        <Button small disabled={busy || evidence.trim().length < 3}
          onClick={() => void execute({ kind: 'confirm', refundId: refund.id, reference: evidence })}>
          {t('Confirmar entrada', 'Confirm receipt of funds')}
        </Button>
      </> : <div className="flex flex-wrap gap-2">
        <Button small variant="ghost" disabled={busy} onClick={() => { setSelected(refund.id); setEvidence('') }}>{t('Registrar recebimento', 'Record receipt')}</Button>
        <Button small variant="ghost" disabled={busy} onClick={() => void execute({ kind: 'cancel', refundId: refund.id })}>{t('Cancelar solicitação', 'Cancel request')}</Button>
      </div>)}
    </div>)}
    {plan.available > 0n && <>
      <Field label={t('Valor a reembolsar', 'Refund amount')}>
        <input className={inputCls} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
      </Field>
      <Field label={t('Referência da solicitação', 'Request reference')}>
        <input className={inputCls} maxLength={300} value={reference} onChange={event => setReference(event.target.value)} />
      </Field>
      <Button small variant="ghost" disabled={busy || !amount.trim() || reference.trim().length < 3}
        onClick={() => void execute({ kind: 'request', refundId: requestId, amount, reference })}>
        {t('Reservar para reembolso', 'Reserve for refund')}
      </Button>
    </>}
    {error && <p role="alert" className="text-sm text-bad">{t('Não foi possível registrar. Confira o saldo, a referência e a situação do reembolso.',
      'Could not save. Check the balance, reference and refund status.')}</p>}
  </section>
}
