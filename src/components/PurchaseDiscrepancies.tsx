import { FileCheck } from 'lucide-react'
import { useState } from 'react'
import { Button, Field, inputCls, Modal } from '@/components/ui'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { formatMinorCurrency, fmtDate } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNetwork } from '@/lib/network'
import { purchaseDiscrepancy, type PurchaseDiscrepancyStatus } from '@/lib/purchase-discrepancy'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { Account } from '@/lib/types'

const statusLabel = (status?: PurchaseDiscrepancyStatus) => {
  switch (status) {
    case 'negotiating': return t('Em negociação', 'In negotiation')
    case 'maintained': return t('Cobrança mantida', 'Original charge retained')
    case 'discounted': return t('Abatimento confirmado', 'Discount confirmed')
    default: return t('A decidir', 'Awaiting decision')
  }
}

export function PurchaseDiscrepancies({ accounts }: { accounts: Account[] }) {
  const { data } = useStore()
  const network = useNetwork()
  const [selected, setSelected] = useState<string>()
  const rows = accounts.flatMap(account => {
    const plan = purchaseDiscrepancy(data, account, network)
    return plan ? [{ account, plan }] : []
  })
  const chosen = rows.find(row => row.account.id === selected)
  if (!rows.length) return null

  return <TCard className="p-4 sm:p-5">
    <PanelTitle icon={<FileCheck size={18} />} title={t('Diferenças de recebimento', 'Receiving discrepancies')} />
    <ul className="mt-2 divide-y divide-line">
      {rows.map(({ account, plan }) => <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div>
          <p className="text-sm font-semibold">{account.contactName} · {account.sourceId}</p>
          <p className="text-xs text-subtle">{formatMinorCurrency(plan.difference, plan.currency)} · {statusLabel(plan.latest?.status)}</p>
        </div>
        <Button small variant="ghost" onClick={() => setSelected(account.id)}>{t('Ver diferença', 'View discrepancy')}</Button>
      </li>)}
    </ul>
    {chosen && <DiscrepancyModal key={chosen.account.id} {...chosen} onClose={() => setSelected(undefined)} />}
  </TCard>
}

function DiscrepancyModal({ account, plan, onClose }: {
  account: Account
  plan: NonNullable<ReturnType<typeof purchaseDiscrepancy>>
  onClose: () => void
}) {
  const { resolvePurchaseDiscrepancy } = useStore()
  const [status, setStatus] = useState<PurchaseDiscrepancyStatus>('negotiating')
  const [reference, setReference] = useState('')
  const [discount, setDiscount] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const format = (minor: bigint | string) => formatMinorCurrency(BigInt(minor), plan.currency)
  const save = async () => {
    if (saving) return
    setSaving(true)
    const ok = await resolvePurchaseDiscrepancy(account.id, { status, reference, discount })
    setSaving(false)
    if (!ok) setError(t('Não foi possível registrar. Confira o valor e a situação da conta.', 'Could not save. Check the amount and bill status.'))
    else onClose()
  }

  return <Modal open title={t('Diferença de recebimento', 'Receiving discrepancy')} subtitle={account.sourceId} onClose={onClose}>
    <div className="space-y-3">
      <p className="text-sm">{t('Valor original', 'Original amount')} <b>{format(plan.original)}</b> · {t('Diferença apurada', 'Calculated discrepancy')} <b>{format(plan.difference)}</b></p>
      {plan.history.length > 0 && <ul className="space-y-2 rounded-xl border border-line p-3">
        {plan.history.map((record, index) => <li key={index} className="text-sm">
          <p className="font-semibold">{statusLabel(record.status)} · {fmtDate(record.at.slice(0, 10))}</p>
          <p>{record.reference}</p>
          {record.status === 'discounted' && <p>{t('Abatimento', 'Discount')} {format(record.discountMinor)} · {t('Saldo', 'Balance')} {format(record.balanceMinor)}</p>}
        </li>)}
      </ul>}
      {plan.editable ? <>
        <Field label={t('Decisão', 'Decision')}>
          <select className={inputCls} value={status} onChange={event => setStatus(event.target.value as PurchaseDiscrepancyStatus)}>
            <option value="negotiating">{statusLabel('negotiating')}</option>
            <option value="maintained">{statusLabel('maintained')}</option>
            <option value="discounted">{statusLabel('discounted')}</option>
          </select>
        </Field>
        {status === 'discounted' && <Field label={t('Valor confirmado pelo fornecedor', 'Amount confirmed by supplier')}
          hint={t('O abatimento deve caber na diferença apurada e deixar saldo a pagar.', 'The discount must fit within the discrepancy and leave a payable balance.')}>
          <input inputMode="decimal" className={inputCls} value={discount} onChange={event => setDiscount(event.target.value)} />
        </Field>}
        <Field label={t('Motivo ou referência do fornecedor', 'Reason or supplier reference')} required>
          <textarea className={inputCls} value={reference} maxLength={300} onChange={event => setReference(event.target.value)} />
        </Field>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        <Button disabled={saving || reference.trim().length < 3} onClick={() => void save()}>
          {status === 'discounted' ? t('Confirmar abatimento', 'Confirm discount') : t('Registrar decisão', 'Record decision')}
        </Button>
      </> : !plan.history.length && <p className="text-sm text-muted">{t('Esta conta está indisponível para ajuste.', 'This payable is unavailable for adjustment.')}</p>}
    </div>
  </Modal>
}
