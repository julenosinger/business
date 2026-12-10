import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Modal, Field, inputCls } from '../ui'
import type { Account, TreasuryOp } from '@/lib/types'
import { attributable, payrollMonth, payrollNeedsProof } from '@/lib/payroll-payment'
import { activeObligations } from '@/lib/accounting/obligations'
import { readFeeReceipts } from '@/lib/accounting/gateway-burn-fee'
import { gatewayOperationProof, readDepositReceipt } from '@/lib/gateway-operation-proof'
import { gatewayChainIdOf } from '@/lib/network'
import { t } from '@/lib/i18n'
import { useCommittedStore as useStore } from '@/lib/committed-store'

export function PayrollReview({ account, op }: { account?: Account; op?: TreasuryOp }) {
  const { data, recoverSalary, verifyAndSettle, submitSalary } = useStore()
  const [open, setOpen] = useState(false),
    [document, setDocument] = useState(''),
    [hash, setHash] = useState(''),
    [busy, setBusy] = useState(false)
  const accrued = account && activeObligations(data.ledger, account.id).some((o) => o.subtype === 'payroll_payable')
  const run = async (fn: () => Promise<boolean>) => {
    setBusy(true)
    try {
      if (await fn())
        toast.success(
          t('Evidência registrada. Confira a situação atualizada.', 'Evidence recorded. Check the updated status.'),
        )
      else
        toast.info(
          t(
            'Sem alteração. Confira competência, documento, titularidade e evidência.',
            'No change. Check period, document, ownership and evidence.',
          ),
        )
    } catch {
      toast.error(t('Verificação indisponível. Tente novamente.', 'Verification unavailable. Retry.'))
    } finally {
      setBusy(false)
    }
  }
  const guarded = busy || document.trim().length < 3
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t('Revisar pagamento', 'Review payment')}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Conciliação do pagamento', 'Payment reconciliation')}
      >
        <div className="space-y-3 text-sm">
          {account && (
            <p>
              {account.description} · {payrollMonth(account)} · {account.amount} {account.currency}
            </p>
          )}
          {op && (
            <div className="break-all">
              <p>
                {t('Principal da operação', 'Operation principal')} · {op.amount} USDC · {op.status}
              </p>
              <p>
                {t('Depositante registrado', 'Recorded depositor')} · {op.wallet}
              </p>
              <p>
                {t('Beneficiário', 'Beneficiary')} · {op.recipient}
              </p>
              <p>{op.txHash}</p>
            </div>
          )}
          {!!op?.unallocatedAmount && (
            <p>
              {t('Excedente aguardando classificação autorizada', 'Excess awaiting authorized classification')} ·{' '}
              {op.unallocatedAmount} USDC
            </p>
          )}
          <Field label={t('Documento que fundamenta a ação', 'Document supporting this action')}>
            <input className={inputCls} value={document} onChange={(e) => setDocument(e.target.value)} />
          </Field>
          {account && !accrued && (
            <Button
              disabled={guarded}
              onClick={() => void run(async () => (await recoverSalary({ kind: 'salary_accrual', id: account.id, document })))}
            >
              {t('Autorizar obrigação salarial · D 5110 / C 2100', 'Authorize salary accrual · Dr 5110 / Cr 2100')}
            </Button>
          )}
          {op?.txHash && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const res = await verifyAndSettle(op.id, true)
                  return res.ok && res.status === 'confirmed'
                })
              }
            >
              {t('Verificar transferência on-chain', 'Verify on-chain transfer')}
            </Button>
          )}
          {op?.status === 'confirmed' && op.receiptEvidence?.gatewayProof && !attributable(data, op) && (
            <Button
              disabled={guarded}
              onClick={() => void run(async () => (await recoverSalary({ kind: 'funding_document', id: op.id, document })))}
            >
              {t('Atestar titularidade empresarial deste débito', 'Attest company ownership of this debit')}
            </Button>
          )}
          {op && account && accrued && attributable(data, op) && payrollNeedsProof(data, account) && (
            <Button
              disabled={guarded}
              onClick={() =>
                void run(async () =>
                  (await recoverSalary({ kind: 'salary_link', id: op.id, document, reads: await readFeeReceipts(op) })),
                )
              }
            >
              {t(
                'Vincular baixa original ao pagamento · D 2100 / C 1020',
                'Link original settlement to payment · Dr 2100 / Cr 1020',
              )}
            </Button>
          )}
          {op?.payrollAuthorization && !op.txHash && op.status !== 'failed' && (
            <>
              <Field label={t('Hash do envio já realizado', 'Existing submission hash')}>
                <input className={inputCls} value={hash} onChange={(e) => setHash(e.target.value.trim())} />
              </Field>
              <Button
                disabled={busy || !/^0x[0-9a-f]{64}$/i.test(hash)}
                onClick={() =>
                  void run(async () => {
                    const chain = gatewayChainIdOf(op.destChain ?? op.chain)
                    if (!chain) return false
                    const read = await readDepositReceipt(chain, hash)
                    if (
                      Number(read.block.timestamp) * 1000 < Date.parse(op.date) - 1000 ||
                      gatewayOperationProof({ ...op, txHash: hash }, chain, read).state !== 'confirmed'
                    )
                      return false
                    return (await submitSalary(op.id, { txHash: hash }))
                  })
                }
              >
                {t('Vincular comprovante à reserva', 'Attach receipt to reservation')}
              </Button>
              <Button
                disabled={guarded}
                onClick={() => void run(async () => (await recoverSalary({ kind: 'salary_not_submitted', id: op.id, document })))}
              >
                {t(
                  'Atestar que o envio não ocorreu e liberar obrigação',
                  'Attest non-submission and release obligation',
                )}
              </Button>
            </>
          )}
        </div>
      </Modal>
    </>
  )
}
