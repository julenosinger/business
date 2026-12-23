import { FeeFields } from './ServiceFee'
import { documentedFee } from '@/lib/service-fees'
import { approvedEstimate, realization, quantityLabel, wholeAllocation } from '@/lib/service-realization'
import { SUPPORTED_CURRENCIES, fromNumber } from '@/lib/accounting/money'
import { accountOutstandingMinor } from '@/lib/account-balances'
import { WorkFiles } from './WorkFiles'
import { PaymentMethod } from './ExpensePayment'
import { useState } from 'react'
import { useCommittedStore } from '@/lib/committed-store'
import { fmtDate, formatMinorCurrency, formatCurrency, today } from '@/lib/format'
import { t } from '@/lib/i18n'
import {
  clarifyMaterial, consumptionOptions, usedSource,
  categories,
  eligibleBill,
  inputCost,
  paymentMinor,
  internalReference,
  type Category,
  type CostDraft,
  type CostError,
  type Source,
} from '@/lib/service-costs'
import type { WorkOrder } from '@/lib/types'
import { uiAction } from '@/lib/ui-action'
import { Button, Field, inputCls, Modal } from './ui'
import { DateField } from './DateField'
import type { Commit } from './WorkPlan'

export const categoryName = (kind: Category) =>
  ({
    part: t('Peças', 'Parts'),
    material: t('Materiais e insumos', 'Materials & supplies'),
    labor: t('Mão de obra', 'Labor'),
    contractor: t('Terceirização', 'Subcontractors'),
    transport: t('Transporte', 'Transport'),
    travel: t('Viagens', 'Travel'),
    rental: t('Aluguel de equipamento', 'Equipment rental'),
    fee: t('Taxas', 'Fees'),
    other: t('Outros', 'Other'),
  })[kind]
export const sourceName = (kind: Source) =>
  ({
    expense: t('Despesa documentada', 'Documented expense'),
    stock: t('Consumo de estoque', 'Stock consumption'),
    labor: t('Horas da equipe', 'Employee time'),
    bill: t('Conta a pagar existente', 'Existing bill'),
  })[kind]
export const issue = (code: CostError) =>
  ({
    origin: t('Confira a origem do custo. Vincule o consumo ou a conta existente, ou confirme uma despesa externa distinta.', 'Review the cost source. Link the stock issue or existing bill, or confirm a distinct external expense.'),
    classification: t(
      'Escolha o tipo de taxa e confira o comprovante exigido. Você pode salvar o rascunho.',
      'Select the fee type and check the required evidence. You can save a draft.',
    ),
    allocation: t(
      'Confira a quantidade restante da estimativa e as realizações já registradas.',
      'Check the remaining estimated quantity and previously recorded actual costs.',
    ),
    payment: t(
      'Confira a forma de pagamento e o valor. A baixa parcial deve ser maior que zero e menor que o custo, na precisão da moeda.',
      'Check the payment method and amount. Partial payment must be positive, below the cost and within currency precision.',
    ),
    access: t('Confira a empresa, a moeda e a permissão da operação.', 'Check organization, currency and access.'),
    stale: t('A origem mudou. Reabra e confira o valor.', 'Source changed. Reopen and check the amount.'),
    state: t('Revise a etapa da ordem e a situação do custo.', 'Review the order stage and cost status.'),
    period: t('O período contábil está fechado.', 'The accounting period is closed.'),
    stock: t('Confira produto, unidade e saldo em estoque.', 'Check product, unit and available stock.'),
    sold: t('Esta peça já está incluída na venda da ordem.', 'This part is already included in this order’s sale.'),
    basis: t('Confira custo médio e moeda documentados no estoque.', 'Check documented inventory cost and currency.'),
    purchase: t(
      'Confira o recebimento, a quantidade ainda disponível e a compra lançada.',
      'Check receipt, remaining quantity and posted purchase.',
    ),
    labor: t(
      'Confira funcionário, admissão e minutos trabalhados no dia.',
      'Check employee, hire date and daily minutes.',
    ),
    bill: t('Escolha uma despesa lançada e ainda sem vínculo.', 'Choose an unallocated posted expense.'),
    duplicate: t(
      'A referência já foi usada. Verifique os lançamentos e contas existentes.',
      'Reference already used. Review existing entries and bills.',
    ),
    invalid: t(
      'Confira descrição, data, quantidade positiva e precisão do valor.',
      'Check description, date, positive quantity and amount precision.',
    ),
    evidence: t(
      'Informe a referência do documento ou a justificativa da correção.',
      'Enter the document reference or reason for correction.',
    ),
    settled: t(
      'Conta com baixa ou operação em curso. Concilie antes de corrigir.',
      'Settled or pending transaction. Reconcile before correction.',
    ),
    dates: t('Confira a sequência das datas.', 'Check the date sequence.'),
    ledger: t(
      'Lançamento não confirmado. Confira o razão e a integração de contas.',
      'Not posted. Check the ledger and account posting rules.',
    ),
    pending: t('Confirme ou descarte os rascunhos antes de revisar.', 'Confirm or discard drafts before review.'),
  })[code]
