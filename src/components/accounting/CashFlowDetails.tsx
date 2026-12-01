import { financialCashFlow } from '@/lib/accounting/cash-flow'
import { formatDecimal } from '@/lib/accounting/money'
import { usdcFmt } from '@/lib/format'
import { t } from '@/lib/i18n'
import type { Period } from '@/lib/selectors'
import type { AppData } from '@/lib/types'

export function CashFlowDetails({ data, period }: {data: AppData; period: Period}) {
  const { gateway, journal, identifiers } = financialCashFlow(data, period)
  const usdc = (value: bigint) => usdcFmt(formatDecimal(value, 'USDC')) + ' USDC'
  const labels = [
    [t('Recebido', 'Received'), usdc(gateway.inflow)],
    [t('Principal enviado', 'Principal sent'), usdc(gateway.outflow)],
    [t('Taxas Gateway escrituradas', 'Posted Gateway fees'), usdc(gateway.fees)],
    [t('Variação Gateway após taxas', 'Gateway change after fees'), usdc(gateway.afterFees)],
    [t('Identificadores incluídos nos recebimentos', 'Payment tags included in receipts'), usdc(identifiers)]
  ]
  return <details className="rounded-lg border border-line p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{t('Conciliar livro-caixa, Gateway e Razão', 'Reconcile cash book, Gateway and ledger')}</summary>
    <p className="my-2 text-muted">{t('O livro-caixa inclui baixas e estornos comerciais. A Gateway mostra movimentos com evidência registrada em todos os depositantes desta base.', 'The cash book includes commercial settlements and reversals. Gateway shows evidenced movements across the depositors in this dataset.')}</p>
    <dl>{labels.map(([label, value])=><div key={label} className="flex flex-wrap justify-between gap-x-2"><dt>{label}</dt><dd className="num">{value}</dd></div>)}</dl>
    <p className="my-2 text-muted">{t('Operações confirmadas', 'Confirmed operations')} · {gateway.operations} · {t('Registros sem confirmação', 'Unconfirmed records')} · {gateway.recorded-gateway.operations}</p>
    <strong>{t('Variação do caixa empresarial no Razão', 'Change in enterprise cash in the ledger')}</strong>
    {journal.size===0 && <p>—</p>}
    {[...journal].map(([code, row])=><p className="num" key={code}>{formatDecimal(row.inflow-row.outflow, code)} {code} (+{formatDecimal(row.inflow, code)} / −{formatDecimal(row.outflow, code)})</p>)}
  </details>
}
