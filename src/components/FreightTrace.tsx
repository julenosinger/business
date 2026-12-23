import { WorkFiles } from './WorkFiles'
import { t } from '@/lib/i18n'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { inPeriod, type Period } from '@/lib/selectors'
import { formatMinorCurrency } from '@/lib/format'
import { payments } from '@/lib/service-payments'
import { capital, customerCharge, deliveryCost, saleDirect, type TradeFreight } from '@/lib/trade-freight'
import { fromNumber, SUPPORTED_CURRENCIES } from '@/lib/accounting/money'
import { servicePerformance } from '@/lib/service-profit'
import type { Account } from '@/lib/types'

export function FreightTrace({ f }: { f?: TradeFreight }) {
  const { data: d } = useCommittedStore()
  const env = useNetwork()
  if (!f || f.org !== d.ledger.orgId) return null
  const purchase = d.purchases.find((p) => p.environment === env && p.inbound?.id === f.id)
  const sale = d.sales.find((s) => s.environment === env && s.delivery?.id === f.id)
  if (!sale && !purchase) return null
  const shipment = d.shipments.find((s) => s.id === f.shipmentId && s.environment === env)
  const account = f.billId && d.accounts.find((a) => a.id === f.billId && a.environment === env)
  const balance = account && payments(d, account)
  const money = (v: bigint) => formatMinorCurrency(v, f.terms.currency)
  const merchandise = f.shares?.reduce((n, r) => n + BigInt(r.goods), 0n)
  const events = d.ledger.events.filter(
    (e) =>
      e.environment === env &&
      e.orgId === f.org &&
      (e.payload.freightSource === f.id || (!!account && e.payload.accountId === account.id)),
  )
  const m = f.terms
  const payer = {
    supplier: t('Fornecedor', 'Supplier'),
    customer: t('Cliente', 'Customer'),
    merchant: t('Empresa', 'Merchant'),
    third: t('Terceiro', 'Third party'),
  }
  return (
    <div
      className="space-y-1 rounded-lg border border-line p-3 text-xs leading-relaxed [overflow-wrap:anywhere]"
      data-testid="freight-trace"
    >
      <p className="font-semibold">
        {purchase ? t('Frete de compra', 'Inbound freight') : t('Entrega e frete', 'Delivery & Freight')} ·{' '}
        {f.shipmentId} · {m.provider === 'own' ? t('Logística própria', 'Own logistics') : f.provider}
      </p>
      <p>
        {t('Responsável', 'Payer')} · {payer[m.payer]} {m.reference && ' · ' + m.reference}
      </p>
      {f.review && (
        <p>
          {t('Proposta original', 'Original proposal')} · {f.review.proposal.amount} {m.currency} · {f.review.at} ·{' '}
          {f.review.by}
        </p>
      )}
      {f.terms.deferred ? (
        <p>{t('Valor ou classificação pendente', 'Amount or classification pending')}</p>
      ) : (
        purchase &&
        merchandise !== undefined && (
          <>
            <p>
              {t('Mercadorias', 'Merchandise')} · {money(merchandise)} ·{' '}
              {t('Frete a incorporar', 'Freight to capitalize')} · {money(capital(f))}
            </p>
            <p>
              {t('Aquisição prevista', 'Planned acquisition')} · {money(merchandise + capital(f))} ·{' '}
              {t('Frete incorporado', 'Capitalized to date')} ·{' '}
              {money(
                d.moves
                  .filter((r) => r.environment === env && r.purchaseId === purchase.id)
                  .reduce((n, r) => n + BigInt(r.costAddedMinor ?? 0), 0n),
              )}
            </p>
            {!!capital(f) &&
              f.shares?.map((r, i) => (
                <p key={i}>
                  {purchase.items[i]?.name} · +{money(BigInt(r.freight))}
                </p>
              ))}
            {m.included && <p>{t('Frete já incluído nos itens', 'Freight included in item prices')}</p>}
            {m.treatment === 'expense' && !!BigInt(f.cost) && (
              <p>
                {t('Transporte operacional', 'Operating freight')} · {money(BigInt(f.cost))}
              </p>
            )}
          </>
        )
      )}
      {sale && (
        <>
          <p>
            {t('Frete cobrado', 'Delivery charged')} · {money(customerCharge(sale))} ·{' '}
            {t('Custo da empresa', 'Merchant cost')} ·{' '}
            {m.unknown ? t('Pendente de conciliação', 'Pending reconciliation') : money(BigInt(f.cost))}
          </p>
          <p>
            {t('Total da fatura', 'Invoice total')} · {money(fromNumber(sale.total, m.currency)!)} ·{' '}
            {t('CMV', 'COGS')} · {sale.cogsStatus ? '—' : money(fromNumber(sale.cogs, m.currency)!)}
          </p>
          {m.address && <p>{m.address}</p>}
        </>
      )}
      {account && (
        <p>
          {t('Conta', 'Bill')} {account.id} · {t('Baixa administrativa', 'Administrative settlement')}{' '}
          {balance ? money(balance.admin) : '—'} · {t('Saldo da conta', 'Open balance')}{' '}
          {balance ? money(balance.open) : '—'}
        </p>
      )}
      {m.notes && <p>{m.notes}</p>}
      {!!m.files?.length && <WorkFiles files={m.files} />}
      <p className="text-muted">{events.map((e) => e.journalEntryId || e.id).join(' · ')}</p>
      {(shipment?.status === 'cancelled' ||
        sale?.canceledAt ||
        d.returns.some((r) => r.shipmentId === f.shipmentId)) && (
        <p className="text-warn">
          {t(
            'Confira o frete antes de qualquer estorno ou devolução. Não há reembolso automático.',
            'Reconcile freight before a reversal or return. No automatic refunds.',
          )}
        </p>
      )}
    </div>
  )
}

