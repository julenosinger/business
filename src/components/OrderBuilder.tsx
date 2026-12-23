import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { today, formatCurrency, formatMinorCurrency } from '@/lib/format'
import { exactAmount, saleBreakdown } from '@/lib/sale-pricing'
import { inputCost, type CostDraft, type Category } from '@/lib/service-costs'
import { quotation } from '@/lib/quotation'
import { draftStock } from '@/lib/service-stock'
import { costCurrency } from '@/lib/inventory-currency'
import { catalogPrice } from '@/lib/service-pricing'
import { marginBps } from '@/lib/service-profit'
import { validPurposes, roleUnits, commercialTotals, allocationCosts } from '@/lib/order-builder'
import { productsForEnvironment } from '@/lib/selectors'
import type {
  AppData,
  CatalogService,
  CurrencyCode,
  MaterialRole,
  PartUse,
  ServiceTask,
  WorkOrder,
  WorkOrderLine,
} from '@/lib/types'
import type { NetworkId } from '@/lib/network'
import { CommercialLines, modeHint } from './CommercialReview'
import { modeText } from './MaterialRoles'
import { Button, Field, inputCls, textareaCls } from './ui'
import { StockPreview } from './StockCost'

type Mode = PartUse['mode'] | 'legacy' | 'service' | 'customer'
interface Row {
  id: string
  mode: Mode
  item: string
  qty: string
  price: string
  discount: string
  parent?: string
  roleId?: string
  task?: ServiceTask
  supplied?: string
  gift?: true
}
const empty = (mode: Mode): Row => ({ id: crypto.randomUUID(), mode, item: '', qty: '1', price: '', discount: '' })
function serviceRow(s: CatalogService): Row {
  return {
    ...empty('service'),
    item: s.id,
    price: s.price?.toString() ?? '',
    task: { roles: s.materials ?? [], provided: [], minutes: s.durationMinutes, work: s.description },
  }
}
function existing(order: WorkOrder): Row[] {
  return order.items.flatMap((i): Row[] => {
    const r = {
      ...empty(i.serviceId ? 'service' : (i.use?.mode ?? 'legacy')),
      item: i.serviceId ?? i.productId ?? '',
      qty: String(i.qty),
      price: String(i.price),
      discount: i.discount?.toString() ?? '',
    }
    if (i.serviceId)
      return [
        { ...r, task: i.task ? { ...i.task, provided: [] } : undefined },
        ...(i.task?.provided ?? []).map((p) => ({
          ...empty('customer'),
          parent: i.serviceId,
          qty: String(p.qty),
          id: p.id,
          roleId: p.roleId,
          supplied: p.name,
        })),
      ]
    return [
      {
        ...r,
        id: i.use?.id ?? r.id,
        ...(i.use?.mode === 'extra' && i.use.gift ? { gift: true as const } : {}),
        ...(i.use && i.use.mode !== 'extra' ? { parent: i.use.forService, roleId: i.use.roleId } : {}),
      },
    ]
  })
}
const part = (r: Row) => !!['included', 'billed', 'free', 'customer'].includes(r.mode)
const charged = (r: Row) => !['included', 'free', 'customer'].includes(r.mode)
const n = (s: string) => (/^\d+$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : 0)
const costLabels = () => ({
  labor: t('Mão de obra', 'Labor'),
  contractor: t('Terceirização', 'Subcontracting'),
  transport: t('Transporte', 'Transportation'),
  travel: t('Viagem', 'Travel'),
  rental: t('Locação', 'Rental'),
  fee: t('Taxas', 'Fees'),
  other: t('Outra despesa', 'Other expense'),
})
const isLabor = (d: CostDraft) => d.source === 'labor'

