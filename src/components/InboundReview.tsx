import { useState } from 'react'
import { toast } from 'sonner'
import { FreightFields } from './FreightFields'
import { Button } from './ui'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { t } from '@/lib/i18n'
import { today } from '@/lib/format'
import { uiAction } from '@/lib/ui-action'
import type { PurchaseRef } from '@/lib/types'
import { prepareFreight } from '@/lib/trade-freight'

export function InboundReview({ purchase: p }: { purchase: PurchaseRef }) {
  const { data, confirmInbound } = useCommittedStore()
  const env = useNetwork()
  const [form, change] = useState({ ...p.inbound!.terms, deferred: false })
  const [busy, loading] = useState(false)
  const review = prepareFreight(
    { ...data, purchases: data.purchases.filter((r) => r.id !== p.id) },
    form,
    env,
    today(),
    { lines: p.items, supplier: p.supplierName },
  )
  return (
    <section className="space-y-3 rounded-xl border border-line p-4">
      <h3 className="font-semibold">
        {t('Frete pendente', 'Pending freight')} · {p.id} · {p.supplierName}
      </h3>
      <p className="text-sm text-muted">
        {t(
          'Confirme o documento separado antes de receber a mercadoria. A fatura do fornecedor continua intacta.',
          'Confirm the separate freight document before receipt. The supplier invoice stays intact.',
        )}
      </p>
      <FreightFields
        value={form}
        resolving
        buy
        review={review}
        change={(v) => v && change({ ...v, deferred: false })}
        loading={loading}
        lines={p.items.map((i) => i.name)}
      />
      <Button
        disabled={busy || typeof review === 'string'}
        onClick={uiAction(async () => {
          if (!(await confirmInbound(p.id, form)))
            toast.error(
              t('Revise a remessa e o período antes de receber.', 'Check shipment and period before receiving.'),
            )
          else
            toast.success(
              t(
                'Frete confirmado. Confira o recebimento em Logística.',
                'Freight confirmed. Review receipt in Logistics.',
              ),
            )
        })}
      >
        {t('Confirmar frete definitivo', 'Confirm final freight')}
      </Button>
    </section>
  )
}
