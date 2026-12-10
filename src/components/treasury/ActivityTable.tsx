import { useState } from 'react'
import { ArrowRight, BookCheck, Copy, ExternalLink, Layers, ListChecks, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui'
import { ChainIcon } from '@/components/ChainIcon'
import { chainByKey } from '@/lib/gateway'
import { shortAddr, usdcFmt } from '@/lib/format'
import { locale, t } from '@/lib/i18n'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { TreasuryOp } from '@/lib/types'
import type { Movement } from '@/lib/treasury-movement'
import { PanelTitle, TCard } from '@/components/ds/Panel'

const PAGE = 8

function kindLabel(kind: Movement['kind']): string {
  switch (kind) {
    case 'deposit': return t('Depósito', 'Deposit')
    case 'receipt': return t('Recebimento comercial', 'Commercial receipt')
    case 'payment': return t('Pagamento vinculado', 'Linked payment')
    case 'linked_withdrawal': return t('Retirada vinculada · revisar beneficiário', 'Linked withdrawal · review beneficiary')
    case 'withdrawal': return t('Retirada para carteira própria', 'Withdrawal to owned wallet')
    case 'cross_chain': return t('Transferência entre redes', 'Cross-chain transfer')
    case 'send': return t('Envio externo', 'External send')
  }
}

function Route({ op }: { op: Pick<TreasuryOp,'chain'|'destChain'> }) {
  const from = chainByKey(op.chain)?.label ?? op.chain
  const to = op.destChain ? (chainByKey(op.destChain)?.label ?? op.destChain) : null
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs">
      <ChainIcon chainKey={op.chain} size={14} /> {from}
      {to ? (
        <>
          <ArrowRight size={12} className="text-subtle" />
          <ChainIcon chainKey={op.destChain ?? ''} size={14} /> {to}
        </>
      ) : null}
    </span>
  )
}

const whenDate = (iso: string, timeZone?: string) => new Date(iso).toLocaleDateString(locale(),{timeZone})
const whenTime = (iso: string,timeZone?: string) => new Date(iso).toLocaleTimeString(locale(), { timeZone, hour: '2-digit', minute: '2-digit' })
const when = (iso: string,timeZone?: string) => new Date(iso).toLocaleString(locale(), { timeZone, dateStyle: 'short', timeStyle: 'short' })

/** Status real da liquidação (submissão ≠ liquidação; estado on-chain ≠ estado contábil). */
function StatusBadge({ op }: { op: TreasuryOp }) {
  const status = op.status ?? 'pending'
  if (status === 'confirmed') {
    if (op.accountingStatus === 'requires_review') return <Badge tone="warn">{t('Confirmada · revisão contábil', 'Confirmed · accounting review')}</Badge>
    if (op.accountingStatus === 'partially_settled') return <Badge tone="ok">{t('Confirmada · parcial', 'Confirmed · partial')}</Badge>
    return <Badge tone="ok">{t('Confirmada', 'Confirmed')}</Badge>
  }
  if (status === 'failed') return <Badge tone="bad">{t('Falhou', 'Failed')}</Badge>
  if (status === 'requires_review') return <Badge tone="warn">{t('Requer revisão', 'Requires review')}</Badge>
  if (status === 'ambiguous') return <Badge tone="warn">{t('Ambígua', 'Ambiguous')}</Badge>
  return <Badge tone="neutral">{t('Pendente', 'Pending')}</Badge>
}