export function useBuilder(
  data: AppData,
  environment: NetworkId,
  currency: CurrencyCode,
  order?: WorkOrder,
  seed?: CatalogService,
) {
  const services = data.services.filter(
    (s) =>
      s.environment === environment &&
      (s.active || order?.items.some((i) => i.serviceId === s.id)) &&
      (!s.currency || s.currency === currency),
  )
  const products = productsForEnvironment(data, environment)
  const staff = data.employees.filter((e) => e.environment === environment && e.active)
  const [rows, set] = useState<Row[]>(() =>
    order
      ? existing(order)
      : [seed ? serviceRow(seed) : empty(!services.length && products.length ? 'extra' : 'service')],
  )
  const [estimates, costs] = useState<CostDraft[]>([])
  const [reason, authorize] = useState(order?.noCharge ?? '')
  const [amendment, justify] = useState('')
  const amend = !!order && order.status !== 'draft'
  const selected = rows.filter((l) => l.mode === 'service' && l.item)
  const service = (key?: string) => services.find((s) => s.id === key)
  const product = (key: string) => products.find((p) => p.id === key)
  const update = (r: Row, p: Partial<Row>) =>
    set((all) =>
      all.map((l) =>
        l.id === r.id
          ? {
              ...l,
              ...('item' in p || 'price' in p || 'discount' in p || 'qty' in p ? { gift: undefined } : {}),
              ...p,
            }
          : l,
      ),
    )
  const add = (r: Row) => set((all) => [...all.filter((x) => x.item || x.mode === 'customer' || part(x)), r])
  const remove = (r: Row) => set((all) => all.filter((l) => l.id !== r.id))
  const money = (v: bigint | null) => (v === null ? '—' : formatMinorCurrency(v, currency))
  const owned = rows.filter((l) => l.mode !== 'customer')
  const issues = new Map<string, string>()
  const items: WorkOrderLine[] = []
  let minutes = 0
  for (const r of rows) {
    const qty = n(r.qty)
    const price = charged(r) ? exactAmount(r.price, currency) : 0
    const discount = charged(r) && r.discount.trim() ? exactAmount(r.discount, currency) : 0
    const s = service(r.item),
      p = product(r.item)
    const line = { price, qty, discount }
    const parent = selected.find((l) => l.item === r.parent)
    let issue = ''
    if (!qty) issue = t('Informe uma quantidade inteira positiva.', 'Enter a positive whole quantity.')
    else if (part(r) && !parent) issue = t('Vincule o material a um serviço.', 'Select the related service.')
    else if (r.mode === 'customer') {
      if (!r.supplied?.trim()) issue = t('Identifique a peça do cliente.', 'Describe the customer’s part.')
    } else if (!(r.mode === 'service' ? s : p))
      issue = t('Escolha um item disponível.', 'Select an available item.')
    else if (!Number.isFinite(price) || ((r.mode === 'billed' || s?.pricing === 'quote') && price <= 0))
      issue = t(
        'Confira o preço, a negociação e as casas decimais.',
        'Check price, negotiated value and decimal places.',
      )
    else if (s?.pricing === 'starting' && price < (s.price ?? 0))
      issue = t(
        'Use o preço inicial e registre reduções em Desconto.',
        'Use the starting price and record any discount separately.',
      )
    else if (!saleBreakdown([line], currency))
      issue = t('Confira o desconto e o total desta linha.', 'Check the discount and line total.')
    else if (r.mode === 'service' && s) {
      const provided = rows
        .filter((a) => a.mode === 'customer' && a.parent === r.item)
        .map((a) => ({ id: a.id, name: a.supplied?.trim() ?? '', qty: n(a.qty), roleId: a.roleId }))
      items.push({
        ...line,
        serviceId: s.id,
        name: s.name,
        ...(r.task || provided.length ? { task: { roles: [], ...r.task, provided } } : {}),
      })
      minutes += (r.task?.minutes ?? s.durationMinutes ?? 0) * qty
    } else if (p) {
      const use: PartUse | undefined =
        r.mode === 'legacy'
          ? undefined
          : r.mode === 'extra'
            ? { id: r.id, mode: r.mode, unit: p.unit, ...(r.gift ? {gift: r.gift} : {}) }
            : r.mode !== 'service'
              ? { id: r.id, mode: r.mode, unit: p.unit, forService: r.parent ?? '', roleId: r.roleId }
              : undefined
      if (
        items.some(
          (i) =>
            i.productId === p.id &&
            (!i.use ||
              !use ||
              (i.use.mode === 'extra' || use.mode === 'extra'
                ? i.use.mode === use.mode
                : i.use.forService === use.forService && i.use.roleId === use.roleId)),
        )
      )
        issue = t(
          'Mesma peça e finalidade. Ajuste a quantidade da linha existente.',
          'Same product and purpose. Adjust the existing quantity.',
        )
      if (!issue && r.mode === 'extra' && saleBreakdown([line], currency)?.total === 0 && !r.gift)
        issue = t(
          'Confirme a cortesia ou ajuste o preço do adicional.',
          'Confirm the gift or adjust the add-on price.',
        )
      items.push({ ...line, productId: p.id, name: p.name, use })
    }
    if (issue) issues.set(r.id, issue)
  }
  const complete = !!items.length && items.length === owned.length && !issues.size && validPurposes(items, false, currency)
  const amounts = complete ? saleBreakdown(items, currency) : null
  const missing = items.flatMap(
    (i) =>
      i.task?.roles.filter((role) => role.required && roleUnits(items, i, role) < role.qty).map((r) => r.label) ??
      [],
  )
  const job = order ?? ({ id: 'estimate', date: today(), currency, environment, items } as WorkOrder)
  const checks = estimates.map((x) => inputCost(data, job, x, today()))
  const existingCosts =
    order?.costing?.rows.filter((v) => !v.actual && ['draft', 'approved'].includes(v.state)) ?? []
  const validCosts = checks.every((v) => typeof v !== 'string')
  const planned = [...existingCosts, ...checks.filter((v) => typeof v !== 'string')]
  const valid =
    !!amounts &&
    validCosts &&
    (amounts.total > 0 ||
      !items.some((i) => i.productId && (!i.use || i.use.mode === 'extra' || i.use.mode === 'billed'))) &&
    (!amend || (!!amendment.trim() && !missing.length)) &&
    (amounts.total > 0 || (!!reason.trim() && selected.length > 0 && !amend))
  return {
    data,
    environment,
    currency,
    order,
    amend,
    amendment,
    justify,
    reason,
    authorize,
    rows,
    services,
    products,
    staff,
    selected,
    service,
    product,
    items,
    amounts,
    complete,
    minutes,
    issues,
    update,
    add,
    remove,
    estimates,
    costs,
    checks,
    planned,
    validCosts,
    valid,
    missing,
    money,
  }
}
type Model = ReturnType<typeof useBuilder>
export function Step({ index, label }: { index: number; label: string }) {
  return (
    <h3 className="flex min-w-0 items-center gap-2 font-semibold">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-xs text-sky"
      >
        {index}
      </span>
      {label}
    </h3>
  )
}
const panel = 'space-y-3 border-t border-line pt-4'
const grid = 'grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2'
function Amounts({ b, r }: { b: Model; r: Row }) {
  const sub = saleBreakdown(
    [
      {
        qty: n(r.qty),
        price: exactAmount(r.price, b.currency),
        discount: r.discount ? exactAmount(r.discount, b.currency) : 0,
      },
    ],
    b.currency,
  )
  return (
    <div className="grid grid-cols-[minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2">
      <Field label={t('Qtd.', 'Qty')}>
        <input
          name="qty"
          type="number"
          required
          min={1}
          step={1}
          className={inputCls}
          value={r.qty}
          onChange={(e) => b.update(r, { qty: e.target.value })}
        />
      </Field>
      {charged(r) ? (
        <>
          <Field label={t('Unitário', 'Unit price')}>
            <input
              name="price"
              required
              inputMode="decimal"
              className={inputCls}
              value={r.price}
              placeholder={b.currency}
              onChange={(e) => b.update(r, { price: e.target.value })}
            />
          </Field>
          <Field label={t('Desconto', 'Discount')}>
            <input
              name="discount"
              inputMode="decimal"
              className={inputCls}
              value={r.discount}
              placeholder="0"
              onChange={(e) => b.update(r, { discount: e.target.value })}
            />
          </Field>
          {r.mode === 'extra' && sub?.total === 0 && (
            <label className="col-span-3 flex items-start gap-2 rounded-xl border border-line p-3 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={!!r.gift}
                onChange={(e) => b.update(r, { gift: e.target.checked ? true : undefined })}
              />
              {t(
                'Confirmo a cortesia. O produto sairá do estoque sem cobrança.',
                'Confirm gift. Stock will be issued without a charge.',
              )}
            </label>
          )}
          <p className="col-span-3 text-right text-xs text-muted">
            {t('Total do item', 'Line total')} ·{' '}
            <strong className="num text-ink">{sub && n(r.qty) ? b.money(sub.subtotals[0]) : '—'}</strong>
          </p>
        </>
      ) : (
        <p className="col-span-2 self-end pb-2 text-sm text-muted">
          {r.mode === 'customer'
            ? t('Sem saída de estoque', 'No stock issue')
            : t('Sem acréscimo ao total', 'No additional charge')}
        </p>
      )}
    </div>
  )
}
function ServiceDetails({ b, r }: { b: Model; r: Row }) {
  const s = b.service(r.item)
  if (!s) return null
  const x = r.task
  const change = (patch: Partial<ServiceTask>) => b.update(r, { task: { provided: [], roles: [], ...x, ...patch } })
  return (
    <>
      <p className="text-xs text-muted">
        {s.pricing === 'fixed' || !s.pricing ? t('Preço fixo', 'Fixed price') + ' · ' : ''}
        {catalogPrice(s, b.currency)}
        {s.pricing === 'quote' && t(' · Informe o preço combinado.', ' · Enter the negotiated price.')}
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-sky">
          {t('Detalhes do serviço', 'Service details')}
          {x?.minutes ? ' · ' + x.minutes + ' min' : ''}
        </summary>
        <div className={grid + ' mt-2'}>
          <Field label={t('Descrição do serviço', 'Service description')}>
            <textarea
              className={textareaCls}
              rows={2}
              maxLength={1000}
              value={x?.work ?? s.description ?? ''}
              onChange={(e) => change({ work: e.target.value })}
            />
          </Field>
          <Field label={t('Requisitos do cliente', 'Customer requirements')}>
            <textarea
              className={textareaCls}
              rows={2}
              maxLength={1000}
              value={x?.requirements ?? ''}
              onChange={(e) => change({ requirements: e.target.value })}
            />
          </Field>
          <Field label={t('Responsável pelo serviço', 'Service employee')}>
            <select
              name="serviceEmployee"
              className={inputCls}
              value={x?.employeeId ?? ''}
              onChange={(e) => change({ employeeId: e.target.value || undefined })}
            >
              <option value="">{t('Usar responsável da OS', 'Use order assignment')}</option>
              {b.staff.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Minutos por serviço', 'Minutes per service')}>
            <input
              type="number"
              min={1}
              className={inputCls}
              value={x?.minutes ?? ''}
              onChange={(e) => change({ minutes: Number(e.target.value) || undefined })}
            />
          </Field>
          <Field label={t('Conclusão prevista', 'Expected completion')}>
            <input
              type="date"
              className={inputCls}
              value={x?.finish ?? ''}
              onChange={(e) => change({ finish: e.target.value || undefined })}
            />
          </Field>
          <Field label={t('Observações', 'Notes')}>
            <input
              maxLength={1000}
              className={inputCls}
              value={x?.notes ?? ''}
              onChange={(e) => change({ notes: e.target.value })}
            />
          </Field>
        </div>
      </details>
    </>
  )
}
function Line({ b, r, invalid }: { b: Model; r: Row; invalid: boolean }) {
  const svc = r.mode === 'service',
    link = part(r),
    customer = r.mode === 'customer'
  const prod = !svc && b.product(r.item)
  const parent = b.selected.find((s) => s.item === r.parent)
  const bound =
    svc &&
    !!r.item &&
    (b.rows.some((x) => x.parent === r.item) ||
      b.planned.some((x) => x.jobServiceId === r.item) ||
      b.estimates.some((x) => x.jobServiceId === r.item))
  const u = prod && costCurrency(b.data, prod)
  const requested =
    prod && b.rows.filter((l) => l.item === prod.id && l.mode !== 'service').reduce((s, v) => s + n(v.qty), 0)
  const current = b.items.find((i) => i.use?.id === r.id)
  const estimate =
    prod && current
      ? allocationCosts(
          b.items,
          draftStock(b.data, { items: b.items, currency: b.currency, environment: b.environment }, today()).lines,
        ).get(current)
      : undefined
  const issue = b.issues.get(r.id)
  const pick = (key: string) => {
    if (svc) {
      const s = b.service(key)
      b.update(r, {
        item: key,
        task: s ? serviceRow(s).task : undefined,
        price: s?.price?.toString() ?? '',
        discount: '',
      })
    } else b.update(r, { item: key, price: b.product(key)?.price?.toString() ?? '', discount: '' })
  }
  return (
    <fieldset data-row={r.mode} className="min-w-0 space-y-2.5 rounded-xl border border-line bg-fill/[0.025] p-3">
      <legend className="sr-only">{svc ? t('Serviço', 'Service') : modeText(r.mode)}</legend>
      {link && (
        <div className={grid}>
          <Field label={t('Serviço vinculado', 'Linked service')}>
            <select
              name="parentService"
              required
              className={inputCls}
              value={r.parent ?? ''}
              onChange={(e) => b.update(r, { parent: e.target.value, roleId: undefined })}
            >
              <option value="">{t('Escolha o serviço', 'Select a service')}</option>
              {b.selected.map((x) => (
                <option key={x.id} value={x.item}>
                  {b.service(x.item)?.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Cobrança da peça', 'Part charging mode')}>
            <select
              name="charge"
              className={inputCls}
              value={r.mode}
              onChange={(e) => {
                const mode = e.target.value as Mode
                b.update(r, { mode, ...(mode === 'customer' ? { item: '', discount: '', price: '' } : {}) })
              }}
            >
              {(['included', 'billed', 'customer', 'free'] as const).map((m) => (
                <option key={m} value={m}>
                  {modeText(m)}
                </option>
              ))}
            </select>
          </Field>
          {!!parent?.task?.roles.length && (
            <Field label={t('Função no serviço', 'Material role')}>
              <select
                name="partRole"
                className={inputCls}
                value={r.roleId ?? ''}
                onChange={(e) => b.update(r, { roleId: e.target.value || undefined })}
              >
                <option value="">{t('Outro material', 'Other material')}</option>
                {parent.task.roles.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      )}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          {customer ? (
            <Field label={t('Peça do cliente e condição', 'Customer part and condition')}>
              <input
                name="supplied"
                required
                maxLength={200}
                className={inputCls}
                value={r.supplied ?? ''}
                onChange={(e) => b.update(r, { supplied: e.target.value })}
              />
            </Field>
          ) : (
            <Field
              label={
                svc
                  ? t('Serviço do catálogo', 'Catalog service')
                  : link
                    ? t('Peça do estoque', 'Stock part')
                    : modeText(r.mode)
              }
            >
              <select
                name="item"
                className={inputCls}
                required
                disabled={bound}
                value={r.item}
                onChange={(e) => pick(e.target.value)}
              >
                <option value="">
                  {svc
                    ? t('Selecione o serviço', 'Choose a service')
                    : t('Selecione o produto', 'Choose a product')}
                </option>
                {svc
                  ? b.services.map((s) => (
                      <option value={s.id} key={s.id} disabled={b.selected.some((x) => x !== r && x.item === s.id)}>
                        {s.name} · {catalogPrice(s, b.currency)}
                      </option>
                    ))
                  : b.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.sku} · {p.stock} {p.unit}
                      </option>
                    ))}
              </select>
            </Field>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          disabled={bound}
          aria-label={t('Remover linha', 'Remove line')}
          onClick={() => b.remove(r)}
        >
          <Trash2 size={16} />
        </Button>
      </div>
      {bound && (
        <p className="text-xs text-muted">
          {t(
            'Para trocar o serviço, remova ou transfira as peças e custos vinculados.',
            'Remove or move linked parts and costs before changing this service.',
          )}
        </p>
      )}
      {svc && <ServiceDetails r={r} b={b} />}
      {prod && (
        <div className="flex flex-wrap justify-between gap-1 text-xs text-muted">
          <span>
            {t('Disponível', 'Available')} · {prod.stock} {prod.unit}
          </span>
          <span>
            {t('Custo unitário', 'Unit cost')} ·{' '}
            {u && prod.cost > 0 ? formatCurrency(prod.cost, u, 20) : t('Custo pendente', 'Cost pending')}
          </span>
          <span>
            {t('Custo estimado', 'Estimated cost')} ·{' '}
            {estimate === undefined ? t('Custo pendente', 'Cost pending') : b.money(estimate)}
          </span>
          {typeof requested === 'number' && requested > n(r.qty) && (
            <span className="w-full text-sky">
              {t('Quantidade total na OS', 'Total order quantity')} · {requested} {prod.unit} ·{' '}
              {t('Unidades distintas', 'Distinct units')}
            </span>
          )}
          {typeof requested === 'number' && requested > prod.stock && (
            <span role="status" className="w-full text-warn">
              {t(
                'Estoque insuficiente. Reponha ou substitua antes da saída.',
                'Insufficient stock. Restock or substitute before issuing.',
              )}
            </span>
          )}
        </div>
      )}
      {modeHint(r.mode) && <p className="text-xs leading-relaxed text-muted">{modeHint(r.mode)}</p>}
      {(customer || r.item) && <Amounts r={r} b={b} />}
      {issue && (invalid || !!r.item) && (
        <p role="alert" className="text-sm text-bad">
          {issue}
        </p>
      )}
    </fieldset>
  )
}

function addButton(label: string, onClick: () => void) {
  return (
    <Button type="button" small variant="subtle" onClick={onClick}>
      <Plus size={15} />
      {label}
    </Button>
  )
}

function Costs({ b }: { b: Model }) {
  const labels = costLabels()
  const change = (x: CostDraft, patch: Partial<CostDraft>) =>
    b.costs((v) => v.map((d) => (d === x ? { ...d, ...patch } : d)))
  return (
    <section className={panel}>
      <Step index={5} label={t('Outros custos', 'Other costs')} />
      <p className="text-xs text-muted">
        {t(
          'Estimativas internas. Registre os valores reais em Custos e rentabilidade, sem repetir as peças acima.',
          'Internal estimates. Record actuals under Costs & profitability without repeating parts listed above.',
        )}
      </p>
      {b.planned
        .filter((i) => !b.estimates.some((c) => c.id === i.id))
        .map((v) => (
          <div className="text-sm" key={v.id}>
            {v.description} · {formatMinorCurrency(BigInt(v.amountMinor), v.currency)}
          </div>
        ))}
      {b.estimates.map((x, i) => (
        <div key={x.id} data-estimate className={grid + ' rounded-xl border border-line p-3'}>
          <Field label={t('Categoria', 'Category')}>
            <select
              name="estimateCategory"
              className={inputCls}
              value={x.category}
              onChange={(e) =>
                change(x, {
                  source: e.target.value === 'labor' ? 'labor' : 'expense',
                  employeeId: undefined,
                  category: e.target.value as Category,
                  unit: '',
                  quantity: e.target.value === 'labor' ? '60' : '1',
                })
              }
            >
              {Object.entries(labels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {(b.selected.length > 1 || x.jobServiceId) && (
            <Field label={t('Aplicar custo a', 'Apply cost to')}>
              <select
                className={inputCls}
                value={x.jobServiceId ?? ''}
                onChange={(e) => change(x, { jobServiceId: e.target.value || undefined })}
              >
                <option value="">{t('Toda a ordem', 'Whole order')}</option>
                {b.selected.map((v) => (
                  <option key={v.item} value={v.item}>
                    {b.service(v.item)?.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('Detalhe do custo', 'Cost description')}>
            <input
              name="estimateDescription"
              required
              className={inputCls}
              maxLength={300}
              value={x.description}
              onChange={(e) => change(x, { description: e.target.value })}
            />
          </Field>
          {isLabor(x) && (
            <Field label={t('Funcionário', 'Employee')}>
              <select
                required
                name="estimateEmployee"
                className={inputCls}
                value={x.employeeId ?? ''}
                onChange={(e) => change(x, { employeeId: e.target.value })}
              >
                <option value="">{t('Selecione', 'Select')}</option>
                {b.staff.map((e) => (
                  <option value={e.id} key={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={isLabor(x) ? t('Minutos previstos', 'Estimated minutes') : t('Quantidade', 'Quantity')}>
            <input
              required
              name="estimateQty"
              className={inputCls}
              inputMode="decimal"
              value={x.quantity}
              onChange={(e) => change(x, { quantity: e.target.value })}
            />
          </Field>
          <Field
            label={
              isLabor(x) ? t('Custo interno por hora', 'Internal hourly cost') : t('Custo unitário', 'Unit cost')
            }
          >
            <input
              name="estimateRate"
              required
              className={inputCls}
              inputMode="decimal"
              placeholder={b.currency}
              value={x.unit}
              onChange={(e) => change(x, { unit: e.target.value })}
            />
          </Field>
          <Field label={t('Referência', 'Reference')}>
            <input
              className={inputCls}
              maxLength={160}
              value={x.reference}
              onChange={(e) => change(x, { reference: e.target.value })}
            />
          </Field>
          <div className="flex items-center justify-between gap-2 text-sm sm:col-span-2">
            {typeof b.checks[i] === 'string' ? (
              <span className="text-warn">
                {t(
                  'Custo pendente. Confira a descrição, a quantidade e o valor.',
                  'Cost pending. Check description, quantity and rate.',
                )}
              </span>
            ) : (
              b.money(BigInt(b.checks[i].amountMinor))
            )}
            <Button type="button" small variant="ghost" onClick={() => b.costs((a) => a.filter((r) => r !== x))}>
              {t('Remover custo', 'Remove cost')}
            </Button>
          </div>
        </div>
      ))}
      {!b.amend &&
        addButton(t('Adicionar estimativa', 'Add estimate'), () =>
          b.costs((v) => [
            ...v,
            {
              id: crypto.randomUUID(),
              actual: false,
              source: 'expense',
              category: 'transport',
              description: '',
              reference: '',
              date: today(),
              unit: '',
              quantity: '1',
            },
          ]),
        )}
    </section>
  )
}

export function OrderLines({ b, invalid }: { b: Model; invalid: boolean }) {
  const list = (predicate: (r: Row) => boolean) =>
    b.rows.filter(predicate).map((r) => <Line key={r.id} r={r} b={b} invalid={invalid} />)
  const addPart = (parent?: string, role?: MaterialRole) =>
    b.add({ ...empty('included'), parent, roleId: role?.id, qty: String(role?.qty ?? 1) })
  return (
    <>
      <section className={panel}>
        <Step index={2} label={t('Serviços solicitados', 'Requested services')} />
        {list((r) => r.mode === 'service')}
        {!b.services.length ? (
          <p className="text-sm text-muted">
            {t(
              'Cadastre serviços no Catálogo. Você também pode orçar apenas produtos.',
              'Register services in Catalog. You can also quote products alone.',
            )}
          </p>
        ) : (
          addButton(t('Adicionar serviço', 'Add service'), () => b.add(empty('service')))
        )}
      </section>
      <section className={panel}>
        <Step index={3} label={t('Peças e materiais necessários', 'Service parts & materials')} />
        {!b.selected.length ? (
          <p className="text-xs text-muted">
            {t('Selecione um serviço para vincular peças.', 'Choose a service to link parts.')}
          </p>
        ) : (
          <>
            <p className="text-xs text-muted">
              {t(
                'Cada linha representa unidades distintas. O orçamento não reserva estoque. A saída ocorre no faturamento ou no consumo confirmado em garantia.',
                'Lines use separate units. Quotes do not reserve stock. Stock leaves on invoicing or confirmed warranty use.',
              )}
            </p>
            {b.selected.flatMap(
              (s) =>
                s.task?.roles.map((role) => {
                  const current = b.items.find((i) => i.serviceId === s.item)
                  const count = current ? roleUnits(b.items, current, role) : 0
                  return (
                    <div
                      key={s.id + role.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-fill/5 p-3 text-sm"
                    >
                      <div className="min-w-0 flex-1 break-words">
                        <p className="text-xs text-muted">
                          {b.service(s.item)?.name} ·{' '}
                          {role.required ? t('Necessária', 'Required') : t('Opcional', 'Optional')}
                        </p>
                        <strong>{role.label}</strong> · {count}/{role.qty}
                        <p className="text-xs text-muted">{role.compatibility}</p>
                      </div>
                      {count < role.qty &&
                        addButton(t('Escolher peça', 'Choose part'), () =>
                          addPart(s.item, { ...role, qty: role.qty - count }),
                        )}
                    </div>
                  )
                }) ?? [],
            )}
          </>
        )}
        {list(part)}
        {!!b.selected.length &&
          addButton(t('Adicionar material', 'Add material'), () =>
            addPart(b.selected.length === 1 ? b.selected[0].item : undefined),
          )}
        {!!b.missing.length && (
          <p className="text-xs text-warn">
            {t('Antes da aprovação, vincule ', 'Before approval, link ')}
            {b.missing.join(', ')}
          </p>
        )}
      </section>
      <section className={panel}>
        <Step index={4} label={t('Produtos adicionais', 'Additional products')} />
        <p className="text-xs text-muted">
          {t('Itens vendidos à parte, como uma capa ou um carregador.', 'Retail items such as a case or charger.')}
        </p>
        {list((r) => r.mode === 'extra' || r.mode === 'legacy')}
        {addButton(t('Adicionar produto', 'Add product'), () => b.add(empty('extra')))}
      </section>
      <Costs b={b} />
      <BuilderSummary b={b} />
    </>
  )
}

function BuilderSummary({ b }: { b: Model }) {
  const order = { items: b.items, currency: b.currency, environment: b.environment }
  const q = b.amounts && quotation(b.items, b.currency)
  const rev = q && commercialTotals(b.items, b.currency)
  const day = today()
  const basis = draftStock(b.data, order, day)
  const allocations = allocationCosts(b.items, basis.lines)
  const products = b.items.filter((i) => i.productId)
  const group = (type: 'legacy' | 'material' | 'retail') =>
    products
      .filter((i) => (!i.use ? 'legacy' : i.use.mode === 'extra' ? 'retail' : 'material') === type)
      .reduce<bigint | null>((v, i) => (v === null || !allocations.has(i) ? null : v + allocations.get(i)!), 0n)
  const missing = !b.validCosts || b.planned.some((x) => x.currency !== b.currency)
  const labor = b.planned.reduce((s, x) => (x.source === 'labor' ? s + BigInt(x.amountMinor) : s), 0n)
  const other = b.planned.reduce((s, x) => (x.source === 'labor' ? s : s + BigInt(x.amountMinor)), 0n)
  const total =
    missing || (!products.length && !b.planned.length) || (products.length && basis.total === null)
      ? null
      : (basis.total ?? 0n) + labor + other
  const expected = q && total !== null ? q.net - total : null
  const margin = marginBps(expected, q?.net ?? null)
  const row = (label: string, v: bigint | null, focus = false) => (
    <div className={'flex flex-wrap justify-between gap-1 ' + (focus ? 'font-semibold text-ink' : 'text-muted')}>
      <dt>{label}</dt>
      <dd className="num">{v === null ? t('Custo pendente', 'Cost pending') : b.money(v)}</dd>
    </div>
  )
  return (
    <section className={panel} data-testid="builder-summary">
      <Step index={6} label={t('Resumo do orçamento', 'Quotation summary')} />
      {q && rev ? (
        <div className="space-y-3 text-sm" aria-live="polite">
          <CommercialLines items={b.items} currency={b.currency}/>
          <dl className="space-y-1">
            {row(t('Valor bruto', 'Gross quotation'), q.gross)}
            {row(t('Desconto', 'Discount'), q.discount)}
            {row(t('Serviços líquidos', 'Net services'), rev.services)}
            {row(t('Materiais cobrados', 'Billed materials'), rev.materials)}
            {row(t('Produtos adicionais', 'Additional products'), rev.extras)}
            {b.items.some((i) => i.productId && !i.use) && row(modeText(), rev.legacy)}
            {row(t('Total líquido', 'Net total'), q.net, true)}
          </dl>
          <details open className="rounded-xl border border-line p-3">
            <summary className="cursor-pointer text-xs font-semibold text-sky">
              {t('Estimativa interna', 'Internal estimate')}
            </summary>
            <dl className="mt-2 space-y-1">
              {products.some((i) => i.use && i.use.mode !== 'extra') &&
                row(t('Custo das peças', 'Parts cost'), group('material'))}
              {products.some((i) => !i.use) &&
                row(t('Custo sem vínculo definido', 'Unspecified product cost'), group('legacy'))}
              {products.some((i) => i.use?.mode === 'extra') &&
                row(t('Custo de adicionais', 'Add-on cost'), group('retail'))}
              {!!b.selected.length &&
                row(
                  t('Mão de obra prevista', 'Estimated labor'),
                  !missing && b.planned.some((x) => x.source === 'labor') ? labor : null,
                )}
              {!!b.planned.some((x) => x.source !== 'labor') &&
                row(t('Outros custos previstos', 'Other estimates'), missing ? null : other)}
              {row(t('Custos informados', 'Recorded costs'), total, true)}
              {row(t('Resultado previsto', 'Expected result'), expected, true)}
              {margin !== null && (
                <div className="flex flex-wrap justify-between">
                  <dt>{t('Margem prevista', 'Expected margin')}</dt>
                  <dd>{(Number(margin) / 100).toLocaleString(t('pt-BR', 'en-US'))}%</dd>
                </div>
              )}
            </dl>
            <p className="my-2 text-xs text-muted">
              {t(
                'Projeção parcial. Só entram custos documentados. O preço do serviço não indica o custo do trabalho.',
                'Provisional. Only documented costs are included. Service price does not establish labor cost.',
              )}
            </p>
            <StockPreview data={b.data} order={order} day={day} />
          </details>
          {q.net === 0n && (
            <Field label={t('Motivo do serviço sem cobrança', 'Reason for no-charge work')}>
              <input
                required
                maxLength={400}
                name="noCharge"
                value={b.reason}
                className={inputCls}
                onChange={(e) => b.authorize(e.target.value)}
              />
              <span className="text-xs text-muted">
                {t(
                  'Use peças incluídas ou sem cobrança. Confirme a saída durante a execução. Sem venda ou recebimento.',
                  'Only included or free parts. Confirm stock use during work. No sale or receipt.',
                )}
              </span>
            </Field>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">
          {t('Preencha os itens para calcular os totais.', 'Complete the lines to calculate totals.')}
        </p>
      )}
      {b.amend && (
        <Field label={t('Motivo da alteração autorizada', 'Reason for authorized amendment')}>
          <input
            className={inputCls}
            required
            name="amendment"
            maxLength={400}
            value={b.amendment}
            onChange={(e) => b.justify(e.target.value)}
          />
          <span className="text-xs text-muted">
            {t(
              'A confirmação aprova os novos termos e preserva a versão anterior. Confira os sinais já recebidos.',
              'Confirm to approve new terms and keep the previous version. Check existing deposits.',
            )}
          </span>
        </Field>
      )}
    </section>
  )
}