export function BillFreight({ account: a }: { account: Account }) {
  const { data: d } = useCommittedStore()
  const f =
    d.purchases.find((p) => p.inbound?.billId === a.id)?.inbound ??
    d.sales.find((s) => s.delivery?.billId === a.id || (s.delivery && s.accountId === a.id))?.delivery
  return f ? (
    <details className="mt-1 whitespace-normal">
      <summary className="cursor-pointer text-xs text-sky">{t('Ver frete', 'View freight')}</summary>
      <FreightTrace f={f} />
    </details>
  ) : null
}

export function FreightReport({ period }: { period: Period }) {
  const { data: d } = useCommittedStore()
  const env = useNetwork()
  const rows = SUPPORTED_CURRENCIES.map((c) => {
    const sales = d.sales.filter(
      (s) => s.environment === env && !s.canceledAt && s.currency === c && s.delivery && inPeriod(s.date, period),
    )
    const orders = d.purchases.filter(
      (p) => p.environment === env && p.currency === c && p.inbound && inPeriod(p.date, period),
    )
    if (!sales.length && !orders.length) return null
    const money = (v: bigint) => formatMinorCurrency(v, c)
    const charges = sales.reduce((n, s) => n + customerCharge(s), 0n)
    const costs = sales.map((s) => deliveryCost(d, s))
    const pending = orders.some((p) => p.inbound?.terms.deferred)
    const added = orders.reduce((n, p) => n + capital(p.inbound), 0n)
    const received = d.moves
      .filter((m) => m.environment === env && orders.some((p) => p.id === m.purchaseId))
      .reduce((n, m) => n + BigInt(m.costAddedMinor ?? 0), 0n)
    return (
      <section key={c} className="space-y-2 border-t border-line pt-2 text-sm">
        <h3 className="font-semibold">{c}</h3>
        <p>
          {t('Frete de aquisição previsto / incorporado', 'Planned / capitalized freight')} ·{' '}
          {pending ? t('Pendente', 'Pending') : money(added)} / {money(received)}
        </p>
        <p>
          {t('Cobrado em vendas / despesa de entrega', 'Charged on sales / delivery expense')} · {money(charges)} /{' '}
          {costs.includes(null)
            ? t('Provisório', 'Provisional')
            : money(costs.reduce<bigint>((n, v) => n + (v ?? 0n), 0n))}
        </p>
        {sales.map((s) => {
          const o = d.workOrders.find((o) => o.saleId === s.id && o.environment === env)
          const v = o && servicePerformance(d, o).consolidated
          const result = v ? v.result : s.workOrderId ? null : saleDirect(d, s)
          const revenue = fromNumber(s.total, c)
          return (
            <details key={s.id} className="text-xs">
              <summary className="cursor-pointer py-1">
                {s.customerName} · {t('Resultado direto', 'Direct result')} {result === null ? '—' : money(result)}
                {!!revenue && result !== null
                  ? ' · ' + String(Number((result * 10000n) / revenue) / 100) + '%'
                  : ''}
                {(result === null || (v && !v.complete)) && t(' · provisório', ' · provisional')}
              </summary>
              <FreightTrace f={s.delivery} />
            </details>
          )
        })}
        {orders.map((p) => (
          <details key={p.id} className="text-xs">
            <summary className="cursor-pointer py-1">
              {p.id} · {p.supplierName}
            </summary>
            <FreightTrace f={p.inbound} />
          </details>
        ))}
      </section>
    )
  })
  return rows.some(Boolean) ? (
    <details className="space-y-3 rounded-xl border border-line p-4">
      <summary className="cursor-pointer font-semibold">{t('Fretes por moeda', 'Freight by currency')}</summary>
      <p className="text-xs text-muted">
        {t(
          'Pedidos e vendas do período. A incorporação acompanha o recebimento. Baixas não alteram a margem.',
          'Orders and sales in this period. Capitalization follows receipt. Settlements do not change margin.',
        )}
      </p>
      {rows}
    </details>
  ) : null
}