function Actions({ op, onVerify, onReconcileAccounting }: { op: TreasuryOp; onVerify?: (op: TreasuryOp) => void | Promise<void>; onReconcileAccounting?: (op: TreasuryOp) => void | Promise<void> }) {
  return (
    <span className="flex items-center gap-0.5">
      {op.txHash && (op.status ?? 'pending') !== 'confirmed' && (op.status ?? 'pending') !== 'failed' && onVerify ? (
        <button
          onClick={() => void onVerify(op)}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-accent hover:bg-surface-strong"
        >
          <ShieldCheck size={14} /> {t('Verificar', 'Verify')}
        </button>
      ) : null}
      {op.status === 'confirmed' && op.accountingStatus === 'requires_review' && onReconcileAccounting ? (
        <button
          onClick={() => void onReconcileAccounting(op)}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-accent hover:bg-surface-strong"
        >
          <BookCheck size={14} /> {t('Reconciliar contabilidade', 'Reconcile accounting')}
        </button>
      ) : null}
      {op.txHash ? (
        <button
          aria-label={t('Copiar hash da transação', 'Copy transaction hash')}
          title={op.txHash}
          onClick={() => {
            void navigator.clipboard.writeText(op.txHash ?? '')
            toast.success(t('Hash copiado.', 'Hash copied.'))
          }}
          className="flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-strong hover:text-ink"
        >
          <Copy size={14} />
        </button>
      ) : null}
      {op.explorerUrl ? (
        <a
          href={op.explorerUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('Ver no explorer', 'View on explorer')}
          title={t('Ver no explorer', 'View on explorer')}
          className="flex size-8 items-center justify-center rounded-lg text-accent hover:bg-surface-strong"
        >
          <ExternalLink size={14} />
        </a>
      ) : null}
    </span>
  )
}

