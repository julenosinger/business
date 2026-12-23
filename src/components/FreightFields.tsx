import { WorkFiles } from './WorkFiles'
import { useId } from 'react'
import { Truck } from 'lucide-react'
import { inputCls } from './ui'
import { t } from '@/lib/i18n'
import { useCommittedStore } from '@/lib/committed-store'
import { useNetwork } from '@/lib/network'
import { formatMinorCurrency, today } from '@/lib/format'
import { SUPPORTED_CURRENCIES } from '@/lib/accounting/money'
import {
  amount,
  capital,
  validBill,
  type FreightInput,
  type TradeFreight,
  type FreightError,
} from '@/lib/trade-freight'

type Option = [string, string]
export function FreightFields({
  value: x,
  change,
  review,
  buy = false,
  lines = [],
  due,
  loading,
  resolving = false,
}: {
  value?: FreightInput
  change: (value?: FreightInput) => void
  review?: TradeFreight | FreightError
  buy?: boolean
  resolving?: boolean
  lines?: string[]
  due?: string
  loading: (busy: boolean) => void
}) {
  const { data: d } = useCommittedStore()
  const env = useNetwork()
  const key = useId()
  const c = d.settings.currency
  const money = (v: bigint) => formatMinorCurrency(v, c)
  const set = (updates: Partial<FreightInput>) => {
    if (!x) return
    const next = { ...x, ...updates }
    if (next.provider !== 'carrier') delete next.carrierId
    if (next.provider !== 'other') delete next.providerName
    if (next.payment !== 'existing') delete next.existingId
    if (next.payment !== 'partial') delete next.paid
    if (next.payment === 'existing' || next.payment === 'paid' || next.provider === 'supplier') delete next.count
    if (next.included || next.payer !== 'merchant' || !amount(next.amount, next.currency)) {
      delete next.payment
      delete next.paid
      delete next.existingId
      delete next.count
    }
    if (next.provider === 'supplier') next.due = due
    if (next.included || next.payer !== 'merchant' || next.provider === 'supplier') delete next.deferred
    change(next)
  }
  const field = (
    id: string,
    label: string,
    value: string | undefined,
    onChange: (s: string) => void,
    options?: Option[],
    type = 'text',
  ) => (
    <label key={id} htmlFor={key + id} className="block min-w-0 space-y-1">
      <span className="label block leading-snug">{label}</span>
      {options ? (
        <select
          id={key + id}
          className={inputCls}
          data-freight={id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={key + id}
          className={inputCls}
          data-freight={id}
          type={type === 'amount' ? 'text' : type}
          inputMode={type === 'amount' ? 'decimal' : undefined}
          maxLength={type === 'amount' ? 24 : 400}
          autoComplete="off"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  )
  const input = (
    id:
      | 'reference'
      | 'method'
      | 'address'
      | 'providerName'
      | 'expected'
      | 'paid'
      | 'charge'
      | 'amount'
      | 'due'
      | 'notes',
    label: string,
    type = 'text',
  ) => field(id, label, x?.[id], (v) => set({ [id]: v }), undefined, type)
  const changeUse = (v: string) => {
    if (!v) {
      change()
      return
    }
    change({
      id: crypto.randomUUID(),
      currency: c,
      amount: '0',
      payer: 'merchant',
      provider: buy ? 'supplier' : 'own',
      due: due ?? today(),
      ...(buy ? { treatment: 'pending', allocation: 'value' } : { mode: 'free', treatment: 'expense' }),
    })
  }
  const own = x?.payer === 'merchant' && !x.included
  const payable = own && !x?.deferred && !!x && !!amount(x.amount, x.currency)
  const otherPayers: Option[] = [
    ['supplier', t('Fornecedor', 'Supplier')],
    ['customer', t('Cliente', 'Customer')],
    ['third', t('Terceiro', 'Third party')],
  ]
  const errors: Record<FreightError, string> = {
    amount: t(
      'Revise os valores e as casas decimais. O frete cobrado deve ser positivo.',
      'Check amounts and decimal places. A shipping charge must be positive.',
    ),
    currency: t(
      'Use a moeda do documento. Não há conversão de frete.',
      'Use the document currency. Freight conversion is unavailable.',
    ),
    payment: t(
      'Informe a situação e confira o pagamento e as parcelas.',
      'Select payment status and check the payment and installments.',
    ),
    treatment: t(
      'Classificação pendente. Defina o tratamento antes de lançar.',
      'Classification pending. Choose treatment before posting.',
    ),
    role: t(
      'Conciliação necessária. Repasse a terceiros exige análise antes de faturar.',
      'Review required. Confirm the principal role before invoicing. Agent collections require reconciliation.',
    ),
    carrier: t('Selecione um fornecedor ou transportador válido.', 'Select a valid supplier or carrier.'),
    evidence: t('Confira o documento de transporte.', 'Check the transport document.'),
    reference: t(
      'Confira o documento. Custos próprios exigem uma referência.',
      'Check the document. Own costs require a reference.',
    ),
    dates: t('Confira as datas de entrega e vencimento.', 'Check delivery and due dates.'),
    conflict: t('Revise o responsável e a cobrança.', 'Check the payer and billing mode.'),
    duplicate: t(
      'Frete já vinculado. Confira o histórico antes de prosseguir.',
      'Freight already linked. Review the history before continuing.',
    ),
    account: t(
      'Selecione uma obrigação compatível, sem outro vínculo.',
      'Choose a matching, unallocated freight bill.',
    ),
    allocation: t(
      'Confira os itens, pesos ou a soma do rateio manual.',
      'Check items, weights or the sum of manual allocations.',
    ),
  }
  const validated = review && typeof review !== 'string' ? review : null
  const goods = validated?.shares?.reduce((v, row) => v + BigInt(row.goods), 0n)
  const title = buy
    ? t('Frete e custos da aquisição', 'Freight & Acquisition Costs')
    : t('Entrega e frete', 'Delivery & Freight')
  return (
    <details
      className="mt-3 min-w-0 rounded-xl border border-line bg-fill/[0.02] text-sm"
      data-testid="trade-freight"
    >
      <summary className="cursor-pointer rounded-xl px-3 py-3 font-semibold text-ink focus-visible:ring-2 focus-visible:ring-sky">
        <Truck size={16} aria-hidden className="mx-1 inline text-sky" /> {title}
        {x && <span className="ml-1 text-xs text-sky">{t('Ativo', 'Active')}</span>}
      </summary>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] items-end gap-3 border-t border-line p-3 [&>p]:col-span-full">
        {!resolving &&
          field(
            'use',
            buy ? t('Há frete na compra?', 'Does freight apply?') : t('Como o cliente recebe?', 'Fulfillment'),
            x ? 'yes' : '',
            changeUse,
            [
              ['', buy ? t('Não', 'No') : t('Retirada sem frete', 'Pickup without freight')],
              ['yes', buy ? t('Sim', 'Yes') : t('Entrega', 'Delivery')],
            ],
          )}
        {x && (
          <>
            {!buy && (
              <>
                {field(
                  'mode',
                  t('Cobrança ao cliente', 'Customer billing'),
                  x.mode,
                  (v) =>
                    set({
                      mode: v as FreightInput['mode'],
                      charge: v === 'charge' ? '' : '0',
                      role: 'pending',
                      payer: v === 'direct' ? 'customer' : 'merchant',
                      amount: '0',
                      unknown: false,
                    }),
                  [
                    ['free', t('Frete grátis', 'Free delivery')],
                    ['charge', t('Cobrar na venda', 'Charge on invoice')],
                    ['included', t('Incluído no preço', 'Included in price')],
                    ['direct', t('Pago diretamente por outro', 'Paid directly by another party')],
                  ],
                )}
                {x.mode === 'charge' && (
                  <>
                    {input('charge', t('Frete cobrado após descontos', 'Net shipping after discount'), 'amount')}
                    {field(
                      'role',
                      t('Papel da empresa', 'Merchant role'),
                      x.role ?? 'pending',
                      (v) => set({ role: v as FreightInput['role'] }),
                      [
                        ['pending', t('Pendente de análise', 'Pending review')],
                        ['principal', t('Principal · receita de entrega', 'Principal · delivery revenue')],
                        ['agent', t('Agente · repasse', 'Agent · pass-through')],
                      ],
                    )}
                    <p className="text-xs text-muted">
                      {t(
                        'Use principal somente se a empresa responde pela entrega conforme o contrato. Receita separada em 4900.',
                        'Choose principal only when the contract makes you responsible for delivery. Revenue is separate in 4900.',
                      )}
                    </p>
                  </>
                )}
              </>
            )}
            {(buy || x.mode === 'direct') &&
              field(
                'payer',
                t('Responsável pelo custo', 'Freight payer'),
                x.payer,
                (v) => set({ payer: v as FreightInput['payer'] }),
                buy ? [['merchant', t('Minha empresa', 'Merchant')], ...otherPayers] : otherPayers,
              )}
            {field(
              'provider',
              t('Prestador', 'Provider'),
              x.provider,
              (v) => set({ provider: v as FreightInput['provider'], due: v === 'supplier' ? due : x.due }),
              [
                ...(buy && !resolving
                  ? [['supplier', t('Na fatura do fornecedor', 'On supplier invoice')] as Option]
                  : []),
                ['carrier', t('Transportadora cadastrada', 'Registered carrier')],
                ['other', t('Outro prestador', 'Other provider')],
                ['own', t('Logística própria', 'Own logistics')],
              ],
            )}
            {x.provider === 'other' && input('providerName', t('Nome do prestador', 'Provider name'))}
            {x.provider === 'carrier' &&
              field('carrier', t('Transportadora', 'Carrier'), x.carrierId, (v) => set({ carrierId: v }), [
                ['', t('Selecione', 'Select')],
                ...d.carriers
                  .filter((r) => r.environment === env && r.active)
                  .map((r) => [r.id, r.name] as Option),
              ])}
            {buy && (
              <label className="col-span-full flex items-start gap-2">
                <input
                  type="checkbox"
                  data-freight="included"
                  className="mt-1"
                  checked={!!x.included}
                  onChange={(e) => set({ included: e.target.checked })}
                />
                {t('Já incluído nos preços dos itens', 'Already included in item prices')}
              </label>
            )}
            {!buy && own && (
              <label className="col-span-full flex items-start gap-2">
                <input
                  type="checkbox"
                  data-freight="unknown"
                  className="mt-1"
                  checked={!!x.unknown}
                  onChange={(e) => set({ unknown: e.target.checked, amount: '0' })}
                />
                {t('Despesa ainda desconhecida · resultado provisório', 'Cost unknown · provisional result')}
              </label>
            )}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] gap-2">
              {x.unknown ? (
                <span className="self-end py-3 text-xs text-muted">{t('Custo pendente', 'Cost pending')}</span>
              ) : (
                input(
                  'amount',
                  own
                    ? buy
                      ? t('Valor do frete', 'Freight amount')
                      : t('Custo da empresa', 'Merchant cost')
                    : t('Valor informativo', 'For reference only'),
                  'amount',
                )
              )}
              {field(
                'currency',
                t('Moeda', 'Currency'),
                x.currency,
                (v) => set({ currency: v as FreightInput['currency'] }),
                SUPPORTED_CURRENCIES.map((code) => [code, code]),
              )}
            </div>
            {!own && (
              <p className="text-xs text-muted">
                {t(
                  'Sem acréscimo, despesa ou obrigação da empresa.',
                  'No additional charge, expense or merchant liability.',
                )}
              </p>
            )}
            {input('reference', t('Documento ou referência', 'Document or reference'))}
            {buy && own && !resolving && x.provider !== 'supplier' && (
              <label className="col-span-full flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  data-freight="defer"
                  checked={!!x.deferred}
                  onChange={(e) =>
                    set({
                      deferred: e.target.checked,
                      payment: undefined,
                      existingId: undefined,
                      paid: undefined,
                      count: undefined,
                      treatment: 'pending',
                    })
                  }
                />
                {t(
                  'Valor ou classificação pendente. Aguardar e conferir em Compras antes de receber.',
                  'Amount or classification pending. Review in Purchases before receiving.',
                )}
              </label>
            )}
            {buy && payable && (
              <>
                {field(
                  'treatment',
                  t('Tratamento contábil', 'Accounting treatment'),
                  x.treatment,
                  (v) => set({ treatment: v as FreightInput['treatment'] }),
                  [
                    ['pending', t('Pendente', 'Pending')],
                    ['inventory', t('Incorporar ao estoque', 'Capitalize in inventory')],
                    ['expense', t('Despesa de transporte', 'Operating freight expense')],
                  ],
                )}
                <p className="text-xs leading-relaxed text-muted">
                  {t(
                    'Capitalizar somente o transporte diretamente atribuível à aquisição. Frete separado passa pela conta 1210 até o recebimento.',
                    'Capitalize only freight directly attributable to acquisition. Separate freight uses account 1210 until receipt.',
                  )}
                </p>
                {field(
                  'allocation',
                  t('Rateio', 'Allocation'),
                  x.allocation,
                  (v) => set({ allocation: v as FreightInput['allocation'], bases: undefined }),
                  [
                    ['value', t('Valor de compra', 'Purchase value')],
                    ['quantity', t('Quantidade', 'Quantity')],
                    ['weight', t('Peso documentado', 'Documented weight')],
                    ['manual', t('Manual', 'Manual')],
                  ],
                )}
                {x.allocation === 'value' && (
                  <p className="text-xs text-muted">
                    {t(
                      'Cada item recebe uma parcela proporcional ao seu valor de compra.',
                      'Shares follow each line’s purchase value.',
                    )}
                  </p>
                )}
                {(x.allocation === 'manual' || x.allocation === 'weight') &&
                  lines.map((name, i) =>
                    field(
                      'line-' + i,
                      (x.allocation === 'manual' ? x.currency : t('Peso total em kg', 'Total weight in kg')) +
                        ' · ' +
                        name,
                      x.bases?.[i],
                      (v) => set({ bases: lines.map((_, k) => (i === k ? v : (x.bases?.[k] ?? ''))) }),
                      undefined,
                      'amount',
                    ),
                  )}
              </>
            )}
            {payable && (
              <>
                {field(
                  'payment',
                  t('Pagamento do frete', 'Freight payment'),
                  x.payment,
                  (v) => set({ payment: v as FreightInput['payment'] }),
                  [
                    ['', t('Selecione', 'Select')],
                    ['later', t('A pagar', 'Pay later')],
                    ['paid', t('Já pago', 'Already paid')],
                    ['partial', t('Parcialmente pago', 'Partially paid')],
                    ['existing', t('Já registrado', 'Already registered')],
                  ],
                )}
                {x.payment === 'existing' ? (
                  <>
                    {field(
                      'existing',
                      t('Conta de logística', 'Logistics payable'),
                      x.existingId,
                      (v) => set({ existingId: v }),
                      [
                        ['', t('Selecione', 'Select')],
                        ...d.accounts
                          .filter((a) => validBill(d, a, c, env))
                          .map((a) => [a.id, a.contactName + ' · ' + a.amount + ' ' + c + ' · ' + a.id] as Option),
                      ],
                    )}
                    <p className="text-xs text-muted">
                      {t(
                        'Vincula a despesa registrada em 5120. Capitalização posterior exige conciliação.',
                        'Links an existing 5120 expense. Later capitalization requires reconciliation.',
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    {x.payment === 'partial' && input('paid', t('Valor já pago', 'Amount paid'), 'amount')}
                    {x.payment !== 'paid' && x.provider !== 'supplier' && (
                      <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
                        {input('due', t('Vencimento', 'Due date'), 'date')}
                        {field(
                          'count',
                          t('Parcelas', 'Payments'),
                          String(x.count ?? 1),
                          (v) => set({ count: v ? Number(v) : undefined }),
                          undefined,
                          'number',
                        )}
                      </div>
                    )}
                    {x.provider === 'supplier' && (
                      <p className="text-xs text-muted">
                        {t(
                          'Vencimento e saldo na mesma conta das mercadorias.',
                          'Due with merchandise on one supplier bill.',
                        )}
                      </p>
                    )}
                    {(x.payment === 'partial' || x.payment === 'paid') && (
                      <p className="text-xs leading-relaxed text-muted">
                        {t(
                          'A baixa administrativa de hoje vale somente para o frete. Nenhum dinheiro será enviado.',
                          'Today’s administrative settlement covers only freight. No money will be sent.',
                        )}
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {!buy && (
              <>
                {input('address', t('Endereço ou referência de entrega', 'Address or delivery reference'))}
                {input('method', t('Modalidade de entrega', 'Delivery method'))}
              </>
            )}
            {input('expected', t('Previsão de entrega', 'Expected delivery'), 'date')}
            {input('notes', t('Observações internas', 'Internal notes'))}
            <details className="col-span-full min-w-0 text-xs">
              <summary className="cursor-pointer font-semibold text-sky">
                {t('Anexar documento', 'Attach document')} {x.files?.length || ''}
              </summary>
              <WorkFiles files={x.files ?? []} change={(files) => set({ files })} loading={loading} />
            </details>
            {typeof review === 'string' && (
              <p role="alert" className="text-sm text-bad">
                {errors[review]}
              </p>
            )}
            {validated?.terms.deferred ? (
              <p className="text-xs text-warn">
                {t(
                  'Somente a mercadoria entra na conta do fornecedor. O estoque aguarda revisão.',
                  'Only merchandise goes on the supplier bill. Inventory awaits review.',
                )}
              </p>
            ) : (
              validated && (
                <div
                  className="col-span-full space-y-1 rounded-lg bg-fill/5 p-3 text-xs leading-relaxed"
                  aria-live="polite"
                >
                  {goods !== undefined ? (
                    <>
                      <p>
                        {t('Mercadorias', 'Merchandise')} · {money(goods)}
                      </p>
                      <p>
                        {t('Frete no estoque', 'Capitalized freight')} · {money(capital(validated))}
                      </p>
                      <p className="font-semibold">
                        {t('Custo de aquisição', 'Acquisition cost')} · {money(goods + capital(validated))}
                      </p>
                      {!!capital(validated) &&
                        validated.shares?.map((r, i) => (
                          <p key={i}>
                            {lines[i]} · +{money(BigInt(r.freight))}
                          </p>
                        ))}
                    </>
                  ) : (
                    <p>
                      {t('Frete na fatura do cliente', 'Customer shipping charge')} ·{' '}
                      {money(BigInt(validated.charge))}
                    </p>
                  )}
                  {payable && (
                    <p>
                      {x.payment === 'existing'
                        ? t('Vínculo sem nova obrigação', 'Linked without new liability')
                        : t('Frete a pagar', 'Freight balance') +
                          ' · ' +
                          money(BigInt(validated.cost) - BigInt(validated.paid))}
                    </p>
                  )}
                </div>
              )
            )}
          </>
        )}
      </div>
    </details>
  )
}
