import { accountBySubtype } from '@/lib/accounting/chart'
import { useCommittedStore } from '@/lib/committed-store'
import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { t } from '@/lib/i18n'
import { correctionFor, documentedFee, effectiveFee, serviceFees, type ServiceFee } from '@/lib/service-fees'
import { legacyFee } from '@/lib/service-fee-correction'
import type { ServiceCost } from '@/lib/service-costs'
import type { WorkOrder } from '@/lib/types'
import type { Commit } from './WorkPlan'
import { Button, Field, inputCls } from './ui'

export function feeLabel(kind?: ServiceFee) {
  if (!kind) return t('Classificação pendente', 'Classification pending')
  return {
    administrative: t('Taxa administrativa', 'Administrative fee'),
    banking: t('Tarifa bancária', 'Bank fee'),
    processing: t('Taxa de processamento', 'Processing fee'),
    tax: t('Imposto ou tributo', 'Tax or levy'),
    network: t('Taxa de rede', 'Network fee'),
    other: t('Outra taxa', 'Other fee'),
  }[kind]
}

type Fields = { serviceFee?: ServiceFee; directTax?: true }
export function FeeFields({
  value,
  change,
  actual,
}: {
  value: Fields
  change: (fields: Fields) => void
  actual: boolean
}) {
  const { data } = useCommittedStore()
  const k = value.serviceFee
  const account = k && accountBySubtype(data.ledger, serviceFees[k].account)
  const hint = k
    ? {
        administrative: t('Cobrança administrativa geral da ordem.', 'General administrative charge for this job.'),
        banking: t('Tarifa de banco ou serviço financeiro.', 'Charge for a bank or financial service.'),
        processing: t('Cartão, adquirente ou gateway de pagamento.', 'Card, acquirer or payment gateway fee.'),
        tax: t(
          'Somente tributo documentado que seja custo direto da ordem. Informe a referência do documento.',
          'Only a documented tax that is a direct cost of this job. Enter its document reference.',
        ),
        network: t(
          'Gas documentado. Informe o hash da transação na referência (0x e 64 dígitos hexadecimais). Registro declarado, sem verificação na rede.',
          'Documented gas. Enter the transaction hash as reference (0x and 64 hex digits). Merchant-declared, without on-chain verification.',
        ),
        other: t(
          'Outra cobrança operacional identificada. Descreva a natureza do custo.',
          'Another identified operating fee. Describe the charge.',
        ),
      }[k]
    : t(
        'Escolha pela natureza da cobrança. Sem classificação, salve como rascunho ou estimativa.',
        'Choose by the nature of the charge. You can save a draft or estimate without classifying it.',
      )
  return (
    <div className="space-y-2 rounded-xl border border-line bg-fill/5 p-3 sm:col-span-2">
      <Field label={t('Tipo de taxa', 'Fee type')}>
        <select
          className={inputCls}
          name="serviceFee"
          value={k ?? ''}
          onChange={(e) => change({ serviceFee: (e.target.value as ServiceFee) || undefined, directTax: undefined })}
        >
          <option value="">{feeLabel()}</option>
          {(Object.keys(serviceFees) as ServiceFee[]).map((key) => (
            <option value={key} key={key}>
              {feeLabel(key)}
            </option>
          ))}
        </select>
      </Field>
      <p aria-live="polite" className="text-xs leading-relaxed text-muted">
        {hint}
        {k && (
          <span className="mt-1 block font-medium text-ink">
            {account
              ? t('Conta contábil', 'Ledger account') + ' · ' + account.code
              : t(
                  'Conta indisponível. Confira o plano de contas.',
                  'Account unavailable. Check the chart of accounts.',
                )}
          </span>
        )}
      </p>
      {actual && k === 'tax' && (
        <label className="flex items-start gap-2 text-sm text-ink">
          <input
            name="directTax"
            type="checkbox"
            className="mt-1"
            checked={!!value.directTax}
            onChange={(e) => change({ directTax: e.target.checked || undefined })}
          />
          {t(
            'Confirmo que é custo direto desta OS, sem retenção ou crédito a recuperar.',
            'I confirm this is a direct job cost, neither withheld nor recoverable.',
          )}
        </label>
      )}
    </div>
  )
}

export function FeeRecord({ o, r, submit, busy }: { o: WorkOrder; r: ServiceCost; submit: Commit; busy: boolean }) {
  const [choice, set] = useState<Fields>({})
  const [reason, why] = useState('')
  const [evidence, ref] = useState('')
  const c = correctionFor(o, r.id)
  const k = effectiveFee(o, r)
  const pending = !k || (r.actual && r.state === 'draft' && !documentedFee(k, r.reference, r.directTax))
  return (
    <div className="text-xs" data-fee={k ?? 'pending'}>
      <span className={pending ? 'font-medium text-warn' : 'font-medium text-ink'}>
        {feeLabel(k)}
        {pending && k && ' · ' + feeLabel()}
      </span>
      {c && (
        <span className="ml-2 break-all text-muted">
          {c.fromCode} → {c.toCode} · {c.journalId ?? c.originalJournal} · {c.reason} · {c.evidence}
        </span>
      )}
      {r.source === 'bill' && (
        <span className="ml-2 text-muted">
          {t('Rateio vinculado ao lançamento original.', 'Allocation linked to the original entry.')}
        </span>
      )}
      {!k && legacyFee(r) && r.state === 'posted' && o.status !== 'canceled' && (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium text-sky">
            {t('Classificar com comprovante', 'Classify with evidence')}
          </summary>
          <div className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
            <p className="text-xs text-muted sm:col-span-2">
              {t(
                'O lançamento original fica preservado. Se a conta mudar, será criado um ajuste na data de hoje, sem baixa.',
                'The original entry stays intact. Changing accounts posts an adjustment dated today without settling the bill.',
              )}
            </p>
            <FeeFields value={choice} change={(fields) => set({ ...choice, ...fields })} actual />
            <Field label={t('Motivo', 'Reason')}>
              <input
                className={inputCls}
                name="feeReason"
                maxLength={300}
                value={reason}
                onChange={(e) => why(e.target.value)}
              />
            </Field>
            <Field label={t('Referência do comprovante', 'Evidence reference')}>
              <input
                className={inputCls}
                name="feeEvidence"
                maxLength={160}
                value={evidence}
                onChange={(e) => ref(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              small
              disabled={
                busy ||
                !choice.serviceFee ||
                reason.trim().length < 3 ||
                evidence.trim().length < 3 ||
                !documentedFee(choice.serviceFee, evidence.trim(), choice.directTax)
              }
              onClick={uiAction(async () => {
                if (choice.serviceFee)
                  await submit({
                    kind: 'classify',
                    id: r.id,
                    ...choice,
                    serviceFee: choice.serviceFee,
                    reason,
                    evidence,
                  })
              })}
            >
              {t('Confirmar classificação', 'Confirm classification')}
            </Button>
          </div>
        </details>
      )}
    </div>
  )
}
