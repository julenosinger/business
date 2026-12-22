import { useState } from 'react'
import { useNetwork } from '@/lib/network'
import { toast } from 'sonner'
import { Button, Field, Modal, inputCls, textareaCls } from './ui'
import { DateField } from './DateField'
import { t } from '@/lib/i18n'
import {validPurposes} from '@/lib/order-builder'
import { uiAction } from '@/lib/ui-action'
import { fmtDate, formatMinorCurrency, originalMoney, today } from '@/lib/format'
import { accountOutstandingMinor } from '@/lib/account-balances'
import { useCommittedStore } from '@/lib/committed-store'
import { formatDecimal, fromNumber, parseMinor } from '@/lib/accounting/money'
import {
  amountMinor,
  advanceTotal,
  balances,
  billing,
  division,
  potentialSales,
  validReceipt,
  validSchedule,
} from '@/lib/service-billing'
import { receiptIssue, type ReceiptError } from '@/lib/admin-receipts'
import { quotation } from '@/lib/quotation'
import { QuoteBreakdown } from './Quotation'
import type { Account, AdminMethod, CurrencyCode, OrderTerms, ReceiptInput, Sale, WorkOrder } from '@/lib/types'

const methodNames = () => ({
  pix: 'Pix',
  dinheiro: t('Dinheiro', 'Cash'),
  cartao: t('Cartão', 'Card'),
  transfer: t('Transferência', 'Transfer'),
})
const localValue = (input: string, c: CurrencyCode) => parseMinor(input.trim().replace(',', '.'), c)
function receiptProblem(code: ReceiptError) {
  const labels: Record<ReceiptError, string> = {
    amount: t('Informe um valor maior que zero.', 'Enter a positive amount.'),
    excess: t('O valor supera o saldo em aberto.', 'Amount exceeds the outstanding balance.'),
    precision: t(
      'Use um separador decimal e até 6 casas em USDC ou 2 nas outras moedas.',
      'Use one decimal separator and up to 6 places for USDC or 2 for other currencies.',
    ),
    date: t('Use uma data entre a última movimentação e hoje.', 'Use a date between the latest activity and today.'),
    reference: t('Informe a referência do recebimento.', 'Enter the receipt reference.'),
    duplicate: t(
      'Referência já usada nesta cobrança. Confira o histórico antes de prosseguir.',
      'Reference already used on this bill. Review its history first.',
    ),
    paid: t('Este título já foi liquidado. Consulte o histórico.', 'Already settled. Review the receipt history.'),
    canceled: t('O registro está cancelado.', 'The record is canceled.'),
    closed: t(
      'Período contábil fechado na data informada. Consulte a Contabilidade.',
      'Accounting period closed for this date. Check Accounting.',
    ),
    pending: t(
      'Há uma cobrança Gateway aberta. Confira a conciliação antes de receber.',
      'An open Gateway request awaits reconciliation.',
    ),
    access: t(
      'Registro indisponível nesta organização ou ambiente. Confira a sessão.',
      'Record unavailable for this organization or environment. Check the session.',
    ),
    conflict: t(
      'A operação já foi registrada com outros dados. Confira o histórico.',
      'This operation was recorded with different details. Review the history.',
    ),
    stale: t(
      'O saldo ou o registro mudou. Reabra e confira o saldo.',
      'The record or balance changed. Reopen and review the balance.',
    ),
    integrity: t(
      'Não foi possível conciliar o título, as parcelas e o razão. Confira os lançamentos em Contabilidade.',
      'The receivable, installments and ledger could not be reconciled. Review Accounting.',
    ),
    source: t(
      'Venda e título não correspondem. Confira a venda de origem.',
      'Sale and receivable do not match. Check the original sale.',
    ),
    adapter: t(
      'Integração contábil desativada. Confira as configurações de lançamentos.',
      'Accounting integration is off. Check posting settings.',
    ),
    storage: t(
      'Gravação não confirmada. Reabra e confira o histórico antes de repetir.',
      'Save unconfirmed. Reopen and check history before retrying.',
    ),
    review: t('Confira a possível venda anterior na ordem.', 'Review the possible prior sale on the order.'),
    currency: t('Moeda ausente ou inválida. Confira o documento.', 'Missing or invalid currency. Check the document.'),
    invalid: t('Confira a forma de recebimento e os campos informados.', 'Check the receipt method and fields.'),
  }
  return labels[code]
}
export const emptyPlan = () => ({
  now: false,
  value: '',
  date: today(),
  reference: '',
  notes: '',
  method: 'pix' as AdminMethod,
  count: '1',
  custom: [] as { dueDate: string; value: string }[],
})
type Plan = ReturnType<typeof emptyPlan>
type SetPlan = (v: Plan) => void
function receiptFrom(plan: Plan, c: CurrencyCode): ReceiptInput {
  return {
    amountMinor: String(localValue(plan.value, c) ?? ''),
    date: plan.date,
    method: plan.method,
    reference: plan.reference.trim(),
    notes: plan.notes.trim(),
  }
}
function ReceiptFields({ plan, change, fixed = false }: { plan: Plan; change: SetPlan; fixed?: boolean }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Valor recebido', 'Amount received')} required>
          <input
            className={inputCls}
            autoComplete="off"
            name="received"
            inputMode="decimal"
            value={plan.value}
            onChange={(e) => change({ ...plan, value: e.target.value, custom: [] })}
            required
          />
        </Field>
        <Field label={t('Forma de recebimento', 'Receipt method')}>
          <select
            className={inputCls}
            name="receipt-method"
            value={plan.method}
            onChange={(e) => change({ ...plan, method: e.target.value as AdminMethod })}
          >
            {Object.entries(methodNames()).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        {fixed ? (
          <p className="self-center text-sm text-muted">
            {t('Recebido em', 'Received on')} {fmtDate(plan.date)}
          </p>
        ) : (
          <Field label={t('Data de recebimento', 'Receipt date')}>
            <DateField value={plan.date} onChange={(date) => change({ ...plan, date })} />
          </Field>
        )}
        <Field label={t('Referência do recebimento', 'Receipt reference')} required>
          <input
            name="reference"
            className={inputCls}
            maxLength={100}
            placeholder={t('Nº do comprovante', 'Receipt number')}
            value={plan.reference}
            onChange={(e) => change({ ...plan, reference: e.target.value })}
            required
          />
        </Field>
      </div>
      <Field label={t('Observações do recebimento', 'Receipt notes')}>
        <input
          className={inputCls}
          value={plan.notes}
          maxLength={400}
          onChange={(e) => change({ ...plan, notes: e.target.value })}
        />
      </Field>
      <p className="text-xs text-muted">
        {t(
          'Registre apenas valores já recebidos. A baixa administrativa não movimenta fundos nem comprova uma transação na rede.',
          'Only record funds already received. An administrative receipt does not transfer money or verify an on-chain payment.',
        )}
      </p>
    </div>
  )
}

