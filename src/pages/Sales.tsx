import {FreightFields} from '@/components/FreightFields'
import {addExact,prepareFreight,saleDirect,type FreightInput} from '@/lib/trade-freight'
import { LinePurpose } from '@/components/MaterialRoles'
import { QuoteBreakdown } from '@/components/Quotation'
import { BillingFields, billingLabel, orderTerms, emptyPlan, remaining } from '@/components/ServiceBilling'
import { billing as orderBilling } from '@/lib/service-billing'
import { saleIntent, type SaleInput } from '@/lib/store'
import { uiAction } from '@/lib/ui-action'
import { FxNotice } from '@/components/accounting/FxNotice'
import { kpis } from '@/lib/selectors'
import { reportingContext, displayProjection, saleProjection } from '@/lib/reporting-fx'
import { originalMoney } from '@/lib/format'
import { SerialScaleCapture } from '@/components/SerialScaleCapture'
import { loadScaleBaudRate, saveScaleBaudRate } from '@/lib/serial-scale'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { BarChart3, CalendarDays, Check, Coins, FileText, Minus, Plus, Printer, Receipt, ScanBarcode, Search, Settings2, ShoppingCart, Tag, Trash2, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Empty, Field, Modal, TableWrap, inputCls, td, th } from '@/components/ui'
import { DateField } from '@/components/DateField'
import { isValidIso } from '@/lib/dates'
import { KpiTile } from '@/components/ds/KpiTile'
import { PageTop } from '@/components/ds/PageTop'
import { PanelTitle, TCard } from '@/components/ds/Panel'
import { PillTabs } from '@/components/ds/PillTabs'
import { PosEquipment, paperLabel } from '@/components/PosEquipment'
import { getReceiptPaper, saveReceiptPaper } from '@/lib/pos-equipment'
import { loadWeightLabelFormat, parseWeightLabel, saveWeightLabelFormat } from '@/lib/weight-label'
import { ScaleCapture } from '@/components/ScaleCapture'
import { ChargeModal } from '@/components/ChargeModal'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNav, type ProfileIntent } from '@/lib/nav'
import { useNetwork } from '@/lib/network'
import { contactsForEnvironment, inPeriod, monthPeriod, productsForEnvironment, salesForEnvironment } from '@/lib/selectors'
import { catalogPrice, flexible } from '@/lib/service-pricing'
import { addDays, fmtDate, formatCurrency, formatMinorCurrency, money, num, today } from '@/lib/format'
import { servicePerformance } from '@/lib/service-profit'
import { SaleDisclosure } from '@/components/SaleDisclosure'
import { salePrice, saleBreakdown, type SalePriceMode } from '@/lib/sale-pricing'
import { orderItemKey } from '@/lib/work-orders'
import { quantityError, weightQuantityError, type QuantityError } from '@/lib/quantity'
import { locale, t } from '@/lib/i18n'
import type { PayMethod, Sale } from '@/lib/types'
import { openNote, saleNote } from '@/lib/note'

const formatWeight = (kg: number) => kg.toLocaleString(locale(), { minimumFractionDigits: 3 })
const cartQuantityError = (raw: string, stock: number, byWeight: boolean) =>
  byWeight ? weightQuantityError(raw, stock) : quantityError(raw, stock)

const methods = (): { id: PayMethod; label: string }[] => [
  { id: 'pix', label: 'Pix' },
  { id: 'cartao', label: t('Cartão', 'Card') },
  { id: 'dinheiro', label: t('Dinheiro', 'Cash') },
  { id: 'usdc', label: 'USDC' },
  { id: 'prazo', label: t('A prazo', 'On credit') },
]