export function ActivityTable({ rows, zone }: { rows: Movement[]; zone?: string }) {
  const { verifyAndSettle, reconcileAccounting } = useStore()
  const [shown, setShown] = useState(PAGE)
  const list = rows.slice(0, shown).map(row => {
    const op = row.operation, req = row.request
    return {row, id:row.id, date:row.date, operation:op, note:op?.note ?? req?.description,
      recipient:op?.recipient ?? req?.depositor, amount:op?.amount ?? req?.amount ?? '', chain:op?.chain ?? req?.chainKey ?? '',
      destChain:op?.destChain}
  })

  const verify = async (op: TreasuryOp) => {
    const r = await verifyAndSettle(op.id, true)
    if (!r.ok) toast.error(t('Operação não encontrada.', 'Operation not found.'))
    else if (r.status === 'confirmed') toast.success(t('Transação verificada na rede.', 'Transaction verified on-chain.'))
    else if (r.status === 'failed') toast.error(t('Transação falhou na rede.', 'Transaction failed on-chain.'))
    else toast.warning(t('Ainda sem confirmação: mantida como pendente/revisão.', 'Not confirmed yet: kept pending/review.'))
  }

  const reconcile = async (op: TreasuryOp) => {
    if (!op.receiptEvidence?.gatewayProof || op.reviewReason === 'evidence_reused') {
      const proof = await verifyAndSettle(op.id, true)
      if (!proof.ok || proof.status !== 'confirmed') {
        toast.warning(t('Aguardando evidência da Gateway.', 'Awaiting Gateway evidence.'))
        return
      }
    }
    const r = (await reconcileAccounting(op.id))
    if (!r.ok) toast.error(r.error === 'not_confirmed' ? t('A liquidação on-chain ainda não está confirmada.', 'On-chain settlement is not confirmed yet.') : t('Operação não encontrada.', 'Operation not found.'))
    else if (r.status === 'settled' || r.status === 'partially_settled') toast.success(t('Contabilidade reconciliada.', 'Accounting reconciled.'))
    else toast.warning(t('Ainda requer revisão (ex.: moeda ou câmbio ausentes).', 'Still requires review (e.g. missing currency or FX).'))
  }
  const head = (
    <tr className="text-left text-[12px] text-muted">
      <th className="py-3 pl-5 pr-2 font-medium">{t('Operação', 'Operation')}</th>
      <th className="min-w-[110px] px-2 py-3 font-medium">{t('Rede (origem → destino)', 'Network (origin → destination)')}</th>
      <th className="whitespace-nowrap px-2 py-3 text-right font-medium">{t('Valor (USDC)', 'Amount (USDC)')}</th>
      <th className="whitespace-nowrap px-2 py-3 font-medium">{t('Data e hora', 'Date and time')}</th>
      <th className="py-3 pl-2 pr-5 font-medium">Status</th>
    </tr>
  )

  return (
    <TCard className="flex h-full flex-col">
      <div className="p-4 pb-3 sm:p-5 sm:pb-3">
        <PanelTitle
          icon={<ListChecks size={18} />}
          title={t('Atividade recente', 'Recent activity')}
          subtitle={t('Últimas operações da tesouraria', 'Latest treasury operations')}
          action={
            <button
              disabled={rows.length <= PAGE}
              onClick={() => setShown(shown >= rows.length ? PAGE : rows.length)}
              className="flex shrink-0 items-center gap-1 text-sm font-semibold text-sky hover:underline disabled:cursor-default disabled:no-underline disabled:opacity-70"
            >
              {shown >= rows.length && rows.length > PAGE ? t('Ver menos', 'View less') : t('Ver todas', 'View all')} <ArrowRight size={14} />
            </button>
          }
        />
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[540px] text-sm">
          <thead className="border-b border-line">{head}</thead>
          <tbody className="[&_tr]:border-t [&_tr]:border-line first:[&_tr]:border-t-0">
            {list.map((op) => (
              <tr key={op.id}>
                <td className="py-3 pl-5 pr-2">
                  <div className="font-medium">{kindLabel(op.row.kind)}</div>
                  <div className="max-w-[150px] truncate text-xs text-subtle">
                    {op.note}
                    {op.recipient ? ` · ${shortAddr(op.recipient)}` : ''}
                  </div>
                </td>
                <td className="px-2 py-3">
                  <Route op={op} />
                </td>
                <td className="num px-2 py-3 text-right font-semibold">{usdcFmt(op.amount)}</td>
                <td className="num whitespace-nowrap px-2 py-3 text-xs text-muted">
                  <div>{whenDate(op.date,zone)}</div>
                  <div className="text-subtle">{whenTime(op.date,zone)}</div>
                </td>
                <td className="py-3 pl-2 pr-5">
                  <div className="flex flex-wrap items-center gap-1">
                    {op.operation ? <StatusBadge op={op.operation} /> : <Badge tone={op.row.confirmed ? 'ok':'warn'}>{op.row.confirmed ? t('Confirmada','Confirmed') : t('Requer revisão','Requires review')}</Badge>}
                    {op.operation && <Actions op={op.operation} onVerify={verify} onReconcileAccounting={reconcile} />}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-10 text-center">
          <Layers size={38} className="mb-1 text-subtle" strokeWidth={1.3} />
          <p className="text-sm font-semibold">{t('Nenhuma operação registrada', 'No operations recorded')}</p>
          <p className="max-w-sm text-xs text-subtle text-pretty">
            {t('Depósitos, envios, transferências entre redes e cobranças aparecerão aqui.', 'Deposits, transfers, cross-chain moves and payment requests will appear here.')}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line border-t border-line md:hidden">
          {list.map((op) => (
            <li key={op.id} className="space-y-1.5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{kindLabel(op.row.kind)}</div>
                  <div className="truncate text-xs text-subtle">{op.note}</div>
                </div>
                <div className="num shrink-0 text-sm font-semibold">{usdcFmt(op.amount)} USDC</div>
              </div>
              <Route op={op} />
              <div className="flex items-center justify-between gap-2">
                <span className="num text-xs text-muted">{when(op.date,zone)}</span>
                <span className="flex items-center gap-1">
                  {op.operation ? <StatusBadge op={op.operation} /> : <Badge tone={op.row.confirmed ? 'ok':'warn'}>{op.row.confirmed ? t('Confirmada','Confirmed') : t('Requer revisão','Requires review')}</Badge>}
                  {op.operation && <Actions op={op.operation} onVerify={verify} onReconcileAccounting={reconcile} />}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {rows.length > shown ? (
        <div className="mt-auto border-t border-line p-3 text-center">
          <button onClick={() => setShown((n) => n + PAGE)} className="text-sm font-semibold text-sky hover:underline">
            {t('Ver mais', 'View more')} ({rows.length - shown})
          </button>
        </div>
      ) : null}
    </TCard>
  )
}
