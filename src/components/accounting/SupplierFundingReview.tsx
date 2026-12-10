import { useState } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { readDepositReceipt, gatewayOperationProof } from '@/lib/gateway-operation-proof'
import { supplierFundingPlan } from '@/lib/accounting/supplier-funding'
import { supplierRecipients, evidenceUsedElsewhere } from '@/lib/supplier-payment'
import { gatewayChainIdOf } from '@/lib/network'
import type { TreasuryOp } from '@/lib/types'
import { Button, Modal, Field, inputCls } from '../ui'
import { SupplierRecipient } from '../SupplierRecipient'

export function SupplierFundingReview({ op }: { op: TreasuryOp }) {
  const { data, correctSupplierFunding, chooseSupplierRecipient, noteSeparateSupplierPayment } = useStore()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [single, setSingle] = useState(false)
  const [document, setDocument] = useState('')
  const [status, setStatus] = useState('')
  const plan = supplierFundingPlan(data, op)
  const account = data.accounts.find((a) => a.id === op.accountId)
  const chain = gatewayChainIdOf(op.destChain ?? op.chain)
  const run = async (apply: boolean) => {
    if (!chain || !op.txHash || busy) return
    setBusy(true)
    try {
      const read = await readDepositReceipt(chain, op.txHash)
      if (gatewayOperationProof(op, chain, read).state !== 'confirmed') {
        setStatus(
          t('Evidência insuficiente. Pagamento em revisão.', 'Insufficient evidence. Payment remains under review.'),
        )
      } else if (!apply) {
        setStatus(
          t('Transferência Gateway confirmada no bloco', 'Gateway transfer confirmed in block') +
            ' ' +
            read.block.number,
        )
      } else if (await correctSupplierFunding(op.id, read, single, document)) {
        toast.success(t('Reclassificação registrada no Razão.', 'Funding correction posted to the ledger.'))
        setOpen(false)
      } else
        setStatus(
          t(
            'Nenhuma alteração aplicada. Confira o período, a evidência e a baixa atual.',
            'No change applied. Check the period, evidence and current settlement.',
          ),
        )
    } catch {
      setStatus(t('Consulta indisponível. Tente novamente.', 'Verification unavailable. Retry.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="ghost"
        onClick={() => {
          setOpen(true)
          setSingle(false)
          setDocument('')
          setStatus('')
        }}
      >
        {t('Revisar baixa do fornecedor', 'Review supplier settlement')}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('Baixa do fornecedor', 'Supplier settlement')}>
        <div className="space-y-3 text-sm">
          <p>
            {account?.sourceId} · {account?.description} · {op.amount} USDC
          </p>
          <p className="break-all">
            {t('Evidência Gateway', 'Gateway evidence')} · {op.txHash}
          </p>
          {plan && (
            <p>
              {t('Lançamento original', 'Original entry')} · {plan.original.id} · D 2000 / C 1000
            </p>
          )}
          <SupplierRecipient
            candidates={supplierRecipients(data, account?.id, op.recipient ?? '', op.destChain ?? op.chain)}
            selected={op.recipientSupplierId}
            choose={(id) =>
              void chooseSupplierRecipient(op.id, id || undefined).then((ok) => {
                if (!ok) setStatus(t('Vínculo não salvo.', 'Recipient link was not saved.'))
              })
            }
          />
          <Button variant="subtle" disabled={!chain || !op.txHash || busy} onClick={() => void run(false)}>
            {t('Verificar on-chain', 'Verify on-chain')}
          </Button>
          {plan && !plan.closed && !plan.corrected ? (
            <>
              <p>
                {t('Correção proposta', 'Proposed correction')} · D 1000 / C 1020 · {op.amount} USDC
              </p>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />
                {t(
                  'Conferi a baixa original e a documentação. Houve um único pagamento, pela Gateway.',
                  'I reviewed the original settlement and supporting records. There was one payment, through Gateway.',
                )}
              </label>
              <Field label={t('Referência documental', 'Supporting reference')}>
                <input
                  className={inputCls}
                  value={document}
                  maxLength={1000}
                  onChange={(e) => setDocument(e.target.value)}
                />
              </Field>
              <Button disabled={busy || !single || document.trim().length < 3} onClick={() => void run(true)}>
                {t('Autorizar reclassificação', 'Authorize funding correction')}
              </Button>
              <Button
                variant="ghost"
                disabled={busy || single || document.trim().length < 3}
                onClick={() =>
                  void noteSeparateSupplierPayment(op.id, document).then((recorded) => {
                    if (recorded) {
                      toast.info(
                        t(
                          'Pagamento separado documentado. O valor continua sem alocação.',
                          'Separate payment documented. The amount remains unallocated.',
                        ),
                      )
                      setOpen(false)
                    }
                  })
                }
              >
                {t('Registrar que também houve pagamento em dinheiro', 'Record a separate cash payment')}
              </Button>
            </>
          ) : (
            <p>
              {op.supplierSeparatePayment
                ? t(
                    'Pagamento em dinheiro separado documentado. Revisar a destinação do valor Gateway.',
                    'A separate cash payment was documented. Review the allocation of the Gateway payment.',
                  )
                : plan?.closed
                  ? t('Período contábil encerrado.', 'Accounting period closed.')
                  : evidenceUsedElsewhere(data, op)
                    ? t('A evidência também consta em outra operação.', 'Another operation references this evidence.')
                    : t(
                        'Confira a baixa original e a possível existência de dois pagamentos.',
                        'Review the original settlement and the possibility of two payments.',
                      )}
            </p>
          )}
          <p className="text-muted">
            {t(
              'Se também houve pagamento em dinheiro, preserve ambas as movimentações para classificação.',
              'If a separate cash payment occurred, retain both movements for classification.',
            )}
          </p>
          <p role="status">{status}</p>
        </div>
      </Modal>
    </>
  )
}