export function Sales() {
  const { data, recordSale, cancelSale } = useStore()
  const { go, profileIntent, clearProfileIntent, openProfileIntent } = useNav()
  const network = useNetwork()
  const [baudRate, setBaudRate] = useState(loadScaleBaudRate)
  const [serialTarget, setSerialTarget] = useState<string>()
  const [scaleTarget, setScaleTarget] = useState<string>()
  const [equipmentOpen, setEquipmentOpen] = useState(false)
  const [labelFormat, setLabelFormat] = useState(loadWeightLabelFormat)
  const [labelOpen, setLabelOpen] = useState(false)
  const [labelCode, setLabelCode] = useState('')
  const [labelError, setLabelError] = useState('')
  const [paper, setPaper] = useState(getReceiptPaper)
  const [priceMode, setPriceMode] = useState<SalePriceMode>('retail')
  const catalogProducts = useMemo(() => productsForEnvironment(data, network).map(p => ({
    ...p, byWeight: p.saleByWeight === true && p.unit === 'kg', key: JSON.stringify(['product', p.id]), service: undefined, ...salePrice(p, priceMode),
  })), [data, network, priceMode])
  const [catalogTab, setCatalogTab] = useState<'products' | 'services'>('products')
  const catalogServices = data.services.filter(service => service.environment === network).map(service => ({
    ...service, service, byWeight: false, key: JSON.stringify(['service', service.id]), unitPrice: service.price,
    stock: service.active && (!service.currency || service.currency === data.settings.currency) ? Number.MAX_SAFE_INTEGER : 0, retailFallback: false,
  }))
  const catalog = [...catalogProducts, ...catalogServices]
  const scopedSales = salesForEnvironment(data, network)
  const [limit, setLimit] = useState(20)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('all')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [customerId, setCustomerId] = useState('')
  const [appointmentId, setAppointmentId] = useState<string>()
  const [plan,setPlan]=useState(emptyPlan)
  const [attaching,setAttaching]=useState(false)
  const [delivery,setDelivery]=useState<FreightInput>()
  const [workOrderId, setWorkOrderId] = useState<string>()
  const [method, setMethod] = useState<PayMethod>('pix')
  const [dueDate, setDueDate] = useState(addDays(today(), 30))
  const [salesFilter, setSalesFilter] = useState<{ id: string; name: string } | null>(null)
  const [chargeAccount, setChargeAccount] = useState<string | null>(null)
  const [intentId, setIntentId] = useState<string>(() => crypto.randomUUID())
  const receiptKey = 'gbos:pos:awaiting-ack:' + JSON.stringify([data.ledger.orgId, data.settings.aiWorkspaceId, network])
  const [saving, setSaving] = useState(false)
  const waitingFor = sessionStorage.getItem(receiptKey)
  const previousSale = waitingFor ? scopedSales.find(s => s.intentId === waitingFor) : undefined

  const customers = contactsForEnvironment(data, network).filter((c) => c.kind === 'customer')

  const appointment = data.appointments.find(item => item.id === appointmentId && item.environment === network)
  const workOrder = data.workOrders.find(item => item.id === workOrderId && item.environment === network)

  // Consome a intenção de navegação vinda de um perfil (uma única vez por navegação).
  const [seenIntent, setSeenIntent] = useState<ProfileIntent | null>(null)
  if (profileIntent && profileIntent !== seenIntent) {
    setSeenIntent(profileIntent)
    if (profileIntent.kind === 'work-order') {
      const target = data.workOrders.find(item => item.id === profileIntent.workOrderId && item.environment === network)
      if (target?.status === 'completed' && !target.saleId) {
        setDelivery(undefined)
        setWorkOrderId(target.id)
        setPlan(emptyPlan())
        setDueDate(addDays(today(),30))
        setMethod('prazo')
        setAppointmentId(undefined)
        setCustomerId(target.customerId)
        setCart({})
        setDrafts({})
        setPriceMode('retail')
        setIntentId('work-order:' + target.id)
      }
    } else if (profileIntent.kind === 'appointment') {
      const target = data.appointments.find(item => item.id === profileIntent.appointmentId && item.environment === network)
      const service = catalogServices.find(item => item.active && item.id === target?.serviceId)
      if (service?.currency && service.currency !== data.settings.currency) {
        toast.error(t('Revise a moeda do serviço e do PDV.', 'Check service and POS currencies.'))
      } else if (target?.status === 'completed' && !target.saleId && service && customers.some(item => item.id === target.customerId)) {
        setAppointmentId(target.id)
        setDelivery(undefined);setWorkOrderId(undefined)
        setCustomerId(target.customerId)
        setCart({ [service.key]: 1 })
        setDrafts({})
        setPriceMode('retail')
        setCatalogTab('services')
        setDelivery(undefined)
        setIntentId('appointment:' + target.id)
      }
    } else if (profileIntent.kind === 'sale') {
      if (customers.some((c) => c.id === profileIntent.customerId)) setCustomerId(profileIntent.customerId)
    } else if (profileIntent.kind === 'sales') {
      if (customers.some((c) => c.id === profileIntent.customerId)) setSalesFilter({ id: profileIntent.customerId, name: profileIntent.customerName })
    }
  } else if (!profileIntent && seenIntent) {
    setSeenIntent(null)
  }
  useEffect(() => {
    if (profileIntent) clearProfileIntent()
  }, [profileIntent, clearProfileIntent])

  const categories = useMemo(() => [...new Set(catalogProducts.map((p) => p.category).filter(Boolean))].sort(), [catalogProducts])
  const products = useMemo(() => {
    const s = q.trim().toLowerCase()
    return catalogProducts.filter((p) => (category === 'all' || p.category === category) && (!s || p.name.toLowerCase().includes(s) || p.sku.toLowerCase().includes(s)))
  }, [catalogProducts, q, category])

  const lines = workOrder ? workOrder.items.flatMap(item => {
    const p = catalog.find(row => row.key === orderItemKey(item))
    return p ? [{ p: { ...p, name: item.name, stock: p.service ? Number.MAX_SAFE_INTEGER : p.stock }, qty: item.qty, price: item.price, discount: item.discount }] : []
  }) : Object.entries(cart).flatMap(([id, qty]) => {
    const p = catalog.find((x) => x.key === id)
    return p && p.unitPrice !== undefined && (!p.service || !flexible(p.service)) ? [{ p, qty, price: p.unitPrice }] : []
  })
  const serialLine = !workOrderId && lines.find(line => line.p.key === serialTarget && line.p.byWeight)
  const scaleLine = !workOrderId && lines.find(line => line.p.key === scaleTarget && line.p.byWeight)
  const appointmentUnavailable = appointmentId !== undefined && (!appointment || appointment.saleId !== undefined ||
    !lines.some(line => line.p.service?.id === appointment.serviceId && line.p.service.active))
  const status=workOrder&&orderBilling(data,workOrder)
  const freight=delivery&&prepareFreight(data,delivery,network,today())
  const blocked=attaching||typeof freight==='string'
  const shipping=BigInt((!blocked&&freight?.charge)||'0')
  const netDue=status?.due==null?status?.due:status.due+shipping
  const invoiceOrder=workOrder&&shipping?{...workOrder,total:addExact(workOrder.total,shipping,workOrder.currency)??NaN}:workOrder
  const prepaid=!!status?.advanced
  const orderPlan=invoiceOrder&&method==='prazo'?orderTerms(invoiceOrder,plan,dueDate):undefined
  const orderDue = invoiceOrder && method === 'prazo' ? remaining(invoiceOrder, plan) : netDue
  const showDue = workOrder && (prepaid || (method==='prazo' && plan.now))
  const workOrderUnavailable = workOrderId !== undefined && (!workOrder || !!workOrder.noCharge || workOrder.status !== 'completed' ||
    status?.state!=='unbilled'||workOrder.customerId!==customerId || orderPlan===null || !!workOrder.saleId || workOrder.currency !== data.settings.currency || lines.length !== workOrder.items.length ||
    !customers.some(item => item.id === workOrder.customerId))
  const breakdown = saleBreakdown(lines, data.settings.currency)
  const total = !breakdown?null:shipping?addExact(breakdown.total,shipping,data.settings.currency):breakdown.total
  const formattedTotal = total === null ? '—' : money(total)
  const changedCart = !workOrderId && lines.length !== Object.keys(cart).length
  const overStock = changedCart || lines.some(l => (workOrder ? lines.filter(v=>v.p.key===l.p.key).reduce((s,v)=>s+v.qty,0) : l.qty)>l.p.stock)
  const itemCount = lines.reduce((s, l) => s + (l.p.byWeight ? 1 : l.qty), 0)
  // Linhas com quantidade digitada inválida (vazio/zero/negativo/científico/acima do estoque) bloqueiam a finalização.
  const invalidLines = lines.filter((l) => {
    const raw = drafts[l.p.key]
    return raw !== undefined && cartQuantityError(raw, l.p.stock, l.p.byWeight) !== null
  })
  const hasInvalidQty = invalidLines.length > 0

  const live = scopedSales.filter((s) => !s.canceledAt)
  const latestSale = live[0]
  // Vendas exibidas na lista (filtro opcional por cliente, vindo do perfil).
  const shownSales = salesFilter ? scopedSales.filter((s) => s.customerId === salesFilter.id) : scopedSales
  const day = today()
  const todaySales = live.filter((s) => s.date === day)
  const month = monthPeriod(0)
  const monthSales = live.filter((s) => inPeriod(s.date, month))
  const fx = reportingContext(data)
  const saleResult = (s: Sale) => {
    const order = data.workOrders.find(
      (o) => o.environment === network && o.saleId === s.id && (!s.workOrderId || s.workOrderId === o.id),
    )
    if(!order&&s.delivery&&s.currency&&!s.workOrderId){
      const result=saleDirect(data,s)
      return result===null?t('Resultado provisório','Provisional result'):formatMinorCurrency(result,s.currency)
    }
    if (!order)
      return s.workOrderId
        ? t('Em conferência', 'Under review')
        : s.cogsStatus
          ? t('CMV pendente', 'COGS pending')
          : originalMoney(s.total - s.cogs, fx.saleSource(s).currency ?? undefined)
    const c = servicePerformance(data, order).consolidated
    if (c.result === null) return t('Custo pendente', 'Cost pending')
    return (
      formatMinorCurrency(c.result, order.currency) + (c.complete ? '' : t(' · parcial', ' · provisional'))
    )
  }
  const monthly = kpis({...data,sales:monthSales,entries:[]},month)
  const monthTotal = monthly.revenue
  const monthProfit = monthly.grossProfit
  const ticket = monthSales.length > 0 ? monthTotal / monthSales.length : 0
  const saleCount = (n: number) => `${n} ${n === 1 ? t('venda', 'sale') : t('vendas', 'sales')}`

  const clearDraft = (id: string) =>
    setDrafts((d) => {
      if (!(id in d)) return d
      const { [id]: _drop, ...rest } = d
      return rest
    })

  const add = (id: string) => {
    const p = catalog.find((x) => x.key === id)
    if (workOrderId || !p) return
    if (p.byWeight) {
      setCart(c => id in c ? c : { ...c, [id]: 0 })
      setDrafts(d => id in cart ? d : { ...d, [id]: '' })
      return
    }
    clearDraft(id)
    setCart((c) => ({ ...c, [id]: Math.min(p.stock, (c[id] ?? 0) + 1) }))
  }
  const applyWeightLabel = () => {
    if (workOrderId || !labelFormat) return
    const label = parseWeightLabel(labelCode, labelFormat)
    if (!label) {
      setLabelError(t('Etiqueta inválida para o formato configurado.', 'Invalid label for the configured format.'))
      return
    }
    const matches = catalogProducts.filter(p => p.sku === label.sku)
    const product = matches[0]
    if (matches.length !== 1 || !product.byWeight || product.active === false) {
      setLabelError(t('O SKU deve identificar um único produto ativo vendido por peso.', 'The SKU must identify one active product sold by weight.'))
      return
    }
    if (weightQuantityError(String(label.kg), product.stock) !== null) {
      setLabelError(t('O peso excede o estoque disponível.', 'Weight exceeds available stock.'))
      return
    }
    clearDraft(product.key)
    setCart(c => ({ ...c, [product.key]: label.kg }))
    setCatalogTab('products')
    setLabelOpen(false)
  }

  const dec = (id: string) => {
    if (workOrderId) return
    clearDraft(id)
    setCart((c) => {
      const next = { ...c, [id]: (c[id] ?? 0) - 1 }
      if ((next[id] ?? 0) <= 0) delete next[id]
      return next
    })
  }

  const changeQty = (id: string, raw: string) => {
    const p = catalog.find((x) => x.key === id)
    if (workOrderId || !p) return
    setDrafts((d) => ({ ...d, [id]: raw }))
    // Só aplica ao carrinho valores VÁLIDOS; valores inválidos mantêm a última quantidade válida e bloqueiam a finalização.
    if (cartQuantityError(raw, p.stock, p.byWeight) === null) {
      const n = Number(raw.trim().replace(',', '.'))
      setCart((c) => ({ ...c, [id]: n }))
    }
  }

  // Perder o foco NÃO descarta uma edição inválida: o valor e a mensagem permanecem visíveis até correção
  // (digitar valor válido) ou cancelamento explícito (Escape reverte para a última quantidade válida).
  const qtyKeyDown = (id: string, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && cart[id] > 0) clearDraft(id)
    else if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
  }

  const qtyMessage = (err: QuantityError, byWeight = false): string => {
    switch (err) {
      case 'empty':
        return byWeight ? t('Informe o peso em kg.', 'Enter the weight in kg.') : t('Informe a quantidade.', 'Enter a quantity.')
      case 'zero':
        return t('A quantidade deve ser maior que zero.', 'Quantity must be greater than zero.')
      case 'over_stock':
        return t('Quantidade acima do estoque disponível.', 'Quantity exceeds available stock.')
      default:
        return byWeight ? t('Use até três casas decimais.', 'Use up to three decimal places.') : t('Quantidade inválida (use um número inteiro).', 'Invalid quantity (use a whole number).')
    }
  }

  const finish = async () => {
    if (blocked || lines.length === 0 || total === null || overStock || hasInvalidQty || appointmentUnavailable || workOrderUnavailable) return
    const collectRemainder=prepaid && method!=='prazo' && method!=='usdc'
    const input: SaleInput = {
      ...(delivery?{delivery}:{}),
      ...(orderPlan ? {terms:orderPlan} : prepaid && status?.advanced ? {terms:{expectedAdvance:String(status.advanced),
       ...(collectRemainder && netDue?{receipt:{date:today(),method,amountMinor:String(netDue),reference:'POS-'+workOrderId}}:{})}}:{}),
      appointmentId,
      workOrderId,
      customerId: customerId || undefined,
      method:collectRemainder||netDue===0n?'prazo':method,
      dueDate: method === 'prazo' ? dueDate : undefined,
      intentId,
      items: lines.map(({ p, qty, price }) => p.service
        ? { serviceId: p.id, qty, price }
        : { productId: p.id, qty, price }),
    }
    // Persist only the in-flight identity. A new cashier tab starts with its own identity.
    // Retrying after refresh reuses the original key while the receipt is outstanding.
    const awaiting = sessionStorage.getItem(receiptKey)
    if (awaiting) input.intentId = awaiting
    if (previousSale && previousSale.intentPayload !== saleIntent(input)) {
      toast.info(t('Confira a venda anterior no histórico.', 'Review the previous sale in history.'))
      return
    }
    sessionStorage.setItem(receiptKey,input.intentId!)
    setSaving(true)
    let result
    try {
      const pendingSale = recordSale(input)
      result = pendingSale instanceof Promise ? await pendingSale : pendingSale
    } finally { setSaving(false) }
    sessionStorage.removeItem(receiptKey)
    // Só limpa o carrinho e confirma após sucesso efetivo (sem falso sucesso).
    if (!result.ok) {if(workOrderId)toast.error(t('Confira o saldo e os lançamentos da ordem.', 'Review the balance and order entries.'));return}
    setPlan(emptyPlan())
    setPriceMode('retail')
    setCart({})
    setDrafts({})
    setCustomerId('')
    setAppointmentId(undefined)
    setDelivery(undefined);setWorkOrderId(undefined)
    setIntentId(crypto.randomUUID())
    if(netDue===0n || (orderPlan?.receipt&&netDue===BigInt(orderPlan.receipt.amountMinor)))toast.success(t('Venda registrada e saldo quitado.', 'Sale recorded and balance settled.'))
    else if (method === 'usdc' && result.accountId) {
      // Venda em USDC: a obrigação fica pendente até a Treasury confirmar o recebimento.
      toast.success(t('Venda registrada. Gere a cobrança USDC para receber.', 'Sale recorded. Generate the USDC payment request to get paid.'))
      setChargeAccount(result.accountId)
    } else if (method === 'prazo') {
      toast.success(t('Venda registrada como conta a receber.', 'Sale recorded as a receivable.'))
    } else {
      toast.success(t('Venda e recebimento administrativo registrados.', 'Sale and administrative receipt recorded.'))
    }
  }

  const cancel = async (id: string) => {
    if (window.confirm(t('Cancelar esta venda? O estoque volta e o valor é estornado no caixa.', 'Cancel this sale? Stock is restored and the amount is refunded in cash.'))) (await cancelSale(id))
  }

  const cancelButton = (id: string) => (
    <Button small variant="ghost" onClick={uiAction(() => cancel(id))}>
      <Undo2 size={14} /> {t('Cancelar', 'Cancel')}
    </Button>
  )
  const noteButton = (s: Sale) => (
    <button
      aria-label={t('Nota / PDF', 'Note / PDF')}
      onClick={() => openNote(saleNote(s, data.settings, paper))}
      className="flex size-9 items-center justify-center rounded-lg text-subtle hover:bg-fill/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60"
    >
      <FileText size={15} />
    </button>
  )
  const methodLabel = (m: PayMethod) => methods().find((x) => x.id === m)?.label

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageTop
        title={t('Vendas e PDV', 'Sales and POS')}
        subtitle={t('Registre vendas de produtos e serviços no balcão.', 'Record counter sales for products and services.')}
        actions={<div className="flex flex-wrap gap-2">
          {labelFormat && <Button variant="ghost" disabled={!!workOrderId} onClick={() => {
            setLabelCode('')
            setLabelError('')
            setLabelOpen(true)
          }}><ScanBarcode size={16} />{t('Ler etiqueta de peso', 'Scan weight label')}</Button>}
          <Button variant="ghost" onClick={() => setEquipmentOpen(true)}><Settings2 size={16} />{t('Equipamentos do PDV', 'POS equipment')}</Button>
        </div>}
      />
      {equipmentOpen && <PosEquipment paper={paper} onPaper={value => { setPaper(value); saveReceiptPaper(value) }} onClose={() => setEquipmentOpen(false)}
        baudRate={baudRate} onBaudRate={rate => {
          if (!saveScaleBaudRate(rate)) return false
          setBaudRate(rate)
          return true
        }}
        labelFormat={labelFormat} onLabelFormat={format => {
          if (!saveWeightLabelFormat(format)) return false
          setLabelFormat(format)
          return true
        }} />}
      {serialLine && baudRate !== null && <Modal open title={t('Capturar peso', 'Capture weight')}
        subtitle={serialLine.p.name} onClose={() => setSerialTarget(undefined)}>
        <SerialScaleCapture key={serialLine.p.key} baudRate={baudRate} stock={serialLine.p.stock} onApply={kg => {
          changeQty(serialLine.p.key, String(kg))
          setSerialTarget(undefined)
        }} />
      </Modal>}
      {scaleLine && <ScaleCapture product={scaleLine.p.name} stock={scaleLine.p.stock}
        price={scaleLine.price} currency={data.settings.currency} onClose={() => setScaleTarget(undefined)} />}
      {labelOpen && <Modal open title={t('Ler etiqueta de peso', 'Scan weight label')} onClose={() => setLabelOpen(false)}>
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); applyWeightLabel() }}>
          <Field label={t('Código da etiqueta', 'Label code')} hint={t(
            'Escaneie ou digite o código. Se o produto já estiver no carrinho, o peso dele será atualizado.',
            'Scan or enter the code. If the product is already in the cart, its weight will be updated.',
          )}>
            <input autoFocus className={inputCls} inputMode="numeric" value={labelCode} aria-invalid={!!labelError}
              onChange={event => { setLabelCode(event.target.value); setLabelError('') }}
              onFocus={event => event.currentTarget.select()} />
          </Field>
          {labelError && <p role="alert" className="text-sm text-bad">{labelError}</p>}
          <Button type="submit" disabled={!labelCode.trim()}>{t('Aplicar peso', 'Apply weight')}</Button>
        </form>
      </Modal>}

      <FxNotice lines={[...monthly.projections.revenue.lines,...monthly.projections.cogs.lines]} currency={data.settings.currency} />
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <KpiTile tone="ok" icon={<Coins size={20} />} label={t('Vendas de hoje', "Today's sales")} value={money(displayProjection(saleProjection(data,todaySales)))} sub={saleCount(todaySales.length)} />
        <KpiTile tone="violet" icon={<CalendarDays size={20} />} label={t('Vendas do mês', 'Sales this month')} value={money(monthTotal)} sub={saleCount(monthSales.length)} />
        <KpiTile tone="sky" icon={<Tag size={20} />} label={t('Ticket médio', 'Average ticket')} value={money(ticket)} sub={t('Média por venda no mês', 'Average per sale this month')} />
        <KpiTile tone="warn" icon={<BarChart3 size={20} />} label={t('Vendas menos CMV no mês', 'Monthly sales less COGS')} value={money(monthProfit)} valueTone={monthProfit < 0 ? 'bad' : undefined} sub={monthTotal > 0 ? `${((monthProfit / monthTotal) * 100).toFixed(1).replace('.', t(',', '.'))}% ${t('de margem', 'margin')}` : t('Sem vendas no mês', 'No sales this month')} />
      </div>

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <TCard className="p-4 sm:p-5">
          <PillTabs label={t('Catálogo', 'Catalog')} value={catalogTab} onChange={setCatalogTab} items={[
            { id: 'products', label: t('Produtos', 'Products') },
            { id: 'services', label: t('Serviços', 'Services') },
          ]} />
          {changedCart && <p role="alert" className="my-2 text-sm text-warn">{t('O catálogo mudou. Confira os preços.', 'Catalog changed. Review prices.')} <Button small variant="ghost" onClick={() => {
            setCart(c => Object.fromEntries(Object.entries(c).filter(([id]) => lines.some(l => l.p.key === id))))
            setAppointmentId(undefined)
          }}>{t('Remover itens indisponíveis','Remove unavailable items')}</Button></p>}
          {catalogTab === 'services' ? <div className="mt-4 space-y-3">
            {lines.length === 0 && <Button small variant="ghost" onClick={() => go('services')}>{t('Gerenciar catálogo', 'Manage catalog')}</Button>}
            {!catalogServices.some(service => service.active) && <Empty icon={<ShoppingCart size={22} />} title={t('Sem serviços disponíveis', 'No services available')} />}
            <ul className="divide-y divide-line">
              {catalogServices.filter(service => service.active).map(service => <li key={service.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-semibold">{service.name}</p>
                  <p className="text-sm text-subtle">{catalogPrice(service, data.settings.currency)}
                    {service.durationMinutes ? ' · ' + num(service.durationMinutes) + ' min' : ''}
                    {service.currency && service.currency !== data.settings.currency ? t(' · Moeda diferente do PDV', ' · Different POS currency') : ''}</p>
                </div>
                <div className="flex gap-2">
                  {flexible(service) ?
                    <Button small variant="subtle" disabled={!!workOrderId || !service.stock} onClick={() => {
                      if (Object.keys(cart).length) {
                        toast.info(t('Conclua ou limpe o carrinho antes de abrir uma ordem.', 'Finish or clear the cart before opening an order.'))
                        return
                      }
                      openProfileIntent({kind:'service-quote', serviceId:service.id, customerId})
                    }}>{t('Orçar serviço','Quote service')}</Button>
                  : <Button small disabled={!!workOrderId || !service.active || (cart[service.key] ?? 0) >= service.stock} onClick={() => add(service.key)}>{t('Adicionar ao carrinho', 'Add to cart')}</Button>}
                </div>
              </li>)}
            </ul>
          </div> : <div className="mt-4">
            <PanelTitle icon={<ShoppingCart size={18} />} title={t('Produtos', 'Products')} subtitle={t('Toque em um produto para adicionar ao carrinho', 'Tap a product to add it to the cart')} />
            <div className="mt-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 rounded-xl border border-line bg-fill/5 px-3 focus-within:ring-2 focus-within:ring-violet/50">
                <Search size={16} className="text-subtle" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('Buscar produto', 'Search product')}
                  aria-label={t('Buscar produto', 'Search product')}
                  className="min-h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle"
                />
              </div>
              {categories.length > 1 ? (
                <PillTabs
                  label={t('Categoria', 'Category')}
                  value={category}
                  onChange={setCategory}
                  items={[{ id: 'all', label: t('Todas', 'All') }, ...categories.map((c) => ({ id: c, label: c }))]}
                />
              ) : null}
            </div>
            <div className="mt-4">
              {products.length === 0 ? (
                <Empty icon={<ShoppingCart size={22} />} title={t('Sem produtos', 'No products')} text={t('Cadastre produtos no estoque para começar a vender.', 'Add products to inventory to start selling.')} />
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
                  {products.map((p) => {
                    const inCart = cart[p.key] ?? 0
                    const out = p.stock <= 0
                    const low = !out && p.stock <= p.minStock
                    return (
                      <button
                        key={p.id}
                        disabled={!!workOrderId || out || inCart >= p.stock || (p.byWeight && p.key in cart)}
                        onClick={() => add(p.key)}
                        className={`relative flex min-h-24 flex-col items-start justify-between rounded-2xl border bg-fill/5 p-3 text-left transition hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60 disabled:opacity-50 ${inCart > 0 ? 'border-violet/60 bg-violet/10' : 'border-line'}`}
                      >
                        {inCart > 0 ? <span className="absolute right-2 top-2 rounded-full bg-violet px-2 py-0.5 text-xs font-bold text-accent-ink">{p.byWeight ? formatWeight(inCart) + ' kg' : inCart}</span> : null}
                        <span className="pr-6 text-sm font-semibold leading-snug">{p.name}</span>
                        <span>
                          <span className="num block text-sm text-accent">{formatCurrency(p.unitPrice, data.settings.currency, 20)}{p.byWeight ? '/kg' : ''}</span>
                          <span className={`text-xs ${low ? 'text-warn' : 'text-subtle'}`}>{out ? t('Sem estoque', 'Out of stock') : t(`${p.byWeight ? formatWeight(p.stock) + ' kg' : num(p.stock)} em estoque`, `${p.byWeight ? formatWeight(p.stock) + ' kg' : num(p.stock)} in stock`)}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>}
        </TCard>

        <TCard id="pos-cart" tint="violet" className="h-fit scroll-mt-20 p-4 sm:p-5 lg:sticky lg:top-24">
          <PanelTitle
            icon={<ShoppingCart size={18} />}
            title={t('Carrinho', 'Cart')}
            subtitle={itemCount > 0 ? `${itemCount} ${itemCount === 1 ? t('item', 'item') : t('itens', 'items')}` : undefined}
          />
          {lines.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{t('Adicione um produto ou serviço.', 'Add a product or service.')}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {lines.map((l, index) => {
                const err = drafts[l.p.key] !== undefined ? cartQuantityError(drafts[l.p.key], l.p.stock, l.p.byWeight) : null
                return (
                  <li key={workOrder?.items[index]?.use?.id??l.p.key} className="rounded-xl bg-fill/5 p-2">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">{l.p.name}</div>
                        {workOrder&&workOrder.items[index]&&<LinePurpose item={workOrder.items[index]} items={workOrder.items}/>}
                        <div className="num text-xs text-subtle">
                          {workOrder?.items[index]?.discount ? t('Desconto', 'Discount') + ' ' + formatCurrency(workOrder.items[index].discount ?? 0, workOrder.currency) + ' · ' : ''}
                          {formatCurrency(l.price, data.settings.currency, 20)} {l.p.byWeight ? '/kg' : t('cada', 'each')} · {breakdown ? formatMinorCurrency(breakdown.subtotals[index], data.settings.currency) : '—'}
                        </div>
                      </div>
                      {!l.p.byWeight && <button aria-label={t('Diminuir', 'Decrease')} disabled={!!workOrderId} onClick={() => dec(l.p.key)} className="flex size-9 items-center justify-center rounded-lg border border-line hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
                        <Minus size={14} />
                      </button>}
                      <input
                        readOnly={!!workOrderId}
                        value={drafts[l.p.key] ?? (l.p.byWeight ? l.qty.toLocaleString(locale(), { useGrouping: false, minimumFractionDigits: 3 }) : String(l.qty))}
                        onChange={(e) => changeQty(l.p.key, e.target.value)}
                        onKeyDown={(e) => qtyKeyDown(l.p.key, e)}
                        onFocus={(e) => e.target.select()}
                        inputMode={l.p.byWeight ? 'decimal' : 'numeric'}
                        autoFocus={l.p.byWeight && l.qty === 0}
                        placeholder={l.p.byWeight ? t('0,000', '0.000') : undefined}
                        aria-label={l.p.byWeight ? t(`Peso de ${l.p.name} (kg)`, `Weight of ${l.p.name} (kg)`) : t(`Quantidade de ${l.p.name}`, `Quantity of ${l.p.name}`)}
                        aria-invalid={err !== null}
                        className={`num h-9 w-16 rounded-lg border bg-transparent text-center text-sm font-semibold outline-none focus:ring-2 focus:ring-violet/60 ${err ? 'border-bad text-bad' : 'border-line'}`}
                      />
                      {l.p.byWeight && <span className="text-xs text-subtle">kg</span>}
                      {!l.p.byWeight && <button aria-label={t('Aumentar', 'Increase')} onClick={() => add(l.p.key)} disabled={!!workOrderId || l.qty >= l.p.stock} className="flex size-9 items-center justify-center rounded-lg border border-line hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60 disabled:opacity-40">
                        <Plus size={14} />
                      </button>}
                      <button aria-label={t('Remover', 'Remove')} disabled={!!workOrderId} onClick={() => {
                        clearDraft(l.p.key)
                        setCart(c => Object.fromEntries(Object.entries(c).filter(([k]) => k !== l.p.key)))
                      }} className="flex size-9 items-center justify-center rounded-lg text-bad hover:bg-bad/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60">
                        <Trash2 size={14} />
                      </button>
                    </div>
                    {l.p.byWeight && !workOrderId && baudRate !== null && <Button small variant="ghost" className="mt-2"
                      onClick={() => setSerialTarget(l.p.key)}>{t('Capturar peso', 'Capture weight')}</Button>}
                    {l.p.byWeight && !workOrderId && <Button small variant="ghost" className="mt-2"
                      onClick={() => setScaleTarget(l.p.key)}>{t('Simular balança', 'Simulate scale')}</Button>}
                    {l.p.service && <p className="mt-1.5 text-xs text-subtle">{(l.p.service.active || workOrderId) ? t('Serviço', 'Service') : t('Serviço indisponível. Remova do carrinho para continuar.', 'Service unavailable. Remove it from the cart to continue.')}</p>}
                    {l.p.retailFallback && <p className="mt-1.5 text-xs text-warn">{t('Sem preço de atacado · usando varejo', 'No wholesale price · using retail')}</p>}
                    {err ? <p className="mt-1.5 text-xs text-bad">{qtyMessage(err, l.p.byWeight)}</p> : null}
                  </li>
                )
              })}
            </ul>
          )}

          <div className="mt-4 space-y-3">
            {workOrderId && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="min-w-0"><Badge tone="accent">{t('Valores do orçamento aprovado', 'Approved quote prices')}</Badge>
              {workOrder&&status&&<><p className="mt-2 break-words font-semibold">OS-{workOrder.id.slice(-8)} · {workOrder.customerName}</p><p className="text-xs text-muted">{billingLabel(status.state)} · {t('Saldo', 'Balance')} {netDue==null?'—':formatMinorCurrency(netDue,workOrder.currency)}</p></>}
              </div>
              <Button small variant="ghost" onClick={() => go('work-orders')}>{t('Voltar às ordens', 'Back to work orders')}</Button>
            </div>}
            {appointmentId && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <Badge tone="accent">{appointment?.serviceName ?? t('Atendimento indisponível', 'Appointment unavailable')}</Badge>
              <Button small variant="ghost" onClick={() => {
                setAppointmentId(undefined)
                setDelivery(undefined)
                setCart({})
                setDrafts({})
                setCustomerId('')
                setIntentId(crypto.randomUUID())
                go('agenda')
              }}>{t('Voltar à agenda', 'Back to appointments')}</Button>
            </div>}
            {!workOrderId && <div>
              <span className="label mb-1.5 block">{t('Preço de venda', 'Sale price')}</span>
              <PillTabs label={t('Preço de venda', 'Sale price')} value={priceMode} onChange={setPriceMode} items={[
                { id: 'retail', label: t('Varejo', 'Retail') },
                { id: 'wholesale', label: t('Atacado', 'Wholesale') },
              ]} />
            </div>}
            <Field label={t('Cliente', 'Customer')}>
              <select className={inputCls} disabled={appointmentId !== undefined || workOrderId !== undefined} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">{t('Consumidor final', 'Walk-in customer')}</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <span className="label mb-1.5 block">{t('Pagamento', 'Payment')}</span>
              <PillTabs label={t('Pagamento', 'Payment')} value={method} onChange={setMethod} items={methods()} />
            </div>
            <FreightFields loading={setAttaching} value={delivery} change={setDelivery} review={freight}/>
            {method==='prazo'&&invoiceOrder?<BillingFields order={invoiceOrder} plan={plan} change={setPlan} due={dueDate} setDue={setDueDate}/>:method === 'prazo' ? (
              <Field label={t('Vencimento', 'Due date')}>
                <DateField value={dueDate} onChange={setDueDate} />
              </Field>
            ) : null}
          </div>

          {workOrder && <div className="mt-3"><QuoteBreakdown order={workOrder} showNet={false}/></div>}
          <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
            <span className="text-sm text-muted">{shipping>0n?t('Total com frete','Total with delivery'):workOrder?t('Orçamento aprovado','Approved net quotation'):'Total'}</span>
            <span className="display num text-2xl font-semibold">{formattedTotal}</span>
          </div>
          {showDue && <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-base font-semibold text-sky"><span>{t('Saldo a receber','Balance due')}</span><span className="num">{orderDue==null?'—':formatMinorCurrency(orderDue,workOrder.currency)}</span></div>}
          {total === null && <p className="mt-2 text-xs text-bad">{t('Valor não representável na moeda da venda.', 'Amount cannot be represented in the sale currency.')}</p>}
          {appointmentUnavailable && <p className="mt-2 text-xs text-bad">{t('Inclua o serviço do atendimento ou volte à agenda.', 'Include the scheduled service or return to appointments.')}</p>}
          {workOrderId && overStock && <p className="mt-2 text-xs text-bad">{t('Estoque insuficiente para as peças da ordem.', 'Insufficient stock for the work order parts.')}</p>}
          {workOrderUnavailable && <p className="mt-2 text-xs text-bad">{t('Confira a situação da ordem, os itens, o cliente e a moeda.', 'Check the work order status, items, customer, and currency.')}</p>}
          {previousSale && !saving && <p role="status">{t('Venda registrada','Sale recorded')} · {previousSale.id}
            <Button small variant="ghost" onClick={()=>{sessionStorage.removeItem(receiptKey);setIntentId(crypto.randomUUID())}}>{t('Confirmar leitura','Acknowledge receipt')}</Button></p>}
          <Button className="mt-3 w-full" disabled={blocked || saving || workOrderUnavailable || appointmentUnavailable || lines.length === 0 || total === null || overStock || hasInvalidQty || (method === 'prazo' && !isValidIso(dueDate))} onClick={uiAction(finish)}>
            <Check size={16} /> {netDue===0n?t('Faturar e aplicar sinal','Invoice and apply deposit'):orderPlan?.receipt&&orderDue===0n?t('Faturar e registrar recebimento','Invoice and record receipt'):method === 'usdc' ? t('Gerar cobrança USDC', 'Generate USDC charge') : method === 'prazo' ? t('Registrar venda a prazo', 'Record credit sale') : t('Registrar e confirmar pagamento', 'Record and confirm payment')}
          </Button>
        </TCard>
      </div>

      {latestSale && <TCard className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <PanelTitle icon={<Receipt size={18} />} title={t('Última venda', 'Last sale')}
          subtitle={fmtDate(latestSale.date) + ' · ' + money(latestSale.total)} />
        <Button variant="ghost" onClick={() => openNote(saleNote(latestSale, data.settings, paper))}>
          <Printer size={16} />{t('Imprimir comprovante', 'Print receipt')} · {paperLabel(paper)}
        </Button>
      </TCard>}

      <TCard className="overflow-hidden">
        <div className="border-b border-line p-4 sm:px-5">
          <PanelTitle icon={<Receipt size={18} />} title={t('Vendas recentes', 'Recent sales')} subtitle={`${shownSales.length} ${shownSales.length === 1 ? t('venda registrada', 'recorded sale') : t('vendas registradas', 'recorded sales')}`} />
          {salesFilter ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Badge tone="accent">{t('Cliente', 'Customer')}: {salesFilter.name}</Badge>
              <Button small variant="ghost" onClick={() => setSalesFilter(null)}>
                <X size={14} /> {t('Limpar filtro', 'Clear filter')}
              </Button>
            </div>
          ) : null}
        </div>
        {shownSales.length === 0 ? (
          <Empty icon={<Receipt size={22} />} title={t('Nenhuma venda ainda', 'No sales yet')} />
        ) : (
          <>
            <div className="hidden md:block">
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>{t('Data', 'Date')}</th>
                    <th className={th}>{t('Cliente', 'Customer')}</th>
                    <th className={th}>{t('Itens', 'Items')}</th>
                    <th className={th}>{t('Pagamento', 'Payment')}</th>
                    <th className={`${th} text-right`}>Total</th>
                    <th className={`${th} text-right`}>{t('Lucro bruto', 'Gross profit')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {shownSales.slice(0, limit).map((s) => (
                    <tr key={s.id} className={`transition hover:bg-fill/5 ${s.canceledAt ? 'opacity-60' : ''}`}>
                      <td className={td}>{fmtDate(s.date)}</td>
                      <td className={td}>{s.customerName}</td>
                      <td className={`${td} max-w-[260px]`}><p className="truncate">{s.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}</p><SaleDisclosure sale={s}/></td>
                      <td className={td}>
                        <Badge tone={s.method === 'prazo' ? 'warn' : 'neutral'}>{methodLabel(s.method)}</Badge>
                      </td>
                      <td className={`${td} num text-right font-semibold`}>{originalMoney(s.total,fx.saleSource(s).currency ?? undefined)}</td>
                      <td className={`${td} num text-right text-ok`}>{s.canceledAt ? '-' : saleResult(s)}</td>
                      <td className={`${td} text-right`}>
                        <div className="flex items-center justify-end gap-1">
                          {noteButton(s)}
                          {s.canceledAt ? <Badge tone="bad">{t('Cancelada', 'Canceled')}</Badge> : cancelButton(s.id)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </div>

            <ul className="divide-y divide-line md:hidden">
              {shownSales.slice(0, limit).map((s) => (
                <li key={s.id} className={`space-y-2 p-4 ${s.canceledAt ? 'opacity-60' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{s.customerName}</p>
                      <p className="text-xs text-subtle">{fmtDate(s.date)}</p>
                    </div>
                    <div className="num shrink-0 whitespace-nowrap text-sm font-semibold">{originalMoney(s.total,fx.saleSource(s).currency ?? undefined)}</div>
                  </div>
                  <p className="text-xs text-muted">{s.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}</p><SaleDisclosure sale={s}/>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <Badge tone={s.method === 'prazo' ? 'warn' : 'neutral'}>{methodLabel(s.method)}</Badge>
                      {s.canceledAt ? null : <span className="num text-xs text-ok">{saleResult(s)}</span>}
                    </span>
                    <span className="flex items-center gap-1">
                      {noteButton(s)}
                      {s.canceledAt ? <Badge tone="bad">{t('Cancelada', 'Canceled')}</Badge> : cancelButton(s.id)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {shownSales.length > limit ? (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" small onClick={() => setLimit((l) => l + 30)}>
              {t('Ver mais vendas', 'Show more sales')}
            </Button>
          </div>
        ) : null}
      </TCard>

      {itemCount > 0 ? (
        <div className="fixed inset-x-3 bottom-3 z-30 lg:hidden">
          <button
            onClick={() => document.getElementById('pos-cart')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-violet/50 bg-panel px-4 text-sm font-semibold shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet/60"
          >
            <span className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-violet" /> {itemCount} {itemCount === 1 ? t('item', 'item') : t('itens', 'items')}
            </span>
            <span className="num">{showDue?t('Saldo','Balance')+' · '+(orderDue==null?'—':formatMinorCurrency(orderDue,workOrder.currency)):formattedTotal}</span>
          </button>
        </div>
      ) : null}

      {chargeAccount !== null ? <ChargeModal open accountId={chargeAccount} onClose={() => setChargeAccount(null)} /> : null}
    </div>
  )
}
