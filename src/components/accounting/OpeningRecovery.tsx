import { useState } from 'react'
import { Button, Field, inputCls } from '../ui'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { t } from '@/lib/i18n'
import { isDateClosed } from '@/lib/accounting/engine'
import { formatDecimal, SUPPORTED_CURRENCIES } from '@/lib/accounting/money'
import { openingDraft } from '@/lib/accounting/opening-stock'
import type { CurrencyCode, StockMove } from '@/lib/types'
import { toast } from 'sonner'

export function OpeningRecovery({ move }: { move: StockMove }) {
  const { data, recoverOperationalItem } = useStore()
  const [cost, setCost] = useState(move.openingUnitCost ?? '')
  const [currency, setCurrency] = useState<CurrencyCode | ''>(move.openingCurrency ?? '')
  const [document, setDocument] = useState(move.openingDocument ?? '')
  const draft = currency && openingDraft(data, move, cost, currency, document, move.date + 'T12:00:00Z')
  const closed = isDateClosed(data.ledger, move.date, move.environment)
  return <div id={'opening-' + move.id} className="space-y-2 border-b border-line p-4 text-sm">
    <strong>{t('Estoque inicial sem lançamento', 'Opening stock without a posting')}</strong>
    <p>{data.products.find((p) => p.id === move.productId)?.name} · {move.qty} · {move.date} · {move.id}</p>
    <Field label={t('Custo unitário original documentado', 'Documented original unit cost')}><input className={inputCls} value={cost} readOnly={!!move.openingUnitCost} onChange={(e) => setCost(e.target.value.replace(',', '.'))} /></Field>
    <Field label={t('Moeda do documento', 'Document currency')}><select className={inputCls} value={currency} disabled={!!move.openingCurrency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
      <option value="">—</option>{SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
    <Field label={t('Documento que comprova o saldo de abertura', 'Opening balance source document')}><input className={inputCls} value={document} onChange={(e) => setDocument(e.target.value)} /></Field>
    {draft && currency && <p>{t('Débito 1200 · Crédito 3900', 'Debit 1200 · Credit 3900')} · {formatDecimal(BigInt(draft.amountMinor), currency)} {currency}</p>}
    <Button small disabled={closed || !draft || document.trim().length < 3} onClick={() => void (async () => {
      if (!currency || !window.confirm(t('Autorizar este lançamento de abertura?', 'Authorize this opening entry?'))) return
      if (!await recoverOperationalItem({ kind: 'opening', id: move.id, cost, currency, document })) toast.error(t('Revise os dados da abertura.', 'Review the opening details.'))
      else toast.success(t('Abertura registrada no Razão.', 'Opening posted to the ledger.'))
    })()}>{closed ? t('Período encerrado', 'Closed period') : t('Autorizar abertura documentada', 'Authorize documented opening')}</Button>
  </div>
}
