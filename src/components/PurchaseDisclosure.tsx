import {FreightTrace} from './FreightTrace'
import { useState } from 'react'
import { t } from '@/lib/i18n'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { fmtDate, formatMinorCurrency, originalMoney, formatCurrency, num } from '@/lib/format'
import { entryPurchase, tracePurchase } from '@/lib/purchase-trace'
import type { Entry, PurchaseRef } from '@/lib/types'

export function CashPurchase({ entry }: { entry: Pick<Entry, 'environment' | 'sourceKind' | 'sourceId'> }) {
  const { data } = useCommittedStore()
  const p = entryPurchase(data, entry)
  if (!p && entry.sourceKind !== 'purchase') return null
  return <PurchaseDisclosure purchase={p} />
}
export function PurchaseDisclosure({ purchase: p }: { purchase?: PurchaseRef }) {
  const { data } = useCommittedStore()
  const env = useNetwork()
  const [open, show] = useState(false)
  const unknown = t('Não informado', 'Not recorded')
  if (!p || p.environment !== env)
    return <span className="text-xs text-muted">{t('Detalhes indisponíveis', 'Details unavailable')}</span>
  const trace = open && tracePurchase(data, p)
  const a = trace && trace.account
  const discount =
    a && a.purchaseDiscrepancyHistory?.find((x) => x.status === 'discounted' && /^\d+$/.test(x.discountMinor))
  return (
    <details
      onToggle={(e) => show(e.currentTarget.open)}
      className="min-w-0 whitespace-normal break-words text-left text-xs leading-5"
    >
      <summary className="cursor-pointer py-1 font-semibold text-sky">
        {t('Compra · Detalhes', 'Purchase · Details')}
      </summary>
      {open &&
        (!trace ? (
          <p>{t('Detalhes indisponíveis', 'Details unavailable')}</p>
        ) : (
          <div className="space-y-2 rounded-xl border border-line bg-fill/[0.03] p-3 text-ink">
            <p className="font-semibold">
              {p.supplierName} · {fmtDate(p.date)}
            </p>
            <p>
              {t('Compra', 'Purchase')} {p.id} · {t('Documento', 'Document')} {(a && a.documentNumber) || unknown}
            </p>
            <FreightTrace f={p.inbound}/>
            <ul className="divide-y divide-line">
              {p.items.map((i, index) => (
                <li key={index} className="py-1">
                  <strong>{i.name}</strong> · SKU {i.sku || unknown}
                  <p className="num">
                    {t('Pedido', 'Ordered')} {num(i.qty)}
                    {i.quantityUnit ? ' kg' : ''} ×{' '}
                    {p.currency ? formatCurrency(i.cost, p.currency, 20) : originalMoney(i.cost, p.currency)}
                  </p>
                </li>
              ))}
            </ul>
            <p>
              {t('Desconto', 'Discount')} ·{' '}
              {discount && a && a.currency
                ? formatMinorCurrency(BigInt(discount.discountMinor), a.currency) + ' · ' + discount.reference
                : unknown}
            </p>
            <p className="num font-semibold">
              {t('Total da compra', 'Purchase total')} · {originalMoney(p.total, p.currency)}{p.currency && p.currency !== 'USDC' && ' · ' + p.currency}
            </p>
            {trace.shipments.map((s) => (
              <p key={s.id}>
                {t('Remessa', 'Shipment')} {s.id} · {t('Frete', 'Freight')}{' '}
                {s.freightCost != null ? originalMoney(s.freightCost, s.currency) : unknown}
              </p>
            ))}
            {!trace.receipts.length && (
              <p>
                {p.stockPosted
                  ? t('Estoque lançado. Sem recebimento físico vinculado.', 'Stock posted. No linked goods receipt.')
                  : t('Sem recebimento vinculado', 'No linked goods receipt')}
              </p>
            )}
            {trace.receipts.map((r) => (
              <section key={r.id} className="border-t border-line pt-2">
                <b>
                  {t('Recebimento', 'Goods receipt')} {r.id}
                </b>{' '}
                · {r.shipmentId} · {fmtDate(r.accountingDate || r.receivedAt.slice(0, 10))}
                {r.lines.map((l) => (
                  <div key={l.itemId}>
                    {l.name} · {l.sku} · {t('Recebido', 'Received')} {num(l.receivedQty)} · {t('Aceito', 'Accepted')}{' '}
                    {num(l.acceptedQty)} · {t('Avariado', 'Damaged')} {num(l.damagedQty)}
                  </div>
                ))}
              </section>
            ))}
            <p className="break-all">
              {t('Movimentos de estoque', 'Stock movements')} ·{' '}
              {trace.moves.map((m) => m.id + ' (+' + num(m.qty) + ')').join(' · ') || unknown}
            </p>
            {a && (
              <section className="border-t border-line pt-2">
                <b>
                  {t('Conta a pagar', 'Payable')} {a.id}
                </b>{' '}
                · {originalMoney(a.amount, a.currency)} · {fmtDate(a.dueDate)} ·{' '}
                {a.canceledAt
                  ? t('Cancelada', 'Canceled')
                  : a.status === 'paid'
                    ? t('Quitada', 'Settled')
                    : a.settlements?.length
                      ? t('Parcial', 'Partial')
                      : t('Em aberto', 'Open')}
                {a.settlements?.map((s) => (
                  <p key={s.id}>
                    {s.treasuryTx
                      ? t('Tesouraria', 'Treasury')
                      : t('Baixa administrativa', 'Administrative settlement')}{' '}
                    · {fmtDate(s.date)} · {originalMoney(s.amount, a.currency)} · {s.id}
                  </p>
                ))}
                {a.paidAt && !a.settlements?.length && (
                  <p>
                    {t('Data da baixa', 'Settlement date')} · {fmtDate(a.paidAt)}
                  </p>
                )}
              </section>
            )}
            <div className="break-all text-muted">
              {trace.events.map((e) => (
                <p key={e.id}>
                  {t('Evento', 'Event')} {e.id} · {t('Lançamento', 'Journal')} {e.journalEntryId ?? '—'}
                </p>
              ))}
            </div>
          </div>
        ))}
    </details>
  )
}
