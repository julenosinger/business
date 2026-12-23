import {FreightTrace} from './FreightTrace'
import { DirectResult } from './DirectResult'
import {LinePurpose} from './MaterialRoles'
import { StockTrace } from './StockCost'
import { servicePerformance } from '@/lib/service-profit'
import { quotation } from '@/lib/quotation'
import { AccountHistory } from './ServiceBilling'
import { accountOutstandingMinor } from '@/lib/account-balances'
import { useState } from 'react'
import { t } from '@/lib/i18n'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { entrySale, traceSale } from '@/lib/sale-trace'
import { fmtDate, formatCurrency, formatMinorCurrency, num } from '@/lib/format'
import { CAT_SALES, type Entry, type Sale } from '@/lib/types'

export function CashSale({ entry }: { entry: Entry }) {
  const { data } = useCommittedStore()
  if (entry.sourceKind === 'work-order') {
    const order = data.workOrders.find((o) => o.id === entry.sourceId && o.environment === entry.environment)
    const receipt = order?.advances?.find((r) => r.id === entry.settlementId)
    const event =
      receipt &&
      data.ledger.events.find(
        (e) =>
          e.orgId === data.ledger.orgId &&
          e.environment === entry.environment &&
          e.type === 'customer.advance' &&
          e.id === receipt.eventId &&
          e.payload.cashEntryId === entry.id,
      )
    if (!receipt || !order || !event)
      return <span className="text-xs text-muted">{t('Detalhes indisponíveis', 'Details unavailable')}</span>
    return (
      <details className="whitespace-normal break-words text-left text-xs">
        <summary className="cursor-pointer py-1 font-semibold text-sky">
          {t('Sinal · Detalhes', 'Deposit · Details')}
        </summary>
        <p>
          {order.customerName} · OS {order.id} · {receipt.reference}
        </p>
        <p>
          {t('Adiantamento de cliente', 'Customer advance')} · {event.id} / {event.journalEntryId}
        </p>
        {order.saleId && (
          <p>
            {t('Venda', 'Sale')} · {order.saleId}
          </p>
        )}
      </details>
    )
  }
  if (entry.sourceKind !== 'sale' && entry.category !== CAT_SALES && entry.sourceKind !== 'account') return null
  const sale = entrySale(data, entry)
  if (!sale && entry.sourceKind !== 'sale' && entry.category !== CAT_SALES) return null
  return <SaleDisclosure sale={sale} />
}

