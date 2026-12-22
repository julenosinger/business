import {physicalLines} from '@/lib/order-builder'
import { useState } from 'react'
import { Button, Field, Modal, inputCls } from '../ui'
import { useCommittedStore } from '@/lib/committed-store'
import { t } from '@/lib/i18n'
import { uiAction } from '@/lib/ui-action'
import type { CostEvidence } from '@/lib/accounting/documented-cogs'
import type { CurrencyCode, Sale } from '@/lib/types'

export function LegacyCogsReview({ sale }: { sale: Sale }) {
  const { data, recoverSaleCosts } = useCommittedStore()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [rows, setRows] = useState(() =>
    physicalLines(sale.items.filter(i=>i.costPending && i.productId))
      .map((i) => ({
        productId: i.productId,
        quantity: i.qty,
        document: '',
        unitCost: '',
        currency: '' as CurrencyCode | '',
      })),
  )
  const change = (id: string, patch: Partial<(typeof rows)[number]>) =>
    setRows((current) => current.map((row) => (row.productId === id ? { ...row, ...patch } : row)))
  const eligible =
    Boolean(data.settings.owner.trim()) &&
    rows.length > 0 &&
    rows.every((row) => row.currency && row.document.trim().length >= 3 && row.unitCost.trim()) &&
    reason.trim().length >= 3
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t('Documentar CMV', 'Document COGS')}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Recuperar CMV documentado', 'Recover documented COGS')}
      >
        <div className="space-y-3">
          <p>
            {sale.id} · {sale.date} · {sale.currency}
          </p>
          <p>{t('Responsável pela revisão', 'Reviewer')} · {data.settings.owner.trim() || t('Informe o responsável em Configurações.', 'Enter the reviewer in Settings.')}</p>
          {rows.map((row) => (
            <fieldset key={row.productId} className="space-y-2">
              <legend>
                {sale.items.find((i) => i.productId === row.productId)?.name} · {row.quantity}
              </legend>
              <Field label={t('Custo unitário original', 'Original unit cost')}>
                <input
                  className={inputCls}
                  inputMode="decimal"
                  value={row.unitCost}
                  onChange={(e) => change(row.productId, { unitCost: e.target.value.replace(',', '.') })}
                />
              </Field>
              <Field label={t('Moeda comprovada', 'Documented currency')}>
                <select
                  className={inputCls}
                  value={row.currency}
                  onChange={(e) => change(row.productId, { currency: e.target.value as CurrencyCode })}
                >
                  <option value="">—</option>
                  {['USDC', 'BRL', 'USD', 'EUR'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label={t('Referência documental', 'Document reference')}>
                <input
                  className={inputCls}
                  value={row.document}
                  onChange={(e) => change(row.productId, { document: e.target.value })}
                />
              </Field>
            </fieldset>
          ))}
          <Field label={t('Justificativa', 'Recovery reason')}>
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <p>
            {t(
              'O lançamento debita CMV e credita estoque na competência da venda. A quantidade física permanece a mesma.',
              'The entry debits COGS and credits inventory in the sale period. Physical quantity stays the same.',
            )}
          </p>
          <Button
            disabled={busy || !eligible}
            onClick={uiAction(async () => {
              setBusy(true)
              try {
                const id = await recoverSaleCosts({
                  saleId: sale.id,
                  accountingDate: sale.date,
                  reason,
                  evidence: rows as CostEvidence[],
                })
                if (id) setOpen(false)
                else
                  setMessage(
                    t(
                      'Confira os documentos, o câmbio histórico, as devoluções e o período no Razão.',
                      'Review the documentation, historical FX, returns and ledger period.',
                    ),
                  )
              } finally {
                setBusy(false)
              }
            })}
          >
            {t('Autorizar lançamento', 'Authorize entry')}
          </Button>
          {message && <p role="status">{message}</p>}
        </div>
      </Modal>
    </>
  )
}
