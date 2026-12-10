import { uiAction } from '@/lib/ui-action'
import { receiptClosingDifference } from '@/lib/logistics'
import { weightQuantityError } from '@/lib/quantity'
import { useState } from 'react'
import { PackageOpen } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Field, inputCls } from '@/components/ui'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { num, parseNum } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { Shipment } from '@/lib/types'
import { dateTimeText, explain } from './labels'

interface Row {
  received: string
  damaged: string
}

/**
 * Recebimento de mercadorias de uma remessa de entrada. É o único ponto da logística que soma estoque:
 * só depois de a remessa ter chegado, só com a conferência confirmada. Compra ligada aceita recebimentos
 * parciais sucessivos e excedentes (com confirmação explícita), sem nunca duplicar estoque.
 */
export function ReceivingPanel({ s }: { s: Shipment }) {
  const { data, receiveShipmentGoods } = useStore()
  const [open, setOpen] = useState(false)
  const [operationId, setOperationId] = useState('')
  const [previousReceiptId, setPreviousReceiptId] = useState<string | null>(null)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [notes, setNotes] = useState('')
  const [choice, setChoice] = useState<'post' | 'already_counted' | ''>('')
  const [closeWithDifference, setCloseWithDifference] = useState(false)
  const [allowExcess, setAllowExcess] = useState(false)
  const [error, setError] = useState('')

  if (s.direction !== 'inbound') return null
  if (s.returnId) {
    return (
      <p className="rounded-xl border border-line bg-fill/5 p-3 text-xs text-subtle">
        {t(`Remessa de devolução ${s.returnId}: o estoque só volta pela inspeção da devolução (aba Devoluções), nunca pelo recebimento comum.`, `Return shipment ${s.returnId}: stock only comes back through the return inspection (Returns tab), never through the regular goods receipt.`)}
      </p>
    )
  }

  const purchase = s.orderRef?.kind === 'purchase' && s.orderRef.id ? data.purchases.find((p) => p.id === s.orderRef?.id) : undefined
  const receipts = data.receipts.filter((r) => r.shipmentId === s.id)
  const totalQty = purchase ? purchase.items.reduce((sum, i) => sum + i.qty, 0) : 0
  const receivedQty = purchase?.receivedQty ?? (purchase ? data.receipts.filter((r) => r.purchaseId === purchase.id).reduce((sum, r) => sum + r.lines.reduce((n, l) => n + l.acceptedQty, 0), 0) : 0)
  const receivedByItem = new Map<string, number>()
  for (const r of receipts) {
    for (const l of r.lines) receivedByItem.set(l.itemId, (receivedByItem.get(l.itemId) ?? 0) + l.acceptedQty)
  }

  const num0 = (v: string, unit?: 'kg'): number => {
    if (unit !== 'kg') return v.trim() === '' ? NaN : parseNum(v)
    const error = weightQuantityError(v, Infinity)
    return error === null || error === 'zero' ? Number(v.replace(',', '.')) : NaN
  }
  const quantityText = (value: number, unit?: 'kg') => unit === 'kg' ? num(value, 3) + ' kg' : num(value)
  const row = (id: string, qty: number, unit?: 'kg'): Row => {
    const already = receivedByItem.get(id) ?? 0
    return rows[id] ?? { received: String(Math.max(0, unit === 'kg' ? Math.round((qty - already) * 1000) / 1000 : qty - already)), damaged: '0' }
  }

  // Remessa ligada a compra pode ser recebida direto de `ready` (compra "aguardar recebimento").
  const linkedPurchase = s.orderRef?.kind === 'purchase' && !!s.orderRef.id
  const canReceive = s.status === 'delivered' || (s.status === 'ready' && linkedPurchase)
  const fullyReceived = purchase ? receipts.length > 0 && s.items.every((i) => {
    const received = receivedByItem.get(i.id) ?? 0
    return (i.quantityUnit === 'kg' ? Math.round(received * 1000) / 1000 : received) >= i.qty
  }) : receipts.length > 0

  const closure = receiptClosingDifference(data, s)
  const discrepancies = receipts.some((r) => r.lines.some((l) => l.damagedQty > 0 || l.discrepancy === 'over'))
  if (fullyReceived || closure) {
    return (
      <section aria-label={t('Recebimento', 'Goods receipt')} className="space-y-2 rounded-xl border border-line p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <PackageOpen size={16} className="text-violet" /> {t('Recebimento', 'Goods receipt')} · <span className="mono">{receipts.map((r) => r.id).join(', ')}</span>
          </h3>
          <Badge tone={closure || discrepancies ? 'warn' : 'ok'}>{closure ? t('Encerrado com diferença', 'Closed with discrepancy') : discrepancies ? t('Requer revisão', 'Requires review') : t('Recebida', 'Received')}</Badge>
        </div>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {s.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              <span className="num shrink-0 text-xs text-muted">
                {t('previsto', 'expected')} {quantityText(i.qty, i.quantityUnit)} · {t('recebido', 'received')} <b className="text-ink">{quantityText(receivedByItem.get(i.id) ?? 0, i.quantityUnit)}</b>
                {closure && i.qty > (receivedByItem.get(i.id) ?? 0) && <> · {t('saldo encerrado', 'closed balance')} {quantityText(i.qty - (receivedByItem.get(i.id) ?? 0), i.quantityUnit)}</>}
              </span>
            </li>
          ))}
        </ul>
        {receipts[0]?.stockMode === 'already_counted' ? (
          <p className="text-sm text-muted">{t('Estoque não alterado: já estava lançado antes do recebimento.', 'Stock not changed: it was already counted before receiving.')}</p>
        ) : (
          <p className="text-sm text-muted">{t('Estoque atualizado com as quantidades aceitas.', 'Stock updated with the accepted quantities.')}</p>
        )}
        {closure && <p className="text-sm text-muted">{t('Motivo do encerramento', 'Closure reason')} · {closure.notes}</p>}
        <p className="text-xs text-subtle">
          {dateTimeText(receipts[0]?.receivedAt ?? '')} · {t('conferido por', 'checked by')} {receipts[0]?.receivedBy}
        </p>
      </section>
    )
  }

  if (!canReceive) {
    return s.items.length ? (
      <p className="rounded-xl border border-line bg-fill/5 p-3 text-xs text-subtle">
        {t('O estoque só é somado depois que a remessa chegar (status Entregue) e o recebimento for conferido aqui. Mudar o status não altera o estoque.', 'Stock is only added after the shipment arrives (Delivered) and the receipt is checked here. Changing the status never changes stock.')}
      </p>
    ) : null
  }

  const previouslyCounted = purchase?.stockPosted && !purchase.awaitsReceipt && !receipts.some((r) => r.stockMode === 'posted')
  const mode = purchase ? (previouslyCounted ? 'already_counted' : 'post') : choice
  const accepted = s.items.map((i) => {
    const r = row(i.id, i.qty, i.quantityUnit)
    const rec = num0(r.received, i.quantityUnit)
    const dmg = num0(r.damaged, i.quantityUnit)
    return Number.isFinite(rec) && Number.isFinite(dmg) ? Math.max(0, rec - dmg) : 0
  })
  const toStock = s.items.reduce((sum, i, idx) => sum + (i.productId ? (accepted[idx] ?? 0) : 0), 0)
  const hasWeight = purchase?.items.some(i => i.quantityUnit === 'kg') ?? false
  const allWeight = hasWeight && purchase!.items.every(i => i.quantityUnit === 'kg')
  const pendingExcess = purchase ? receivedQty + toStock - totalQty : 0
  const potentialExcess = hasWeight ? Math.round(pendingExcess * 1000) / 1000 : pendingExcess
  const exceedsWeightLine = hasWeight && s.items.some((item, index) =>
    (accepted[index] ?? 0) > Math.max(0, Math.round((item.qty - (receivedByItem.get(item.id) ?? 0)) * 1000) / 1000))
  const showExcess = potentialExcess > 0 || exceedsWeightLine
  const acceptedSummary = allWeight ? ` (${quantityText(toStock, 'kg')})` : hasWeight ? '' : ` (${num(toStock)} ${t('un', 'units')})`
  const partial = receivedQty > 0 && receivedQty < totalQty

  const hasPendingWeight = purchase?.awaitsReceipt === true && s.items.some((item, index) =>
    item.quantityUnit === 'kg' && Math.round((item.qty - (receivedByItem.get(item.id) ?? 0) - (accepted[index] ?? 0)) * 1000) > 0)
  const confirm = async () => {
    const res = (await receiveShipmentGoods(s.id, {
      operationId, previousReceiptId,
      lines: s.items.map((i) => {
        const r = row(i.id, i.qty, i.quantityUnit)
        return { itemId: i.id, receivedQty: num0(r.received, i.quantityUnit), damagedQty: num0(r.damaged, i.quantityUnit) }
      }),
      notes,
      stockChoice: choice || undefined,
      allowExcess,
      closeWithDifference: hasPendingWeight && closeWithDifference,
    }))
    if (!res.ok) {
      setError(explain(res.errors))
      return
    }
    toast.success(res.value.stockMode === 'posted' ? t('Recebimento confirmado e estoque atualizado.', 'Receipt confirmed and stock updated.') : t('Recebimento confirmado (estoque já lançado).', 'Receipt confirmed (stock already counted).'))
    setOpen(false)
    setError('')
    setAllowExcess(false)
    setCloseWithDifference(false)
  }

  return (
    <section aria-label={t('Recebimento', 'Goods receipt')} className="space-y-3 rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <PackageOpen size={16} className="text-violet" /> {t('Recebimento de mercadorias', 'Goods receipt')}
        </h3>
        {partial ? <Badge tone="warn">{t('Parcial', 'Partial')}</Badge> : <Badge tone="warn">{t('Aguardando conferência', 'Awaiting check')}</Badge>}
      </div>

      {purchase && receivedQty > 0 && (!hasWeight || allWeight) ? (
        <p className="rounded-lg border border-line bg-fill/5 p-2.5 text-sm text-muted">
          {t('Já recebido', 'Already received')}: <b className="text-ink">{num(receivedQty, purchase.items.some(i => i.quantityUnit === 'kg') ? 3 : 2)}</b> {t('de', 'of')} <b className="text-ink">{num(totalQty, purchase.items.some(i => i.quantityUnit === 'kg') ? 3 : 2)}</b> {purchase.items.every(i => i.quantityUnit === 'kg') ? 'kg' : purchase.items.some(i => i.quantityUnit === 'kg') ? '' : t('unidades.', 'units.')}
        </p>
      ) : null}

      {!open ? (
        <>
          <p className="text-sm text-muted">{t('A remessa chegou. Confira as quantidades e a condição antes de confirmar. O estoque ainda não foi alterado.', 'The shipment arrived. Check quantities and condition before confirming. Stock has not changed yet.')}</p>
          <div className="flex justify-end">
            <Button small onClick={() => {
              setPreviousReceiptId(s.receiptId ?? null)
              setOperationId(crypto.randomUUID())
              setRows({})
              setNotes('')
              setCloseWithDifference(false)
              setOpen(true)
            }}>
              {t('Conferir e receber', 'Check and receive')}
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2">
            {s.items.map((i, idx) => {
              const r = row(i.id, i.qty, i.quantityUnit)
              const already = receivedByItem.get(i.id) ?? 0
              const pendingKg = Math.max(0, Math.round((i.qty - already - (accepted[idx] ?? 0)) * 1000) / 1000)
              return (
                <li key={i.id} className="rounded-lg border border-line p-2.5">
                  <p className="text-sm font-medium">
                    {i.name} <span className="text-xs text-subtle">· {t('previsto', 'expected')} {quantityText(i.qty, i.quantityUnit)}{already > 0 ? ` · ${t('já recebido', 'already received')} ${quantityText(already, i.quantityUnit)}` : ''}</span>
                  </p>
                  {i.quantityUnit === 'kg' && <p className="mt-1 text-xs text-subtle">
                    {t('Saldo após esta conferência', 'Balance after this receipt')} · {quantityText(pendingKg, 'kg')}
                  </p>}
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <Field label={t('Recebido', 'Received') + (i.quantityUnit ? ' (kg)' : '')}>
                      <input className={`${inputCls} text-right`} inputMode="decimal" value={r.received} onChange={(e) => { setRows({ ...rows, [i.id]: { ...r, received: e.target.value } }); setError('') }} />
                    </Field>
                    <Field label={t('Danificado', 'Damaged') + (i.quantityUnit ? ' (kg)' : '')}>
                      <input className={`${inputCls} text-right`} inputMode="decimal" value={r.damaged} onChange={(e) => { setRows({ ...rows, [i.id]: { ...r, damaged: e.target.value } }); setError('') }} />
                    </Field>
                    <div>
                      <span className="label mb-1.5 block">{t('Aceito', 'Accepted')}</span>
                      <p className="num flex h-11 items-center justify-end rounded-xl bg-fill/5 px-3 font-semibold">{quantityText(accepted[idx] ?? 0, i.quantityUnit)}</p>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>

          {purchase ? (
            <p className="rounded-lg border border-line bg-fill/5 p-2.5 text-sm text-muted">
              {previouslyCounted
                ? t(`A compra ${purchase.id} já somou o estoque ao ser registrada. O recebimento só soma o excedente, quando houver.`, `Purchase ${purchase.id} already added stock when it was recorded. Receiving only adds the excess, if any.`)
                : t(`A compra ${purchase.id} aguardava recebimento: o estoque aceito${acceptedSummary} será somado agora. Itens danificados não entram.`, `Purchase ${purchase.id} was awaiting receipt: the accepted stock${acceptedSummary} will be added now. Damaged items are not added.`)}
            </p>
          ) : (
            <fieldset className="space-y-1.5 rounded-lg border border-line p-2.5">
              <legend className="px-1 text-xs font-medium text-muted">{t('Estoque (escolha uma opção)', 'Stock (choose one)')}</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name={`stock-${s.id}`} className="mt-1" checked={choice === 'post'} onChange={() => { setChoice('post'); setError('') }} />
                <span>{t(`Somar ao estoque as quantidades aceitas (${num(toStock)} un)`, `Add the accepted quantities to stock (${num(toStock)} units)`)}</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name={`stock-${s.id}`} className="mt-1" checked={choice === 'already_counted'} onChange={() => { setChoice('already_counted'); setError('') }} />
                <span>{t('O estoque já foi lançado (por exemplo, pela aba Compras). Não alterar.', 'Stock was already counted (for example in Purchases). Do not change it.')}</span>
              </label>
            </fieldset>
          )}

          {showExcess ? (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-violet" checked={allowExcess} onChange={(e) => { setAllowExcess(e.target.checked); setError('') }} />
              <span className="text-pretty">
                <span className="font-medium">{t('Receber excedente', 'Receive excess')}</span>
                <span className="block text-xs text-muted">{hasWeight ? t('Confirme a quantidade acima do pedido.', 'Confirm the quantity above the order.')
                  : t(`Confirma receber ${num(Math.max(0, potentialExcess))} unidade(s) acima do pedido.`, `Confirm receiving ${num(Math.max(0, potentialExcess))} unit(s) above the order.`)}</span>
              </span>
            </label>
          ) : null}

          {hasPendingWeight && <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-line p-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-violet" checked={closeWithDifference}
              onChange={e => { setCloseWithDifference(e.target.checked); setError('') }} />
            <span>{t('Encerrar recebimento desta remessa com diferença', 'Close this shipment receipt with a discrepancy')}
              <span className="block text-xs text-muted">{t(
                'O saldo restante será encerrado. Informe o motivo. A conta a pagar mantém o valor original.',
                'The remaining balance will be closed. Enter a reason. The payable keeps its original amount.',
              )}</span>
            </span>
          </label>}
          <Field label={t('Observações (obrigatório se houver divergência)', 'Notes (required if there is a discrepancy)')}>
            <textarea className={`${inputCls} min-h-16 py-2`} value={notes} maxLength={300} onChange={(e) => { setNotes(e.target.value); setError('') }} />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button small variant="ghost" onClick={() => { setOpen(false); setError('') }}>
              {t('Cancelar', 'Cancel')}
            </Button>
            <Button small disabled={!mode || (hasPendingWeight && closeWithDifference && notes.trim().length < 3)} onClick={uiAction(confirm)}>
              {hasPendingWeight && closeWithDifference
                ? t('Encerrar com diferença', 'Close with discrepancy')
                : t('Confirmar recebimento', 'Confirm receipt')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
