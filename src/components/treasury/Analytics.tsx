import { BarChart3, Wallet } from 'lucide-react'
import { clsx } from 'clsx'
import { Hint } from '@/components/ui'
import { C } from '@/components/charts'
import { usdcFmt } from '@/lib/format'
import { locale, t } from '@/lib/i18n'
import { formatDecimal, toDisplayNumber } from '@/lib/accounting/money'
import type { movementPeriod } from '@/lib/treasury-movement'
import { PERIODS, type Period } from './shared'
import { PanelTitle, TCard } from '@/components/ds/Panel'

interface Props {
  movement: ReturnType<typeof movementPeriod>
  period: Period
  onPeriod: (p: Period) => void
}

export function Analytics({ movement, period, onPeriod }: Props) {
  const { operations, start, end } = movement
  const display = (amount: bigint) => toDisplayNumber(amount, 'USDC')
  const money = (amount:bigint) => usdcFmt(formatDecimal(amount,'USDC'))
  const buckets = movement.buckets.map(b => ({ start:b.start, inflow:display(b.inflow), outflow:display(b.outflow) }))
  const count = buckets.length
  const peak = Math.max(0, ...buckets.flatMap((b) => [b.inflow, b.outflow]))
  const hasData = operations > 0
  const W = 560
  const H = 150
  const padB = 20
  const slot = W / count
  const barW = Math.max(3, Math.min(14, slot / 2.6))
  const y = (v: number) => (peak > 0 ? ((H - padB - 6) * v) / peak : 0)
  const dateLabel = (ts: number) => new Date(ts).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', timeZone:'UTC' })

  return (
    <TCard className="flex h-full flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PanelTitle
          icon={<BarChart3 size={18} />}
          title={t('Movimentação de USDC', 'USDC movement')}
          subtitle={t('Entradas e saídas na tesouraria', 'Inflows and outflows in the treasury')}
        />
        <div className="flex items-center gap-2">
          <Hint
            text={t(
              'Principal confirmado da Gateway, incluindo depósitos e retiradas para carteira própria. Taxas são apuradas separadamente.',
              'Confirmed Gateway principal including deposits and withdrawals to owned wallets. Fees are accounted for separately.',
            )}
          />
        <div className="inline-flex gap-1.5" role="group" aria-label={t('Período', 'Period')}>
          {PERIODS.map((p) => (
            <button
              key={p}
              onClick={() => onPeriod(p)}
              aria-pressed={period === p}
              className={clsx('min-h-8 rounded-full border px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60', period === p ? 'border-violet/70 bg-violet/25 text-ink' : 'border-line text-muted hover:text-ink')}
            >
              {t(`${p} dias`, `${p}d`)}
            </button>
          ))}
        </div>
        </div>
      </div>

      {movement.pendingOperations > 0 && <p className="text-xs text-muted">{t('Operações pendentes','Pending operations')} · {movement.pendingOperations} · {t('Principal submetido','Submitted principal')} {money(movement.pendingPrincipal)} USDC</p>}
      {!hasData ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center">
          <Wallet size={34} className="mb-1 text-subtle" strokeWidth={1.4} />
          <p className="text-sm font-semibold">{t('Sem movimentações no período', 'No movements in this period')}</p>
          <p className="text-xs text-subtle">{t('As operações realizadas aparecerão aqui.', 'Completed operations will appear here.')}</p>
        </div>
      ) : (
        <>
          <dl className="mb-3 grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="label flex items-center gap-1.5">
                <i className="size-2 rounded-full bg-ok" /> {t('Recebido', 'Received')}
              </dt>
              <dd className="num mt-0.5 font-semibold text-ok">{money(movement.inflow)}</dd>
            </div>
            <div>
              <dt className="label flex items-center gap-1.5">
                <i className="size-2 rounded-full bg-bad" /> {t('Enviado', 'Sent')}
              </dt>
              <dd className="num mt-0.5 font-semibold text-bad">{money(movement.outflow)}</dd>
            </div>
            <div>
              <dt className="label">{t('Operações', 'Operations')}</dt>
              <dd className="num mt-0.5 font-semibold">{operations}</dd>
            </div>
          </dl>
          <p className="text-xs text-muted">{t('Principal líquido','Net principal')} · {money(movement.net)} USDC
            {movement.fees > 0n && <> · {t('Taxas Gateway lançadas','Posted Gateway fees')} {money(movement.fees)} · {t('Líquido após taxas lançadas','Net after posted fees')} {money(movement.afterFees)} USDC</>}</p>
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t('Entradas e saídas de USDC no período', 'USDC inflows and outflows in the period')}>
            <line x1="0" x2={W} y1={H - padB} y2={H - padB} style={{ stroke: C.grid }} />
            {buckets.map((b, i) => {
              const cx = i * slot + slot / 2
              return (
                <g key={i}>
                  <title>
                    {`${dateLabel(b.start)}: ${t('recebido', 'received')} ${usdcFmt(b.inflow)} · ${t('enviado', 'sent')} ${usdcFmt(b.outflow)} USDC`}
                  </title>
                  <rect x={cx - barW - 1} y={H - padB - y(b.inflow)} width={barW} height={y(b.inflow)} rx="2" style={{ fill: C.ok }} />
                  <rect x={cx + 1} y={H - padB - y(b.outflow)} width={barW} height={y(b.outflow)} rx="2" style={{ fill: C.bad }} />
                </g>
              )
            })}
            <text x="0" y={H - 5} fontSize="10" style={{ fill: C.text }}>
              {dateLabel(start)}
            </text>
            <text x={W} y={H - 5} fontSize="10" textAnchor="end" style={{ fill: C.text }}>
              {dateLabel(end)}
            </text>
          </svg>
        </>
      )}
    </TCard>
  )
}
