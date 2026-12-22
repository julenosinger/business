import { useState } from 'react'
import { useCommittedStore } from '@/lib/committed-store'
import { fmtDate, formatMinorCurrency, formatCurrency, today } from '@/lib/format'
import { t } from '@/lib/i18n'
import {
  categories,
  eligibleBill,
  inputCost,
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
    bill: t(
      'Escolha uma despesa lançada, na moeda da ordem e ainda sem vínculo.',
      'Choose an unallocated posted expense in this currency.',
    ),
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
  const [x, set] = useState(initial)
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
  const result = inputCost(data, o, x, today())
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
          if (await submit({ kind: 'save', draft: x })) close()
        })}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Origem', 'Source')}>
            <select
              name="costSource"
              className={inputCls}
              value={x.source}
              onChange={(e) => {
                const source = e.target.value as Source
                patch({
                  source,
                  category: source === 'labor' ? 'labor' : source === 'stock' ? 'part' : 'other',
                  quantity: source === 'labor' ? '60' : '1',
                  unit: '',
                  productId: undefined,
                  employeeId: source === 'labor' ? staff.find((e) => e.id === o.employeeId)?.id : undefined,
                  inboundId: undefined,
                  supplierId: undefined,
                  accountId: undefined,
                  description: '',
                  reference: '',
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
          <Field label={t('Categoria', 'Category')}>
            <select
              name="costCategory"
              className={inputCls}
              value={x.category}
              onChange={(e) => patch({ category: e.target.value as Category })}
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
                      {a.description} · {a.contactName} · {formatCurrency(a.amount, o.currency)}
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
                  o.currency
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
                  x.actual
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
                  {x.actual && (
                    <Field label={t('Vencimento', 'Due date')}>
                      <DateField min={x.date} value={x.due ?? ''} onChange={(due) => patch({ due })} />
                    </Field>
                  )}
                </>
              )}
            </>
          )}
        </div>
        <div className="rounded-xl bg-fill/5 p-3 text-sm">
          <div className="flex flex-wrap justify-between gap-2 font-semibold">
            <span>{t('Custo total', 'Total cost')}</span>
            <span className="num">
              {typeof result === 'string' ? '—' : formatMinorCurrency(BigInt(result.amountMinor), o.currency)}
            </span>
          </div>
          <p className="mt-2 text-xs text-muted">
            {!x.actual
              ? t(
                  'A aprovação da ordem preserva a previsão, sem movimentação financeira ou de estoque.',
                  'Approval freezes the estimate without changing money or stock.',
                )
              : labor
                ? t(
                    'Apropriação interna. A folha e o caixa permanecem inalterados.',
                    'Internal allocation only. Payroll and cash stay unchanged.',
                  )
                : stock
                  ? t(
                      'A confirmação consome material ao custo médio. Não inclua o mesmo item na venda.',
                      'Confirmation uses stock at average cost. Keep this item out of the sale.',
                    )
                  : bill
                    ? t(
                        'Atribui a despesa inteira uma vez e acompanha as baixas da conta original.',
                        'Allocates the entire expense once and follows settlements of the original bill.',
                      )
                    : t(
                        'Ao confirmar um valor positivo, será criada uma conta a pagar em aberto. Para despesas já lançadas, escolha Conta a pagar existente.',
                        'Confirming a positive amount creates an unpaid bill. For posted expenses choose Existing bill.',
                      )}
          </p>
        </div>
        {bad && (
          <p role="alert" className="text-sm text-bad">
            {issue(bad)}
          </p>
        )}
        <Button type="submit" className="w-full">
          {x.actual ? t('Salvar rascunho de custo', 'Save cost draft') : t('Salvar estimativa', 'Save estimate')}
        </Button>
      </form>
    </Modal>
  )
}