export function remaining(order: WorkOrder, plan: Plan) {
  const advanced = advanceTotal(order),
    total = fromNumber(order.total, order.currency)
  const amount = plan.now ? localValue(plan.value, order.currency) : 0n
  return total === null || advanced === null || amount === null || amount < 0n || amount + advanced > total
    ? null
    : total - advanced - amount
}
function schedule(o: WorkOrder, p: Plan, first: string) {
  const n = remaining(o, p)
  if (n === null || n === 0n) return []
  return p.custom.length
    ? p.custom
    : division(n, Number(p.count), first).map((x) => ({
        value: formatDecimal(BigInt(x.amountMinor), o.currency),
        dueDate: x.dueDate,
      }))
}
export function orderTerms(o: WorkOrder, p: Plan, first: string): OrderTerms | null {
  const balance = remaining(o, p)
  const receipt = p.now ? receiptFrom(p, o.currency) : undefined
  if (balance === null || !first || (receipt && !validReceipt(receipt, o.currency, today(), today()))) return null
  const installments = schedule(o, p, first).map((x) => ({
    dueDate: x.dueDate,
    amountMinor: String(localValue(x.value, o.currency) ?? ''),
  }))
  if ((installments.length && first < today()) || !validSchedule(installments, balance)) return null
  return { expectedAdvance: String(advanceTotal(o)), installments, receipt }
}
export function BillingFields({
  order,
  plan,
  change,
  due,
  setDue,
}: {
  order: WorkOrder
  plan: Plan
  change: SetPlan
  due: string
  setDue: (v: string) => void
}) {
  const fmt = (v: bigint | null) => (v === null ? '—' : formatMinorCurrency(v, order.currency))
  const rows = schedule(order, plan, due)
  const balance = remaining(order, plan)
  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-fill/5 p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-1">
          <span>{t('Sinais recebidos', 'Deposits received')}</span>
          <b>{fmt(advanceTotal(order))}</b>
        </div>
        <label className="my-3 flex cursor-pointer items-center gap-2 font-semibold">
          <input
            type="checkbox"
            checked={plan.now}
            onChange={(e) => change({ ...plan, now: e.target.checked, custom: [] })}
          />
          {t('Registrar entrada agora', 'Record down payment now')}
        </label>
        {plan.now && <ReceiptFields plan={plan} change={change} fixed />}
        <div className="mt-3 flex flex-wrap justify-between gap-1 border-t border-line pt-3">
          <span>{t('Saldo a receber', 'Balance due')}</span>
          <b className="num text-base">{fmt(balance)}</b>
        </div>
      </div>
      {balance !== 0n && (
        <>
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <Field label={t('1º vencimento', 'First due date')}>
              <DateField
                value={due}
                onChange={(v) => {
                  setDue(v)
                  change({ ...plan, custom: [] })
                }}
              />
            </Field>
            <Field label={t('Parcelas', 'Installments')}>
              <input
                name="installments"
                className={inputCls}
                type="number"
                min={1}
                max={120}
                value={plan.count}
                onChange={(e) => change({ ...plan, count: e.target.value, custom: [] })}
              />
            </Field>
          </div>
          {rows.length > 1 && (
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-line p-2">
              <p className="text-xs text-muted">
                {t(
                  'Ajuste datas e valores. Os recebimentos abatem a parcela mais antiga primeiro.',
                  'Adjust dates and amounts. Receipts settle the oldest installment first.',
                )}
              </p>
              {rows.map((row, i) => {
                const patch = (v: Partial<typeof row>) =>
                  change({ ...plan, custom: rows.map((r, j) => (i === j ? { ...r, ...v } : r)) })
                return (
                  <div key={i} className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-xs">
                    <span>{i + 1}</span>
                    <input
                      aria-label={t('Vencimento ', 'Due date ') + (i + 1)}
                      type="date"
                      className={inputCls + ' min-w-0'}
                      value={row.dueDate}
                      readOnly={i === 0}
                      onChange={(e) => patch({ dueDate: e.target.value })}
                    />
                    <input
                      aria-label={t('Valor da parcela ', 'Installment amount ') + (i + 1)}
                      inputMode="decimal"
                      className={inputCls + ' min-w-0'}
                      value={row.value}
                      onChange={(e) => patch({ value: e.target.value })}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}
      {!orderTerms(order, plan, due) && (
        <p role="alert" className="text-sm text-bad">
          {t(
            'Confira a entrada, a referência, os vencimentos em ordem crescente e a soma das parcelas.',
            'Check the down payment, reference, increasing due dates and installment sum.',
          )}
        </p>
      )}
    </div>
  )
}

export function ReceiptDialog({
  account,
  order,
  full = false,
  onClose,
}: {
  account?: Account
  order?: WorkOrder
  full?: boolean
  onClose: () => void
}) {
  const { data, submitReceipt } = useCommittedStore()
  const network = useNetwork()
  const context = JSON.stringify([
    data.ledger.orgId,
    data.settings.aiWorkspaceId,
    data.ledger.orgId === 'local' && !data.settings.aiWorkspaceId ? data.settings.company : '',
    network,
  ])
  const [scope] = useState(context)
  const [operationId] = useState(() => crypto.randomUUID())
  const [problem, setProblem] = useState<ReceiptError>()
  const c = account?.currency ?? order?.currency
  const due = account ? accountOutstandingMinor(account) : order ? billing(data, order).due : null
  const [p, set] = useState(() => ({ ...emptyPlan(), value: full && due && c ? formatDecimal(due, c) : '' }))
  const [busy, wait] = useState(false)
  if (!c || !due || due <= 0n) return null
  const r = receiptFrom(p, c)
  const source =
    account &&
    data.sales.find(
      (s) => s.environment === account.environment && s.id === account.sourceId && s.accountId === account.id,
    )
  const min =
    account?.settlements?.slice(-1)[0]?.date ??
    source?.date ??
    account?.issuedAt ??
    order?.advances?.slice(-1)[0]?.date ??
    order?.date ??
    '0001-01-01'
  const issue = receiptIssue(r, c, min, today(), due)
  const valid = !issue
  const live = account && data.accounts.find((a) => a.id === account.id && a.environment === network)
  const stale =
    scope !== context ||
    (account
      ? JSON.stringify(live) !== JSON.stringify(account)
      : !order ||
        !data.workOrders.some(
          (w) => w.id === order.id && w.environment === network && JSON.stringify(w) === JSON.stringify(order),
        ))
  const changed: ReceiptError =
    scope !== context || (account && !live)
      ? 'access'
      : live?.canceledAt
        ? 'canceled'
        : live?.status === 'paid'
          ? 'paid'
          : 'stale'
  const title = account
    ? t('Registrar recebimento', 'Record receipt')
    : order?.status === 'draft'
      ? t('Aprovar com sinal', 'Approve with deposit')
      : t('Registrar sinal', 'Record deposit')
  return (
    <Modal open title={title} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={uiAction(async (e) => {
          e.preventDefault()
          if (busy || !valid || stale) return
          wait(true)
          try {
            const result = await submitReceipt({
              kind: account ? 'receivable' : 'advance',
              id: account?.id ?? order!.id,
              approve: order?.status === 'draft',
              expected: String(due),
              receipt: r,
              operationId,
            })
            if (result.ok) {
              toast.success(
                result.replayed
                  ? t('Recebimento já confirmado.', 'Receipt already confirmed.')
                  : t('Recebimento registrado.', 'Receipt recorded.'),
              )
              onClose()
            } else setProblem(result.code)
          } finally {
            wait(false)
          }
        })}
      >
        <p className="break-words font-semibold">
          {account?.contactName ?? order?.customerName} · {formatMinorCurrency(due, c)}
        </p>
        {!account && (
          <p className="text-sm text-muted">
            {t(
              'O sinal fica como adiantamento do cliente até o faturamento.',
              'The deposit remains a customer advance until invoicing.',
            )}
          </p>
        )}
        <ReceiptFields
          plan={p}
          change={(v) => {
            setProblem(undefined)
            set(v)
          }}
        />
        {valid && (
          <p className="font-semibold">
            {t('Saldo após recebimento', 'Balance after receipt')} ·{' '}
            {formatMinorCurrency(due - BigInt(r.amountMinor), c)}
          </p>
        )}
        {(stale || problem || (issue && !!p.value)) && (
          <p role="alert" className="text-sm text-bad">
            {receiptProblem(stale ? changed : (problem ?? issue!))}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('Voltar', 'Back')}
          </Button>
          <Button type="submit" disabled={busy || stale || !valid}>
            {t('Confirmar recebimento', 'Confirm receipt')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function ReceiptLine({ r, c }: { r: ReceiptInput; c: CurrencyCode }) {
  const value = amountMinor(r.amountMinor)
  return (
    <span>
      {fmtDate(r.date)} · {value === null ? '—' : formatMinorCurrency(value, c)} · {methodNames()[r.method]} ·{' '}
      {r.reference}
      {r.notes ? ' · ' + r.notes : ''}
    </span>
  )
}
export function AccountHistory({ a }: { a: Account }) {
  const { data } = useCommittedStore()
  const sale =
    a.source === 'sale'
      ? data.sales.find((s) => s.environment === a.environment && s.id === a.sourceId && s.accountId === a.id)
      : undefined
  const order = sale && data.workOrders.find((o) => o.environment === sale.environment && o.saleId === sale.id)
  const event =
    sale &&
    data.ledger.events.find(
      (e) =>
        e.environment === a.environment &&
        e.type === 'sale.recorded' &&
        e.source.recordId === sale.id &&
        e.orgId === data.ledger.orgId,
    )
  const outstanding = accountOutstandingMinor(a),
    c = a.currency,
    total = c ? fromNumber(a.amount, c) : null
  const due =
    a.canceledAt || outstanding === null || outstanding < 0n || (a.status === 'paid') !== (outstanding === 0n)
      ? null
      : outstanding
  const rows = due === null ? [] : balances(a)
  return (
    <details className="mt-1 space-y-2 whitespace-normal break-words text-xs text-muted">
      <summary className="cursor-pointer font-semibold text-sky">
        {t('Título e recebimentos', 'Receivable and receipts')} ·{' '}
        {a.canceledAt
          ? t('Cancelado', 'Canceled')
          : a.status === 'paid'
            ? t('Quitado', 'Settled')
            : a.settlements?.length
              ? t('Parcial', 'Partial')
              : t('Em aberto', 'Open')}
      </summary>
      <p>
        {a.contactName} · {a.documentNumber ?? a.id} · {fmtDate(a.dueDate)}
      </p>
      {sale && order && billing(data, order).sale?.id === sale.id && <QuoteBreakdown order={order} />}
      {total !== null && due !== null && c && (
        <p>
          {order ? t('Valor faturado', 'Invoice amount') : t('Original', 'Original')} {formatMinorCurrency(total, c)} ·{' '}
          {t('Recebido', 'Received')} {formatMinorCurrency(total - due, c)} · {t('Saldo', 'Balance')}{' '}
          {formatMinorCurrency(due, c)}
        </p>
      )}
      {sale && (
        <p>
          {t('Venda', 'Sale')} {sale.id} {order && ' · OS ' + order.id} · {event?.id ?? '—'} /{' '}
          {event?.journalEntryId ?? '—'}
        </p>
      )}
      {c &&
        rows.map((row, i) => (
          <p key={i}>
            {i + 1}/{rows.length} · {fmtDate(row.dueDate)} · {formatMinorCurrency(BigInt(row.amountMinor), c)} ·{' '}
            {row.balance === 0n
              ? t('Quitada', 'Settled')
              : t('Saldo ', 'Balance ') + formatMinorCurrency(row.balance, c)}
          </p>
        ))}
      {a.settlements?.map((s) => {
        const ev = data.ledger.events.find(
          (e) =>
            e.environment === a.environment &&
            e.orgId === data.ledger.orgId &&
            e.payload.accountId === a.id &&
            e.payload.settlementId === s.id,
        )
        const adv = order?.advances?.find((x) => x.id === s.advanceId)
        return (
          <div key={s.id} className="border-t border-line pt-2">
            <b>
              {adv
                ? t('Sinal aplicado', 'Deposit applied')
                : s.treasuryTx
                  ? s.verified
                    ? t('Verificado', 'Verified')
                    : t('Em verificação', 'Verification pending')
                  : t('Baixa administrativa', 'Administrative receipt')}
            </b>{' '}
            ·{' '}
            {adv && c ? (
              <ReceiptLine r={adv} c={c} />
            ) : s.administrative && c ? (
              <ReceiptLine r={s.administrative} c={c} />
            ) : (
              fmtDate(s.date) + ' · ' + originalMoney(s.amount, c)
            )}
            <p className="break-all">
              {s.id} · {ev?.id ?? '—'} / {ev?.journalEntryId ?? '—'}
            </p>
          </div>
        )
      })}
    </details>
  )
}

function ReviewLink({ order, sale }: { order: WorkOrder; sale: Sale }) {
  const { reconcileWorkOrder } = useCommittedStore()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [decision, setDecision] = useState('')
  return (
    <div className="rounded-xl border border-warn/40 p-3 text-sm">
      <p className="font-semibold text-warn">
        {t('Confira a venda avulsa antes de cobrar', 'Review the standalone sale before billing')}
      </p>
      <p className="my-2 break-all">
        {sale.customerName} · {fmtDate(sale.date)} · {originalMoney(sale.total, sale.currency)} · {sale.id}
      </p>
      <Button variant="subtle" small onClick={() => setOpen(true)}>
        {t('Conferir vínculo', 'Review link')}
      </Button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={t('Conciliação da ordem', 'Work order reconciliation')}>
          <form
            className="space-y-4"
            onSubmit={uiAction(async (e) => {
              e.preventDefault()
              if (decision !== 'linked' && decision !== 'distinct') return
              if (await reconcileWorkOrder({ orderId: order.id, saleId: sale.id, decision, evidence: reason })) {
                setOpen(false)
                toast.success(t('Revisão registrada.', 'Review recorded.'))
              } else
                toast.error(
                  t(
                    'Não foi possível validar a venda e o lançamento.',
                    'The sale and journal entry could not be validated.',
                  ),
                )
            })}
          >
            <p className="break-all">
              OS {order.id} · {order.customerName}
            </p>
            <p className="break-all">
              {t('Venda', 'Sale')} {sale.id} · {sale.customerName} · {fmtDate(sale.date)} · {sale.method}
            </p>
            {sale.items.map((i) => (
              <div key={i.productId ?? i.serviceId}>
                {i.qty} × {i.name} · {originalMoney(i.price, sale.currency)}
              </div>
            ))}
            <p className="text-sm text-muted">
              {t(
                'A coincidência de itens e valores não comprova o vínculo. Verifique o comprovante. Vincular mantém a venda e o cliente originais, sem criar receita ou baixa.',
                'Matching items and amounts do not prove a link. Check the receipt. Linking preserves the original sale and customer without new revenue or payment.',
              )}
            </p>
            <Field label={t('Decisão', 'Decision')}>
              <select className={inputCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
                <option value="">{t('Selecione', 'Select')}</option>
                {!order.advances?.length && (
                  <option value="linked">
                    {t('Comprovante confirma a mesma operação', 'Evidence confirms the same transaction')}
                  </option>
                )}
                <option value="distinct">{t('São operações diferentes', 'Separate transactions')}</option>
              </select>
            </Field>
            <Field label={t('Documento conferido e justificativa', 'Reviewed document and reason')}>
              <textarea
                className={textareaCls}
                value={reason}
                maxLength={400}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={!decision || reason.trim().length < 6}>
              {t('Confirmar revisão', 'Confirm review')}
            </Button>
          </form>
        </Modal>
      )}
    </div>
  )
}

export function billingLabel(state: string) {
  return (
    (
      {
        invoiced: t('Faturada', 'Invoiced'),
        paid: t('Recebida integralmente', 'Fully received'),
        partial: t('Recebida em parte', 'Partially received'),
        unbilled: t('Não faturada', 'Not invoiced'),
        reversed: t('Venda cancelada', 'Sale canceled'),
      } as Record<string, string>
    )[state] ?? t('Revisar vínculo', 'Review link')
  )
}
export function OrderBilling({ order }: { order: WorkOrder }) {
  const { data } = useCommittedStore()
  const [target, show] = useState<Account | WorkOrder>()
  const { advanced, total, due, account, state, sale } = billing(data, order)
  const money = (n: bigint | null) => (n === null ? '—' : formatMinorCurrency(n, order.currency))
  const q = quotation(order.items, order.currency, order.total)
  const ready=validPurposes(order.items,true)
  const canceled = order.status === 'canceled'
  const received = total !== null && due !== null ? total - due : null
  const customer = data.contacts.find(
    (c) => c.environment === order.environment && c.id === order.customerId && c.kind === 'customer',
  )
  const candidates = potentialSales(data, order)
  return (
    <div className="space-y-3 rounded-xl border border-line bg-fill/[.025] p-3 text-sm">
      {customer && (
        <p className="break-words text-xs text-muted">
          {[customer.internalCode, customer.phone, customer.email].filter(Boolean).join(' · ')}
        </p>
      )}
      <div data-testid="order-quote" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          [t('Valor bruto', 'Gross quotation'), money(q?.gross ?? null)],
          [t('Desconto', 'Discount'), money(q?.discount ?? null)],
          [
            order.status === 'draft'
              ? t('Orçamento líquido', 'Net quotation')
              : canceled
                ? t('Líquido registrado', 'Recorded net amount')
                : t('Orçamento aprovado', 'Approved net quotation'),
            money(total),
          ],
          [
            t('Valor faturado', 'Invoice amount'),
            sale && !sale.canceledAt && state !== 'reversed' ? money(fromNumber(sale.total, order.currency)) : '—',
          ],
          [canceled ? t('Adiantado', 'Advanced') : t('Recebido', 'Received'), money(canceled ? advanced : received)],
          [t('Saldo a receber', 'Balance due'), money(canceled ? null : due)],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0 break-words">
            <div className="text-xs text-muted">{k}</div>
            <div className="num font-semibold">{v}</div>
          </div>
        ))}
      </div>
      {order.advances?.map((r) => (
        <p className="break-words text-xs" key={r.id}>
          <b>{t('Sinal', 'Deposit')} · </b>
          <ReceiptLine r={r} c={order.currency} /> · {r.eventId}
        </p>
      ))}
      {order.status === 'canceled' && !!advanced && (
        <p role="status" className="text-warn">
          {t(
            'Revisar devolução do sinal. O passivo permanece registrado. Nenhuma devolução executada.',
            'Review the deposit refund. The liability remains recorded. No refund was executed.',
          )}
        </p>
      )}
      {order.reviews?.map((r) => (
        <p className="break-words text-xs text-muted" key={r.saleId}>
          {r.decision === 'linked' ? t('Vínculo confirmado', 'Link confirmed') : t('Venda distinta', 'Separate sale')} ·{' '}
          {r.saleId} · {r.evidence} · {new Date(r.at).toLocaleString(t('pt-BR', 'en-US'))}
        </p>
      ))}
      {candidates.length > 0 && order.status !== 'completed' && (
        <p role="status" className="text-sm text-warn">
          {t(
            'Há venda avulsa com os mesmos itens. Conclua a execução e confira o vínculo antes de cobrar.',
            'A separate sale has matching items. Complete the work and review the link before charging.',
          )}
        </p>
      )}
      {order.status === 'completed' && candidates.map((s) => <ReviewLink key={s.id} order={order} sale={s} />)}
      {account && <AccountHistory a={account} />}
      {state === 'review' && (
        <p role="alert" className="text-warn">
          {t(
            'Verifique a origem e os comprovantes antes de continuar.',
            'Verify source records and receipts before proceeding.',
          )}
        </p>
      )}
      {state === 'unbilled' && order.status !== 'canceled' && ready && due !== null && due > 0n && !candidates.length && (
        <Button small variant="subtle" onClick={() => show(order)}>
          {order.status === 'draft'
            ? t('Aprovar com sinal', 'Approve with deposit')
            : t('Registrar sinal', 'Record deposit')}
        </Button>
      )}
      {account && due !== null && due > 0n && !account.canceledAt && (
        <Button small variant="subtle" onClick={() => show(account)}>
          {t('Registrar recebimento', 'Record receipt')}
        </Button>
      )}
      {target && (
        <ReceiptDialog
          onClose={() => show(undefined)}
          {...('kind' in target ? { account: target } : { order: target })}
        />
      )}
    </div>
  )
}
