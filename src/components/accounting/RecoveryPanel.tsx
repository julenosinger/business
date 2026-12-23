import { uiAction } from '@/lib/ui-action'
import { OpeningRecovery } from './OpeningRecovery'
import { deliveryReady } from '@/lib/accounting/operational-recovery'
import { openingCandidates } from '@/lib/accounting/opening-stock'
import { saleRepairPlans } from '@/lib/accounting/sale-repair'
import { useMemo } from 'react'
import { FileSearch, PackageCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button } from '@/components/ui'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { planReconciliation, type ReconItem } from '@/lib/accounting/reconcile-missing'
import { fmtDate } from '@/lib/format'
import { t } from '@/lib/i18n'

const kindLabel = (kind: ReconItem['kind']): string =>
  kind === 'purchase' ? t('Compra', 'Purchase') : kind === 'sale' ? t('Venda', 'Sale') : t('Liquidação', 'Settlement')

const reasonText = (reason?: string): string => {
  switch (reason) {
    case 'awaiting_receipt':
      return t('Aguardando recebimento.', 'Awaiting receipt.')
    case 'obligation_missing':
      return t('Obrigação não lançada no razão.', 'Obligation not posted in the ledger.')
    case 'no_evidence':
      return t('Sem evidência de pagamento.', 'No payment evidence.')
    case 'event_pending':
      return t('Lançamento anterior pendente.', 'Previous posting still pending.')
    case 'event_rejected':
      return t('Lançamento anterior rejeitado.', 'Previous posting rejected.')
    default:
      return reason ? t('Requer revisão manual.', 'Requires manual review.') : ''
  }
}

/**
 * Recuperação segura (RECONCILIATION 1.0): lista operações sem lançamento no razão (compras, vendas e
 * liquidações) e aplica apenas os itens `ready`, com idempotência. Operações já lançadas e as novas
 * (que lançam automaticamente) não aparecem aqui.
 */
export function RecoveryPanel() {
  const { data, reconcileMissing, correctSaleRecognition, recoverOperationalItem } = useStore()
  const plan = useMemo(() => planReconciliation(data), [data])
  const ready = plan.filter((i) => i.status === 'ready')
  const review = plan.filter((i) => i.status === 'requires_review')

  const repairs = useMemo(() => saleRepairPlans(data), [data])
  const openings = openingCandidates(data)
  const deliveries = data.shipments.filter((s) => deliveryReady(data, s))
  if (!openings.length && !deliveries.length && plan.length === 0 && !repairs.length) return null

  const apply = async () => {
    if (ready.length === 0) return
    const r = (await reconcileMissing(ready.map((i) => i.key)))
    if (!r.ok) {
      toast.error(t('Falha ao recuperar lançamentos.', 'Failed to recover entries.'))
      return
    }
    toast.success(
      t(
        `Recuperados: ${r.value.posted} lançado(s), ${r.value.duplicates} já existia(m), ${r.value.rejected} recusado(s).`,
        `Recovered: ${r.value.posted} posted, ${r.value.duplicates} already existed, ${r.value.rejected} rejected.`,
      ),
    )
  }

  return (
    <TCard className="overflow-hidden">
      {openings.map((m) => <OpeningRecovery key={m.id} move={m} />)}
      {deliveries.map((s) => <div key={s.id} className="space-y-2 border-b border-line p-4 text-sm">
        <p>{s.id} · {s.receiptId} · {t('Conferência integral registrada', 'Full receipt recorded')}</p>
        <Button small onClick={() => void (async () => {
          const ok = await recoverOperationalItem({ kind: 'delivery', id: s.id })
          if (ok) toast.success(t('Entrega sincronizada.', 'Delivery synchronized.'))
          else toast.info(t('Confira o estado atual da remessa.', 'Check the current shipment status.'))
        })()}>{t('Sincronizar entrega', 'Synchronize delivery')}</Button>
      </div>)}
      {repairs.map(({ entry, account, sale, closed }) => (
        <div className="space-y-2 border-b border-line p-4 text-sm" key={entry.id}>
          <strong>{t('Corrigir venda USDC contabilizada na carteira', 'Correct USDC sale recorded in wallet')}</strong>
          <p>{entry.id} · {sale.id} · {account.id} · {entry.accountingDate}</p>
          <p>{t('Débito original → corrigido', 'Original → corrected debit')}: 1010 → 1100 · {sale.total} USDC</p>
          <p>{t('Evidência comercial', 'Commercial evidence')}: {account.description} · {account.amount} USDC</p>
          <p>{t('Receita e CMV preservados', 'Revenue and COGS preserved')}: {sale.total} / {sale.cogs} USDC</p>
          <Button small disabled={closed} onClick={uiAction(async () => {
            if (!window.confirm(t('Autorizar estorno e novo lançamento desta venda?', 'Authorize reversal and replacement for this sale?'))) return
            if (!(await correctSaleRecognition(entry.id))) toast.error(t('Revise a prévia atualizada.', 'Review the updated preview.'))
          })}>{closed ? t('Período encerrado', 'Closed period') : t('Autorizar correção', 'Authorize correction')}</Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:px-5">
        <PanelTitle
          icon={<FileSearch size={18} />}
          title={t('Recuperar lançamentos faltantes', 'Recover missing entries')}
          subtitle={t('Operações antigas sem lançamento no razão. Nada é alterado além do razão contábil.', 'Old operations without a ledger entry. Nothing changes except the accounting ledger.')}
        />
        <div className="flex items-center gap-2">
          <Badge tone="neutral">{ready.length} {t('prontas', 'ready')}</Badge>
          {review.length > 0 ? <Badge tone="warn">{review.length} {t('revisão', 'review')}</Badge> : null}
          <Button small disabled={ready.length === 0} onClick={uiAction(apply)}>
            <PackageCheck size={15} /> {t('Aplicar todos os seguros', 'Apply all safe')}
          </Button>
        </div>
      </div>

      <ul className="divide-y divide-line">
        {plan.map((i) => (
          <li key={i.key} className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5 sm:px-5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={i.kind === 'purchase' ? 'accent' : i.kind === 'sale' ? 'ok' : 'neutral'}>{kindLabel(i.kind)}</Badge>
                <span className="text-sm font-medium">{i.label}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">{fmtDate(i.date)} · {reasonText(i.reason) || t('Pronto para recuperar', 'Ready to recover')}</p>
            </div>
            <div className="shrink-0 text-right">
              {i.status === 'ready' ? <Badge tone="ok">{t('Pronto', 'Ready')}</Badge> : i.status === 'posted' ? <Badge tone="ok">{t('Lançado', 'Posted')}</Badge> : <Badge tone="warn">{t('Revisão', 'Review')}</Badge>}
            </div>
          </li>
        ))}
      </ul>
    </TCard>
  )
}