export function SaleDisclosure({ sale }: { sale?: Sale }) {
  const { data } = useCommittedStore()
  const network = useNetwork()
  const [open, setOpen] = useState(false)
  const row = sale?.environment === network && traceSale(data, sale)
  if (!sale || !row)
    return <span className="block text-xs text-muted">{t('Detalhes indisponíveis', 'Details unavailable')}</span>
  const { kind, currency, gross, net, account, event } = row
  const amounts = quotation(sale.items, currency, net.total)
  const outstanding = account ? accountOutstandingMinor(account) : null
  const due =
    account && outstanding !== null && outstanding >= 0n && (account.status === 'paid') === (outstanding === 0n)
      ? outstanding
      : null
  const workId =
    sale.workOrderId ?? data.workOrders.find((o) => o.environment === sale.environment && o.saleId === sale.id)?.id
  const order =
    open && workId
      ? data.workOrders.find(
          (o) =>
            o.id === workId &&
            o.environment === network &&
            o.saleId === sale.id &&
            (!o.costing || o.costing.orgId === data.ledger.orgId) &&
            (!o.inventoryEstimate || o.inventoryEstimate.orgId === data.ledger.orgId),
        )
      : undefined
  const performance = order ? servicePerformance(data, order) : undefined
  const method = {
    pix: 'Pix',
    cartao: t('Cartão', 'Card'),
    dinheiro: t('Dinheiro', 'Cash'),
    usdc: 'USDC',
    prazo: t('A prazo', 'On credit'),
  }[sale.method]
  const state =
    sale.canceledAt || account?.canceledAt
      ? t('Cancelada', 'Canceled')
      : !sale.accountId
        ? t('Venda à vista', 'Immediate sale')
        : !account
          ? t('Conta indisponível', 'Account unavailable')
          : account.status === 'paid'
            ? t('Recebida', 'Collected')
            : account.settlements?.length
              ? t('Parcial', 'Partial')
              : t('A receber', 'Receivable')
  return (
    <details
      className="min-w-0 whitespace-normal break-words text-left text-xs leading-5"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer py-1 font-semibold text-sky">
        {kind === 'product'
          ? t('Produto', 'Product')
          : kind === 'service'
            ? t('Serviço', 'Service')
            : t('Venda mista', 'Mixed sale')}{' '}
        · {t('Detalhes', 'Details')}
      </summary>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-fill/[0.03] p-3 text-ink">
          <p className="font-semibold">
            {sale.customerName} · {fmtDate(sale.date)}
          </p>
          <ul className="divide-y divide-line">
            {sale.items.map((item, i) => (
              <li key={i} className="py-1">
                <strong>
                  {item.serviceId ? t('Serviço', 'Service') : t('Produto', 'Product')} · {item.name}
                </strong>
                {(item.use||sale.workOrderId)&&<LinePurpose item={item} items={sale.items}/>}
                {item.description && <p>{item.description}</p>}
                <p className="num">
                  {num(item.qty)}
                  {item.quantityUnit ? ' kg' : ''} × {formatCurrency(item.price, currency, 20)}
                  {item.discount ? ' − ' + formatCurrency(item.discount, currency) : ''} ={' '}
                  {formatMinorCurrency(net.subtotals[i], currency)}
                </p>
              </li>
            ))}
          </ul>
          <p className="num">
            {t('Valor bruto', 'Gross amount')} {formatCurrency(gross.total, currency)} · {t('Desconto', 'Discount')}{' '}
            {amounts ? formatMinorCurrency(amounts.discount, currency) : '—'} ·{' '}
            <strong>
              {sale.delivery?t('Itens líquidos','Net items'):workId ? t('Valor faturado', 'Invoice amount') : t('Líquido', 'Net')}{' '}
              {formatCurrency(net.total, currency)}
            </strong>
          </p>
          <p>
            {method} · {state}
            {account && ' · ' + fmtDate(account.dueDate)}
          </p>
          {account && (
            <>
              <div>
                {t('Saldo a receber', 'Balance due')} ·{' '}
                {due === null || account.canceledAt ? '—' : formatMinorCurrency(due, currency)}
              </div>
              <AccountHistory a={account} />
            </>
          )}
          {sale.delivery&&<FreightTrace f={sale.delivery}/>}
          {performance && <DirectResult p={performance} currency={currency}/>}
          {order && performance?.hasProducts && (
            <div className="space-y-2 border-t border-line pt-2">
              <strong>
                {t('CMV de produtos', 'Product COGS')} ·{' '}
                {performance.productCost === null
                  ? t('Custo pendente', 'Cost pending')
                  : formatMinorCurrency(performance.productCost, currency)}
              </strong>
              <StockTrace p={performance} order={order} />
              {performance.orderProfit !== null && (
                <p>
                  {t('Lucro bruto da OS', 'Order gross profit')} ·{' '}
                  {formatMinorCurrency(performance.orderProfit, currency)}
                </p>
              )}
            </div>
          )}
          <div className="break-all text-muted">
            <p>
              {t('Venda', 'Sale')} · {sale.id}
            </p>
            {workId && (
              <p>
                {t('Ordem', 'Order')} · {workId}
              </p>
            )}
            <p>
              {t('Documento interno', 'Internal document')} · {account?.documentNumber || sale.id}
            </p>
            {sale.accountId && (
              <p>
                {t('Conta', 'Account')} · {sale.accountId}
              </p>
            )}
            <p>
              {t('Evento contábil', 'Accounting event')} · {event?.id ?? '—'}
            </p>
            {event?.journalEntryId && (
              <p>
                {t('Lançamento', 'Journal')} · {event.journalEntryId}
              </p>
            )}
          </div>
        </div>
      )}
    </details>
  )
}