export function CostEditor({
  o,
  initial,
  submit,
  close,
}: {
  o: WorkOrder
  initial: CostDraft
  submit: Commit
  close: () => void
}) {
  const { data } = useCommittedStore()
  const [x, set] = useState<CostDraft>(() => ({
    ...initial,
    reference: initial.evidence === 'generated' ? '' : initial.reference,
  }))
  const [loading, loadingFiles] = useState(false)
  const plan = approvedEstimate(o, x.estimateId)
  const progress = plan && realization(o, plan)
  const link = {...(plan ? { estimateId: plan.id, allocation: x.allocation } : {}),jobServiceId:x.jobServiceId}
  const [previous, remember] = useState<CostDraft>()
  const [sending, send] = useState(false)
  const [bad, invalid] = useState<CostError>()
  const patch = (next: Partial<CostDraft>) => {
    invalid(undefined)
    set({ ...x, ...next })
  }
  const labor = x.source === 'labor',
    stock = x.source === 'stock',
    bill = x.source === 'bill'
  const items = data.products.filter((p) => p.environment === o.environment && p.active !== false)
  const product = items.find((p) => p.id === x.productId)
  const inbound = product
    ? data.moves.filter(
        (m) => m.environment === o.environment && m.kind === 'in' && m.productId === product.id && m.purchaseId,
      )
    : []
  const staff = data.employees.filter((e) => e.environment === o.environment && e.active)
  const bills = bill ? data.accounts.filter((a) => eligibleBill(data, o, a)) : []
  const expense = x.actual && x.source === 'expense'
  const financial = expense || bill
  const mode = bill ? 'existing' : (x.payment ?? 'later')
  const c = expense ? (x.currency ?? o.currency) : o.currency
  const terms = (target: string) => {
    if (target === 'existing') {
      if (!bill) remember(x)
      set({
        id: x.id,
        ...link,
        source: 'bill',
        actual: true,
        date: today(),
        description: plan ? x.description : '',
        category: x.category,
        unit: '',
        quantity: '1',
        reference: '',
      })
    } else {
      const z = bill ? previous : x
      set({
        ...(z ?? {
          id: x.id,
          ...link,
          source: 'expense',
          actual: true,
          date: today(),
          description: plan?.description ?? '',
          category: x.category,
          unit: plan?.source === 'expense' ? plan.unit : '',
          quantity: plan && progress && plan.source !== 'labor' ? quantityLabel(progress.left) : '1',
          reference: plan ? initial.reference : '',
          supplierId: plan?.source === 'expense' ? plan.supplierId : undefined,
        }),
        payment: target as CostDraft['payment'],
        paidOn: target === 'later' ? undefined : z?.paidOn || today(),
        method: target === 'later' ? undefined : z?.method,
        paidAmount: target === 'partial' ? z?.paidAmount : undefined,
        due: z?.due || today(),
      })
    }
    invalid(undefined)
  }
  const [linkStock, setLinkStock] = useState(false)
  const [moveId, chooseMove] = useState('')
  const risk = expense && clarifyMaterial(o,x)
  const repeat = expense && usedSource(data,o,x.reference)
  const choices = linkStock ? consumptionOptions(data,o) : []
  const selected = choices.find(v=>v.source.moveId===moveId)
  const payload: CostDraft = expense
    ? {
        ...x,
        inventoryIntent: risk || repeat ? x.inventoryIntent ?? 'pending' : undefined,
        payment: x.payment ?? 'later',
        currency: c,
        evidence: x.reference.trim() ? (x.evidence === 'declared' ? 'declared' : 'internal') : 'generated',
      }
    : x
  const result = inputCost(data, o, payload, today())
  const preview =
    typeof result === 'string' && expense
      ? inputCost(
          data,
          o,
          { ...payload, payment: 'later', due: x.date, paidAmount: undefined, paidOn: undefined, method: undefined },
          today(),
        )
      : result
  const existing = bill ? bills.find((a) => a.id === x.accountId) : undefined
  const total = typeof preview !== 'string' ? BigInt(preview.amountMinor) : null
  const open = existing
    ? accountOutstandingMinor(existing)
    : typeof result === 'string' || total === null
      ? null
      : total - paymentMinor(result)
  const paid = total === null || open === null ? null : total - open
  const money = (n: bigint | null) => (n === null ? '—' : formatMinorCurrency(n, existing?.currency ?? c))
  const confirm = () =>
    bill
      ? t('Vincular despesa existente', 'Link existing expense')
      : mode === 'partial'
        ? t('Confirmar despesa parcial', 'Confirm partial expense')
        : mode === 'paid'
          ? t('Confirmar despesa paga', 'Confirm paid expense')
          : total === 0n
            ? t('Confirmar custo zero', 'Confirm zero cost')
            : t('Salvar despesa a pagar', 'Save payable expense')
  if (linkStock)
    return (
      <Modal
        open
        size="form"
        title={t('Vincular consumo existente', 'Link existing stock issue')}
        onClose={close}
      >
        <div className="space-y-4 text-sm">
          <p>
            {t(
              'Apenas registra o vínculo no histórico. O custo já está na ordem. Nenhuma nova despesa, conta ou baixa de estoque será criada.',
              'Only the reference is saved in history. The cost is already on this order. No new expense, payable or stock issue will be created.',
            )}
          </p>
          <p className="text-muted">
            {t(
              'Se houver um rascunho, ele será arquivado. Dados de despesa ainda não salvos não serão lançados.',
              'An existing draft will be archived. Unsaved expense details will not be posted.',
            )}
          </p>
          {choices.length ? (
            <Field label={t('Consumo confirmado', 'Posted stock issue')}>
              <select
                className={inputCls}
                name="stockReference"
                value={moveId}
                onChange={(e) => chooseMove(e.target.value)}
              >
                <option value="">{t('Escolha a saída', 'Choose an issue')}</option>
                {choices.map((v) => (
                  <option
                    key={v.source.moveId}
                    value={v.source.moveId}
                    disabled={o.costing?.audit.some((h) => h.consumption?.moveId === v.source.moveId)}
                  >
                    {v.name} · {formatMinorCurrency(v.amount, o.currency)} · {v.source.moveId}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <p role="status">
              {t(
                'Sem saída confirmada nesta ordem. Volte e mantenha o rascunho até a baixa.',
                'No posted issue for this order. Go back and keep a draft until stock is issued.',
              )}
            </p>
          )}
          {selected && (
            <p className="break-all text-xs text-muted">
              {[
                selected.source.saleId,
                selected.source.serviceCostId,
                selected.source.eventId,
                selected.source.journalId,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="subtle" onClick={() => setLinkStock(false)}>
              {t('Voltar', 'Back')}
            </Button>
            <Button
              disabled={!selected || loading || sending}
              onClick={uiAction(async () => {
                send(true)
                try {
                  if (await submit({ kind: 'referenceStock', id: x.id, moveId, estimateId: x.estimateId }))
                    close()
                } finally {
                  send(false)
                }
              })}
            >
              {t('Vincular sem lançar despesa', 'Link without posting expense')}
            </Button>
          </div>
        </div>
      </Modal>
    )
  return (
    <Modal
      open
      size="form"
      title={x.actual ? t('Custo realizado', 'Actual cost') : t('Custo estimado', 'Estimated cost')}
      subtitle={o.customerName + ' · OS-' + o.id.slice(-8) + ' · ' + o.currency}
      onClose={close}
    >
      <form
        className="space-y-4"
        onSubmit={uiAction(async (ev) => {
          ev.preventDefault()
          if (typeof result === 'string') {
            invalid(result)
            return
          }
          if (sending || loading) return
          const confirm =
            financial && (ev.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'confirm'
          if (confirm && (repeat || payload.inventoryIntent === 'pending')) {
            invalid('origin')
            return
          }
          if (
            confirm &&
            expense &&
            x.category === 'fee' &&
            result.amountMinor !== '0' &&
            !documentedFee(x.serviceFee, result.reference, x.directTax)
          ) {
            invalid('classification')
            return
          }
          send(true)
          try {
            if (await submit({ kind: 'save', draft: payload, confirm })) close()
          } finally {
            send(false)
          }
        })}
      >
        {plan && progress && (
          <section data-testid="estimate-context" className="rounded-xl border border-line bg-fill/5 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>
                {t('Estimativa aprovada', 'Approved estimate')} · {plan.description}
              </strong>
              <span className="num font-semibold">{formatMinorCurrency(BigInt(plan.amountMinor), plan.currency)}</span>
            </div>
            <p className="mt-1 break-words text-xs text-muted">
              {sourceName(plan.source)} · {plan.quantity} {plan.source === 'labor' ? 'min' : ''} × {plan.unit}{' '}
              {plan.currency}
              {plan.source === 'labor' && t('/hora', '/hour')} · {plan.reference || plan.id}
            </p>
            <p className="mt-1 text-xs font-medium">
              {t('Quantidade prevista restante', 'Remaining planned quantity')} · {quantityLabel(progress.left)}
              {plan.source === 'labor' && ' min'}
            </p>
            {wholeAllocation(plan.source, x.source) && (
              <p role="status" className="mt-1 text-xs text-warn">
                {t(
                  'Esta origem será vinculada a todo o saldo de quantidade da estimativa.',
                  'This source will cover the entire remaining planned quantity.',
                )}
              </p>
            )}
          </section>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Origem', 'Source')}>
            <select
              name="costSource"
              className={inputCls}
              value={x.source}
              onChange={(e) => {
                const source = e.target.value as Source
                remember(undefined)
                patch({
                  inventoryIntent: undefined,
                  serviceFee: source === 'expense' ? plan?.serviceFee : undefined,
                  directTax: undefined,
                  currency: undefined,
                  payment: undefined,
                  paidOn: undefined,
                  method: undefined,
                  paidAmount: undefined,
                  files: undefined,
                  evidence: undefined,
                  source,
                  category:
                    source === 'labor'
                      ? 'labor'
                      : source === 'stock'
                        ? plan?.category === 'material'
                          ? 'material'
                          : 'part'
                        : plan && plan.category !== 'labor'
                          ? plan.category
                          : 'other',
                  quantity:
                    plan && progress && !wholeAllocation(plan.source, source)
                      ? quantityLabel(progress.left)
                      : source === 'labor'
                        ? '60'
                        : '1',
                  unit: plan && plan.source === source ? plan.unit : '',
                  productId: source === 'stock' ? plan?.productId : undefined,
                  employeeId:
                    source === 'labor' ? (plan?.employeeId ?? staff.find((e) => e.id === o.employeeId)?.id) : undefined,
                  inboundId: source === 'stock' ? plan?.inboundId : undefined,
                  supplierId: source === 'expense' ? plan?.supplierId : undefined,
                  accountId: undefined,
                  description: plan ? x.description : '',
                  reference: plan ? initial.reference : '',
                  due: today(),
                })
              }}
            >
              {(['expense', 'stock', 'labor', 'bill'] as const)
                .filter((k) => k !== 'bill' || x.actual)
                .map((k) => (
                  <option value={k} key={k}>
                    {sourceName(k)}
                  </option>
                ))}
            </select>
          </Field>
          {(o.items.filter(i=>i.serviceId).length>1||x.jobServiceId)&&<Field label={t('Aplicar custo a','Apply cost to')}>
            <select className={inputCls} name="jobService" value={x.jobServiceId??''} onChange={e=>patch({jobServiceId:e.target.value||undefined})}>
              <option value="">{t('Toda a ordem','Whole order')}</option>
              {o.items.filter(i=>i.serviceId).map(i=><option key={i.serviceId} value={i.serviceId}>{i.name}</option>)}
            </select>
          </Field>}
          <Field label={t('Categoria', 'Category')}>
            <select
              name="costCategory"
              className={inputCls}
              value={x.category}
              onChange={(e) =>
                patch({
                  inventoryIntent: undefined,
                  category: e.target.value as Category,
                  serviceFee: undefined,
                  directTax: undefined,
                })
              }
            >
              {categories
                .filter((c) => (labor ? c === 'labor' : stock ? c === 'part' || c === 'material' : c !== 'labor'))
                .map((c) => (
                  <option key={c} value={c}>
                    {categoryName(c)}
                  </option>
                ))}
            </select>
          </Field>
          {x.actual && (
            <div className="sm:col-span-2 text-xs leading-relaxed text-muted">
              {stock
                ? t(
                    'Material da empresa. A baixa usa a avaliação do estoque sem criar nova conta a pagar.',
                    'Company material. Issuing stock uses inventory valuation without creating a payable.',
                  )
                : bill
                  ? t(
                      'Vincule uma obrigação elegível sem repetir a despesa.',
                      'Allocate an eligible obligation without posting the expense again.',
                    )
                  : expense
                    ? t(
                        'Nova despesa externa. Para um custo já registrado, vincule a origem existente.',
                        'New external cost. For a cost already recorded, link the existing source.',
                      )
                    : t(
                        'Alocação interna de horas sem novo salário a pagar.',
                        'Internal time allocation without a new salary obligation.',
                      )}
            </div>
          )}
          {(risk || repeat) && (
            <section
              className="sm:col-span-2 space-y-2 rounded-xl border border-line p-3 text-sm"
              data-testid="cost-risk"
            >
              <p>
                {repeat
                  ? t(
                      'Esta referência já identifica uma operação. Vincule a origem ou confira o documento da nova despesa.',
                      'This reference already identifies a transaction. Link its source or check the new expense document.',
                    )
                  : t(
                      'A ordem já inclui material de estoque. Esta despesa é adicional ou corresponde ao mesmo material?',
                      'This order includes stock materials. Is this an additional expense or the same material?',
                    )}
              </p>
              <Field label={t('Relação com o estoque', 'Relationship to inventory')}>
                <select
                  className={inputCls}
                  name="inventoryIntent"
                  value={x.inventoryIntent ?? 'pending'}
                  onChange={(ev) => {
                    const choice = ev.target.value
                    if (choice === 'stock') {
                      setLinkStock(true)
                      chooseMove('')
                      return
                    }
                    if (choice === 'bill') {
                      terms('existing')
                      return
                    }
                    patch({ inventoryIntent: choice === 'external' ? 'external' : 'pending' })
                  }}
                >
                  <option value="pending">
                    {t('Manter rascunho para conferir', 'Keep draft for review')}
                  </option>
                  <option value="external">
                    {t('Despesa externa adicional', 'Additional external expense')}
                  </option>
                  <option value="stock">
                    {t('Vincular consumo existente', 'Link existing stock issue')}
                  </option>
                  <option value="bill">
                    {t('Vincular conta a pagar existente', 'Link existing payable')}
                  </option>
                </select>
              </Field>
            </section>
          )}
          {x.category === 'fee' && x.source === 'expense' && (
            <FeeFields value={x} change={patch} actual={x.actual} />
          )}
          {financial && (
            <>
              <Field label={t('Situação do pagamento', 'Payment status')}>
                <select name="paymentStatus" value={mode} className={inputCls} onChange={(e) => terms(e.target.value)}>
                  <option value="later">{t('A pagar', 'Pay later')}</option>
                  <option value="paid">{t('Já pago', 'Already paid')}</option>
                  <option value="partial">{t('Parcialmente pago', 'Partially paid')}</option>
                  <option value="existing">{t('Já registrado', 'Already registered')}</option>
                </select>
              </Field>
              {expense && (
                <Field label={t('Moeda da despesa', 'Expense currency')}>
                  <select
                    name="expenseCurrency"
                    className={inputCls}
                    value={c}
                    onChange={(e) =>
                      patch({
                        currency: e.target.value as CostDraft['currency'],
                        ...(plan ? { unit: '', paidAmount: undefined } : {}),
                      })
                    }
                  >
                    {SUPPORTED_CURRENCIES.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          )}
          {stock && (
            <>
              <Field label={t('Produto de uso interno', 'Internal material')} required>
                <select
                  name="costProduct"
                  required
                  value={x.productId ?? ''}
                  className={inputCls}
                  onChange={(e) => {
                    const p = items.find((i) => i.id === e.target.value)
                    patch({ productId: p?.id, description: p?.name ?? '', inboundId: undefined })
                  }}
                >
                  <option value="">{t('Escolha o produto', 'Select product')}</option>
                  {items.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.stock} {p.unit}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Origem na compra', 'Source purchase')}>
                <select
                  name="inbound"
                  className={inputCls}
                  value={x.inboundId ?? ''}
                  onChange={(e) => patch({ inboundId: e.target.value || undefined })}
                >
                  <option value="">{t('Estoque geral', 'General stock')}</option>
                  {inbound.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.purchaseId} · {m.receiptId ?? fmtDate(m.date)} · {m.qty} {product?.unit}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {labor && (
            <div className="sm:col-span-2">
              <Field label={t('Funcionário', 'Employee')} required>
                <select
                  name="costEmployee"
                  required
                  className={inputCls}
                  value={x.employeeId ?? ''}
                  onChange={(e) => patch({ employeeId: e.target.value })}
                >
                  <option value="">{t('Escolha o funcionário', 'Select employee')}</option>
                  {staff.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {bill && (
            <div className="sm:col-span-2">
              <Field label={t('Despesa já contabilizada', 'Expense already posted')} required>
                <select
                  name="costBill"
                  required
                  className={inputCls}
                  value={x.accountId ?? ''}
                  onChange={(e) => {
                    const a = bills.find((b) => b.id === e.target.value)
                    patch({
                      accountId: a?.id,
                      description: a?.description ?? '',
                      reference: a?.documentNumber || a?.id || '',
                    })
                  }}
                >
                  <option value="">
                    {bills.length
                      ? t('Escolha a despesa', 'Select expense')
                      : t('Sem despesa disponível', 'No eligible expense')}
                  </option>
                  {bills.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.description} · {a.contactName} ·{' '}
                      {a.currency && fromNumber(a.amount, a.currency) !== null
                        ? formatMinorCurrency(fromNumber(a.amount, a.currency)!, a.currency)
                        : formatCurrency(a.amount, a.currency ?? o.currency)}{' '}
                      · {a.currency} · {a.documentNumber || a.id}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          <div className="sm:col-span-2">
            <Field label={t('Descrição do custo', 'Cost description')} required>
              <input
                className={inputCls}
                name="costDescription"
                value={x.description}
                required
                maxLength={300}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </Field>
          </div>
          {!bill && (
            <>
              <Field label={labor ? t('Tempo em minutos', 'Time in minutes') : t('Quantidade', 'Quantity')} required>
                <input
                  className={inputCls}
                  inputMode={labor ? 'numeric' : 'decimal'}
                  name="costQuantity"
                  value={x.quantity}
                  required
                  onChange={(e) => patch({ quantity: e.target.value })}
                />
              </Field>
              <Field
                label={
                  (labor
                    ? t('Custo interno por hora', 'Internal hourly cost')
                    : stock
                      ? t('Custo médio', 'Average cost')
                      : t('Custo unitário', 'Unit cost')) +
                  ' · ' +
                  c
                }
                required={!stock}
              >
                <input
                  className={inputCls}
                  name="costUnit"
                  inputMode="decimal"
                  readOnly={stock}
                  required={!stock}
                  value={stock ? String(product?.cost ?? '—') : x.unit}
                  onChange={(e) => patch({ unit: e.target.value })}
                />
              </Field>
              <Field
                label={x.actual ? t('Data do custo', 'Cost date') : t('Data da estimativa', 'Estimate date')}
                required
              >
                <DateField value={x.date} min={o.date} max={today()} onChange={(date) => patch({ date })} />
              </Field>
              <Field
                label={t('Documento ou referência', 'Document or reference')}
                hint={
                  expense && !x.reference.trim()
                    ? t(
                        'Opcional. Referência interna gerada ao salvar.',
                        'Optional. An internal reference is generated on save.',
                      )
                    : x.actual && !expense
                      ? t(
                          'Identifique a linha do comprovante antes de confirmar.',
                          'Identify the document line before confirming.',
                        )
                      : undefined
                }
              >
                <input
                  className={inputCls}
                  name="costReference"
                  placeholder={
                    expense && x.serviceFee === 'network'
                      ? '0x…'
                      : expense && x.serviceFee === 'tax'
                        ? t('Documento', 'Document')
                        : expense
                          ? t('Automática se em branco', 'Auto if left blank')
                          : undefined
                  }
                  maxLength={160}
                  value={x.reference}
                  onChange={(e) => patch({ reference: e.target.value })}
                />
              </Field>
              {x.source === 'expense' && (
                <>
                  <Field label={t('Fornecedor', 'Supplier')}>
                    <select
                      value={x.supplierId ?? ''}
                      name="costSupplier"
                      className={inputCls}
                      onChange={(e) => patch({ supplierId: e.target.value || undefined })}
                    >
                      <option value="">{t('Sem vínculo', 'Unlinked')}</option>
                      {data.contacts
                        .filter((c) => c.environment === o.environment && c.kind === 'supplier')
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {expense && x.reference.trim() && (
                    <Field label={t('Tipo de referência', 'Reference type')}>
                      <select
                        className={inputCls}
                        name="evidence"
                        value={x.evidence === 'declared' ? 'declared' : 'internal'}
                        onChange={(e) => patch({ evidence: e.target.value as CostDraft['evidence'] })}
                      >
                        <option value="internal">{t('Controle interno', 'Merchant reference')}</option>
                        <option value="declared">{t('Comprovante informado', 'Declared receipt')}</option>
                      </select>
                    </Field>
                  )}
                  {expense && mode !== 'paid' && total !== 0n && (
                    <Field label={t('Vencimento', 'Due date')}>
                      <DateField min={x.date} value={x.due ?? ''} onChange={(due) => patch({ due })} />
                    </Field>
                  )}
                </>
              )}
            </>
          )}
        </div>
        {expense && (
          <>
            {mode !== 'later' && (
              <fieldset className="grid min-w-0 gap-3 rounded-xl border border-line p-3 sm:grid-cols-2">
                <legend className="px-1 text-sm font-semibold">
                  {t('Baixa administrativa', 'Administrative payment')}
                </legend>
                {mode === 'partial' && (
                  <Field label={t('Valor já pago', 'Amount already paid') + ' · ' + c} required>
                    <input
                      className={inputCls}
                      inputMode="decimal"
                      name="paidAmount"
                      required
                      value={x.paidAmount ?? ''}
                      onChange={(e) => patch({ paidAmount: e.target.value })}
                    />
                  </Field>
                )}
                <Field label={t('Data do pagamento', 'Payment date')} required>
                  <DateField
                    value={x.paidOn ?? ''}
                    min={x.date}
                    max={today()}
                    onChange={(paidOn) => patch({ paidOn })}
                  />
                </Field>
                <PaymentMethod method={x.method} change={(method) => patch({ method })} />
              </fieldset>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer text-sky">
                {t('Anexar comprovante', 'Attach receipt')} · {x.files?.length ?? 0}
              </summary>
              <WorkFiles files={x.files ?? []} change={(files) => patch({ files })} loading={loadingFiles} />
            </details>
          </>
        )}
        <div className="rounded-xl bg-fill/5 p-3 text-sm" aria-live="polite">
          <div className="flex flex-wrap justify-between gap-2 font-semibold">
            <span>{t('Custo total', 'Total cost')}</span>
            <span className="num">{money(total)}</span>
          </div>
          {financial && (
            <>
              <div className="mt-2 grid grid-cols-2 gap-2 border-t border-line pt-2">
                <div>
                  {t('Pago', 'Paid')}
                  <strong className="num block text-ink">{money(paid)}</strong>
                </div>
                <div className="text-right">
                  {t('Saldo a pagar', 'Balance due')}
                  <strong className="num block text-ink">{money(open)}</strong>
                </div>
              </div>
              {(existing?.currency ?? c) !== o.currency && (
                <p className="mt-2 text-sm text-warn">
                  {t(
                    'Moeda diferente da OS. Sem conversão, os totais ficam separados e a margem consolidada fica indisponível.',
                    'Order currency differs. Without conversion, totals stay separate and consolidated margin is unavailable.',
                  )}
                </p>
              )}
            </>
          )}
          <p className="mt-2 text-xs text-muted">
            {!x.actual ? (
              t(
                'A aprovação da ordem preserva a previsão, sem movimentação financeira ou de estoque.',
                'Approval freezes the estimate without changing money or stock.',
              )
            ) : labor ? (
              t(
                'Apropriação interna. A folha e o caixa permanecem inalterados.',
                'Internal allocation only. Payroll and cash stay unchanged.',
              )
            ) : stock ? (
              t(
                'A confirmação consome material ao custo médio. Não inclua o mesmo item na venda.',
                'Confirmation uses stock at average cost. Keep this item out of the sale.',
              )
            ) : bill ? (
              t(
                'Atribui a despesa inteira uma vez e acompanha as baixas da conta original.',
                'Allocates the entire expense once and follows settlements of the original bill.',
              )
            ) : (
              <>
                {mode === 'later'
                  ? t('Sem saída de caixa.', 'No cash outflow.')
                  : t(
                      'Registro administrativo. Não transfere dinheiro nem comprova pagamento externo.',
                      'Administrative record only. No funds move or external payment is verified.',
                    )}
                {!x.reference.trim() && (
                  <span className="mt-1 block break-all">
                    {t('Controle interno', 'Internal reference')} · {internalReference(x.id)}
                  </span>
                )}
              </>
            )}
          </p>
        </div>
        {bad && (
          <p role="alert" className="text-sm text-bad">
            {issue(bad)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="submit"
            value="draft"
            variant={financial ? 'subtle' : 'primary'}
            disabled={loading || sending}
            className={financial ? 'grow' : 'w-full'}
          >
            {x.actual ? t('Salvar rascunho de custo', 'Save cost draft') : t('Salvar estimativa', 'Save estimate')}
          </Button>
          {financial && (
            <Button type="submit" className="grow" value="confirm" disabled={loading || sending}>
              {confirm()}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
