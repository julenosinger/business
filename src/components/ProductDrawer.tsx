import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Boxes, ChevronRight, FileText, X } from 'lucide-react'
import { inputCls, Badge } from './ui'
import { t } from '@/lib/i18n'
import { fmtDate, formatCurrency, formatMinorCurrency, marginPercent, num } from '@/lib/format'
import { isCurrency } from '@/lib/accounting/money'
import { productDetails, type ProductReport } from '@/lib/product-details'
import type { AppData, CurrencyCode, Product } from '@/lib/types'

const sections = () => ({
  overview: t('Resumo', 'Overview'), moves: t('Movimentos', 'Movements'), costs: t('Aquisições', 'Acquisitions'),
  prices: t('Preços', 'Pricing'), results: t('Resultados', 'Results'), sources: t('Documentos', 'Documents'),
})
export type StockSection = keyof ReturnType<typeof sections>
type Target = { product: Product; section: StockSection }
const unknown = () => t('Não documentado', 'Not documented')
const missing = () => t('Referência de origem ausente', 'Source reference missing')
const day = (s?: string) => s ? fmtDate(s.slice(0,10)) : unknown()
const qty = (n: number | null) => n !== null && Number.isFinite(n) ? num(n,6) : '—'
const amount = (n: number | undefined, c?: CurrencyCode | null, precise = false) =>
  n !== undefined && Number.isFinite(n) && isCurrency(c) ? formatCurrency(n,c,precise ? 6 : undefined) : unknown()
const recorded = (n: bigint | null, c?: CurrencyCode | null) => n !== null && isCurrency(c) ? formatMinorCurrency(n,c) : unknown()
const margin = (n: number | null) => n === null ? '—' : marginPercent(n)
const focus = 'rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel'
const link = focus + ' inline-flex min-h-9 max-w-full items-center gap-1 text-left font-semibold text-sky underline-offset-4 hover:underline'
const tile = 'rounded-xl border border-line bg-fill/[0.025] p-3'
const refKey = (kind: string, id: string) => kind + '/' + id

export function ProductLink({product, section, show, children}: Target & {show: (target: Target) => void; children: ReactNode}) {
  return <button type="button" aria-haspopup="dialog" data-stock-field={section}
    aria-label={product.name + ' · ' + sections()[section]}
    className={focus + ' min-h-9 max-w-full truncate align-middle text-inherit decoration-dotted underline-offset-4 hover:text-sky hover:underline ' +
      (section === 'overview' ? 'text-left font-semibold text-sky' : 'text-right')}
    onClick={event => { event.stopPropagation(); show({product,section}) }}>{children}</button>
}

function Facts({items}: {items: [string, ReactNode][]}) {
  return <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
    {items.map(([label,value]) => <div key={label} className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num mt-0.5 font-semibold text-ink">{value || (value === 0 ? 0 : unknown())}</dd>
    </div>)}
  </dl>
}

type Go = (section: StockSection, target?: string) => void
type View = {report: ProductReport; product: Product; currency: CurrencyCode; go: Go}

function Prices({product: p, report: r, currency}: View) {
  return <section className={tile}>
    <Facts items={[
      [t('Preço de venda','Retail price'),amount(p.price,currency)],
      [t('Preço de atacado','Wholesale price'),amount(p.wholesalePrice,currency)],
      [t('Custo médio atual','Current average cost'),amount(p.cost,r.currency,true)],
      [t('Margem teórica','Theoretical margin'),margin(r.margin)],
    ]}/>
    <p className="mt-3 text-xs text-muted">{r.margin === null
      ? t('Para comparar, informe um preço positivo e documente o custo na moeda da venda.', 'Comparison requires a positive price and a documented cost in the sale currency.')
      : t('A margem compara o varejo com a média atual. Descontos, despesas e serviços ficam de fora.', 'Margin compares retail with the current average. Discounts, expenses and services are excluded.')}</p>
  </section>
}

function Overview(props: View) {
  const { product:p, report:r, go } = props
  return <>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className={tile+' '+focus+' text-left hover:bg-fill/5'} onClick={()=>go('moves')}>
        <span className="flex items-center justify-between text-xs text-muted">{t('Saldo atual','On hand')}<ChevronRight size={16}/></span>
        <strong className="num mt-1 block text-xl">{qty(p.stock)} {p.unit}</strong>
        <span className="text-xs text-muted">{t('Mínimo','Minimum')} {qty(p.minStock)}</span>
      </button>
      <button type="button" className={tile+' '+focus+' text-left hover:bg-fill/5'} onClick={()=>go('costs')}>
        <span className="flex items-center justify-between text-xs text-muted">{t('Valor em estoque','Inventory value')}<ChevronRight size={16}/></span>
        <strong className="num mt-1 block text-base">{recorded(r.value,r.currency)}</strong>
        <span className="text-xs text-muted">{t('Pelo custo médio','At average cost')}</span>
      </button>
    </div>
    <section className={tile}>
      <Facts items={[[t('Entradas','Stock in'),qty(r.summary.incoming)],[t('Saídas','Stock out'),qty(r.summary.outgoing)]]}/>
      <Reconciliation report={r}/>
    </section>
    <Prices {...props}/>
    <section className={tile}>
      <Facts items={[
        ['SKU',p.sku],[t('Código de barras','Barcode'),p.barcode],[t('Categoria','Category'),p.category],
        [t('Marca','Brand'),p.brand],[t('Fornecedor principal','Primary supplier'),r.supplier?.name],
        [t('Unidade de medida','Unit of measure'),p.unit],[t('Localização','Location'),p.location],
        [t('Situação','Status'),p.active === false ? t('Inativo','Inactive') : t('Ativo','Active')],
      ]}/>
    </section>
  </>
}

function Reconciliation({report:r}: {report:ProductReport}) {
  return <div className="mt-2 space-y-1 text-xs">
    {r.summary.adjustments > 0 && <p>{t('Ajustes de saldo','Absolute adjustments')} · {r.summary.adjustments}</p>}
    {r.summary.reconciled
      ? <p className="text-ok">{t('Saldo conferido com os movimentos.', 'Balance matches the movements.')}</p>
      : <p className="text-warn">{t('Histórico insuficiente ou divergente. O saldo atual foi preservado.', 'History is incomplete or inconsistent. The current balance is unchanged.')}</p>}
    {r.rows.some(x => x.move.openingOrigin === 'unclassified') &&
      <p className="text-warn">{t('Há uma entrada inicial com origem não classificada.', 'An opening receipt has an unclassified origin.')}</p>}
  </div>
}

type Row = ProductReport['rows'][number]
function RowLinks({row,go}: {row:Row;go:Go}) {
  const refs = [['purchase',row.purchase],['receipt',row.receipt],['sale',row.sale],['order',row.order]] as const
  return <div className="flex flex-wrap gap-x-3">{refs.map(([kind,doc])=>doc &&
    <button type="button" className={link} key={kind} onClick={()=>go('sources',refKey(kind,doc.id))}>{doc.id}<ChevronRight size={13}/></button>)}</div>
}

function source(row: Row) {
  if (row.purchase) return t('Compras','Purchases')
  if (row.order) return t('Ordem de serviço','Work order')
  if (row.sale) return t('Vendas','Sales')
  const m = row.move
  if (m.openingOrigin === 'opening') return t('Estoque inicial','Opening inventory')
  if (m.openingOrigin === 'unclassified') return t('Origem não classificada','Unclassified origin')
  if (m.purchaseId || m.saleId || m.receiptId || m.workOrderId) return missing()
  return t('Origem não classificada','Unclassified origin')
}

function Movements({report:r,go}: View) {
  const [kind, setKind] = useState('')
  const [from,setFrom] = useState('')
  const [to,setTo] = useState('')
  const labels = {in:t('Entrada','Stock in'),out:t('Saída','Stock out'),adjust:t('Ajuste','Adjustment')}
  const visible = r.rows.filter(({move:m})=>(!kind || m.kind===kind) && (!from || m.date>=from) && (!to || m.date<=to))
  return <>
    <section className={tile}>
      <Facts items={[[t('Entradas no histórico','Total in'),qty(r.summary.incoming)],[t('Saídas no histórico','Total out'),qty(r.summary.outgoing)]]}/>
      <Reconciliation report={r}/>
    </section>
    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
      <label className="col-span-2 sm:col-span-1">{t('Tipo','Type')}
        <select className={inputCls} value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="">{t('Todos','All')}</option>
          {Object.entries(labels).map(([k,label])=><option value={k} key={k}>{label}</option>)}
        </select>
      </label>
      <label className="min-w-0">{t('De','From')}<input className={inputCls+' min-w-0'} type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label className="min-w-0">{t('Até','To')}<input className={inputCls+' min-w-0'} type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
    </div>
    <div className="flex items-center justify-between gap-3 text-xs text-muted">
      <span aria-live="polite">{visible.length} / {r.rows.length} · {t('Últimos lançamentos primeiro','Latest postings first')}</span>
      {(kind || from || to) && <button type="button" className={link} onClick={()=>{setKind('');setFrom('');setTo('')}}>{t('Limpar','Clear')}</button>}
    </div>
    {from && to && from>to ? <p role="alert">{t('Confira o intervalo de datas.','Check the date range.')}</p> :
      !visible.length && <p>{t('Nenhum movimento encontrado.', 'No matching movements.')}</p>}
    {visible.map((row,i)=>{
      const {move:m,balance} = row
      const Icon = m.kind==='in' ? ArrowDownToLine : m.kind==='out' ? ArrowUpFromLine : Boxes
      return <article data-stock-move={m.kind} key={m.id+'-'+i} className={tile}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold"><Icon size={16}/>{labels[m.kind]}</span>
          <span className="text-xs text-muted">{day(m.date)}</span>
        </div>
        <div className="mt-2 flex justify-between gap-3">
          <strong className={m.kind==='in'?'text-ok':m.kind==='out'?'text-warn':'text-ink'}>{m.kind==='in'?'+':m.kind==='out'?'−':'= '}{qty(m.qty)}</strong>
          <span>{t('Saldo','Balance')} <strong>{qty(balance)}</strong></span>
        </div>
        <p className="mt-1 text-xs text-muted">{source(row)} · {m.id}</p>
        {m.openingDocument && <p>{t('Documento','Document')} · {m.openingDocument}</p>}
        {m.note && <p className="mt-1 text-xs text-muted">{m.note}</p>}
        <RowLinks row={row} go={go}/>
      </article>
    })}
  </>
}

function Costs({report:r, product:p, go}: View) {
  const posted = r.rows.filter(row=>row.move.kind==='in' && row.purchase)
  return <>
    <section className={tile}>
      <Facts items={[
        [t('Média ponderada atual','Moving average today'),amount(p.cost,r.currency,true)],
        [t('Saldo valorizado','Inventory value'),recorded(r.value,r.currency)],
      ]}/>
      <p className="mt-2 text-xs text-muted">{t(
        'O custo do lote inclui o frete incorporado. A média combina o valor do estoque anterior com o do lote recebido e divide pela nova quantidade.',
        'Lot cost includes capitalized freight. The average divides the previous inventory value plus the received cost by the new quantity.')}</p>
    </section>
    {!posted.length && <p>{t('Sem entrada vinculada a uma compra.', 'No stock receipts linked to purchases.')}</p>}
    {posted.map((row,i)=>{
      const {lot,receipt} = row
      return <article className={tile} key={row.move.id+i}>
        <div className="flex items-center justify-between gap-2">
          <strong>{day(row.move.date)} · {qty(row.move.qty)} {p.unit}</strong>
          {lot && <Badge tone="neutral">{lot.currency}</Badge>}
        </div>
        <RowLinks row={row} go={go}/>
        {lot ? <Facts items={[
          [t('Mercadorias','Goods'),recorded(lot.goods,lot.currency)],
          [t('Frete incorporado','Capitalized freight'),recorded(lot.capitalized,lot.currency)],
          [t('Total do lote','Lot total'),recorded(lot.total,lot.currency)],
          [t('Custo por unidade do lote','Lot unit cost'),amount(lot.unit,lot.currency,true)],
          [t('Média após a entrada','Average after receipt'),row.average === null ? unknown() : amount(row.average,r.currency,true)],
          [t('Saldo após a entrada','Stock after receipt'),qty(row.balance)],
        ]}/> : <p className="text-warn">{t('Custo do lote sem evidência suficiente.', 'Insufficient evidence for lot cost.')}</p>}
        {receipt && <button type="button" className={link} onClick={()=>go('sources', refKey('shipment',receipt.shipmentId))}>
          {t('Remessa','Shipment')} · {receipt.shipmentId}</button>}
      </article>
    })}
    <h3 className="font-semibold">{t('Pedidos de compra','Purchase orders')}</h3>
    {!r.purchases.length && <p>{unknown()}</p>}
    {r.purchases.map(b=><section key={b.doc.id} className={tile}>
      <button type="button" className={link} onClick={()=>go('sources',refKey('purchase',b.doc.id))}>{b.doc.id} · {day(b.doc.date)}<ChevronRight size={14}/></button>
      <p>{b.doc.supplierName || unknown()}</p>
      {b.items.map((line,i)=><p key={i}>{qty(line.qty)} {p.unit} × {amount(line.cost,b.doc.currency,true)}</p>)}
      {!b.doc.stockPosted && <p className="text-warn">{t('Aguardando entrada','Awaiting stock receipt')}</p>}
    </section>)}
  </>
}

function Results({report:r,product:p,currency,go}: View) {
  return <>
    <section className={tile}>
      <Facts items={[[t('Margem teórica hoje','Theoretical margin today'),margin(r.margin)],
        [t('Varejo atual','Current retail'),amount(p.price,currency)]]}/>
      <p className="mt-2 text-xs text-muted">{t(
        'O resultado por item usa a receita após descontos e o CMV histórico conciliado. Serviços e frete de entrega ficam separados.',
        'Item results use revenue after discounts and reconciled historical COGS. Service fees and delivery charges are separate.')}</p>
    </section>
    {!r.transactions.length && <p>{t('Sem vendas deste produto.', 'No sales of this product.')}</p>}
    {r.transactions.map(({doc:s,lines,order})=><article key={s.id} className={tile}>
      <button type="button" className={link} onClick={()=>go('sources',refKey('sale',s.id))}>{day(s.date)} · {s.id}<ChevronRight size={14}/></button>
      {s.canceledAt && <p className="text-warn">{t('Venda cancelada','Canceled sale')} · {day(s.canceledAt)}</p>}
      {lines.map(({item,index,cogs,gross,revenue,bundled})=><div className="border-t border-line py-2" key={index}>
        <p className="mb-2 font-medium">{qty(item.qty)} {item.quantityUnit ?? p.unit} × {amount(item.price,s.currency,true)}</p>
        {bundled && <p className="mb-2 text-xs text-muted">{t('Incluído no serviço. Consulte o resultado da OS.', 'Included in the service. See the work order result.')}</p>}
        <Facts items={[
          [t('Receita do item','Item revenue'),recorded(revenue,s.currency)],
          [t('CMV histórico','Historical COGS'),cogs !== null ? recorded(cogs,s.currency) : t('Custo histórico indisponível','Historical cost unavailable')],
          [t('Resultado bruto','Gross result'),s.canceledAt || bundled ? '—' : gross === null ? t('Em revisão','Under review') : recorded(gross,s.currency)],
          [t('Desconto','Discount'),amount(item.discount,s.currency)],
        ]}/>
      </div>)}
      {order && <button type="button" className={link} onClick={()=>go('sources',refKey('order',order.id))}>{t('Ordem de serviço','Work order')} · {order.id}</button>}
    </article>)}
  </>
}

function Proof({kind,id,label,children}: {kind:string;id:string;label:string;children:ReactNode}) {
  return <details data-document={refKey(kind,id)} className={tile}>
    <summary className={focus+' cursor-pointer py-1 font-semibold text-sky'}>{label} · {id}</summary>
    <div className="mt-2 space-y-1 text-sm">{children}</div>
  </details>
}

function Documents({report:r}: View) {
  const entries = r.purchases.length + r.transactions.length + r.orders.length + r.events.length + r.receipts.length + r.shipments.length
  if (!entries) return <p>{missing()}</p>
  return <>
    <p className="text-xs text-muted">{t('Abra uma referência para conferir o documento. Os totais são do documento completo.',
      'Expand a reference to review the record. Totals refer to the full document.')}</p>
    {r.purchases.map(({doc,trace,items})=><Proof key={doc.id} id={doc.id} kind="purchase" label={t('Compra','Purchase')}>
      <p>{day(doc.date)} · {doc.supplierName} · {amount(doc.total,doc.currency)}</p>
      {items.map((i,k)=><p key={k}>{i.name} · {qty(i.qty)} × {amount(i.cost,doc.currency,true)}</p>)}
      <p>{t('Documento','Document')} · {trace?.account?.documentNumber || unknown()}</p>
      {doc.inbound?.terms?.reference && <p>{t('Frete','Freight')} · {doc.inbound.terms.reference}</p>}
    </Proof>)}
    {r.receipts.map(doc=><Proof key={doc.id} id={doc.id} kind="receipt" label={t('Recebimento','Receipt')}>
      <p>{doc.purchaseId} · {doc.shipmentId}</p>
      <p>{day(doc.receivedAt)} · {doc.receivedBy || unknown()}</p>
      <p>{doc.stockMode==='posted' ? t('Entrada no recebimento','Posted at receipt') : t('Já contabilizado na compra','Already counted at purchase')}</p>
      {doc.lines.map((i,k)=><p key={k}>{i.name} · {t('Aceito','Accepted')} {qty(i.acceptedQty)} / {qty(i.expectedQty)}</p>)}
    </Proof>)}
    {r.shipments.map(doc=><Proof key={doc.id} id={doc.id} kind="shipment" label={t('Remessa','Shipment')}>
      <p>{doc.orderRef?.id} · {doc.carrier || unknown()}</p>
      <p>{t('Rastreio','Tracking')} · {doc.trackingNumber || unknown()}</p>
      {doc.deliveredAt && <p>{t('Entrega','Delivered')} · {day(doc.deliveredAt)}</p>}
      {doc.documents?.map(item=><p key={item.id}>{item.reference} · {day(item.addedAt)}</p>)}
    </Proof>)}
    {r.transactions.map(({doc,order})=><Proof key={doc.id} id={doc.id} kind="sale" label={t('Venda','Sale')}>
      <p>{day(doc.date)} · {amount(doc.total,doc.currency)}</p>
      {doc.canceledAt && <p>{t('Cancelada','Canceled')} · {day(doc.canceledAt)}</p>}
      {doc.items.map((i,k)=><p key={k}>{i.name} · {qty(i.qty)} × {amount(i.price,doc.currency,true)}</p>)}
      {order && <p>{t('OS','Work order')} · {order.id}</p>}
    </Proof>)}
    {r.orders.map(doc=><Proof key={doc.id} id={doc.id} kind="order" label={t('Ordem de serviço','Work order')}>
      <p>{day(doc.date)} · {doc.description} · {amount(doc.total,doc.currency)}</p>
      {doc.items.map((i,k)=><p key={k}>{i.name} · {qty(i.qty)} × {amount(i.price,doc.currency,true)}</p>)}
    </Proof>)}
    {r.events.map(e=><Proof key={e.id} id={e.id} kind="event" label={t('Evento contábil','Accounting event')}>
      <p>{day(e.accountingDate)} · {e.type} · {e.source.recordId}</p>
      <p>{t('Autor','Actor')} · {e.actor?.id || unknown()}</p>
      <p>{t('Registro','Record')} · {e.createdAt || unknown()}</p>
      {r.journal.find(j=>j.eventId===e.id)?.id || missing()}
    </Proof>)}
    {r.journal.map(j=><Proof key={j.id} id={j.id} kind="journal" label={t('Lançamento contábil','Journal entry')}>
      <p>{day(j.accountingDate)} · {j.memo}</p>
      <p>{t('Evento','Event')} · {j.eventId}</p>
      <p>{t('Registrado por','Posted by')} · {j.postedBy?.id || unknown()}</p>
      {j.lines.map((line,k)=><p className="num" key={k}>{line.accountCode} · {line.side==='debit'?t('Débito','Debit'):t('Crédito','Credit')} · {
        /^\d+$/.test(line.amountMinor) ? recorded(BigInt(line.amountMinor),j.currency) : unknown()}</p>)}
    </Proof>)}
  </>
}

export function ProductDrawer({data,product,initial,onClose}: {
  data: AppData; product: Product; initial: StockSection; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState<{section: StockSection; target?: string}>({section: initial})
  const report = useMemo(()=>productDetails(data,product),[data,product])
  const go: Go = (section,target)=>setPage({section,target})
  const props = {product,report,go,currency:data.settings.currency}
  const names = sections()
  useEffect(()=>{
    const node = dialog.current!
    const origin = document.activeElement
    const overflow = document.body.style.overflow
    node.showModal()
    document.body.style.overflow = 'hidden'
    return ()=>{
      node.close()
      document.body.style.overflow = overflow
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({preventScroll:true})
    }
  },[])
  useEffect(()=>{
    const panel = body.current
    if (!panel) return
    panel.scrollTop = 0
    if (!page.target) return
    const item = Array.from(panel.querySelectorAll<HTMLDetailsElement>('details[data-document]'))
      .find(node=>node.dataset.document===page.target)
    if (!item) return
    item.open = true
    item.querySelector('summary')?.focus({preventScroll:true})
    item.scrollIntoView({block:'start'})
  },[page])
  return <dialog ref={dialog} aria-labelledby="stock-product-title" data-stock-drawer=""
    onCancel={e=>{ e.preventDefault(); onClose() }}
    onClick={e=>{ if(e.target===dialog.current) onClose() }}
    className="fixed inset-0 !m-0 !ml-auto h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-panel p-0 text-ink shadow-2xl backdrop:bg-black/55 md:max-w-[34rem]">
    <div className="flex h-full min-w-0 flex-col text-sm [overflow-wrap:anywhere]">
      <div className="shrink-0 border-b border-line px-4 pb-3 pt-4 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-muted"><FileText size={14}/>{t('Ficha do produto','Product details')} · {t('Somente leitura','Read only')}</p>
            <h2 id="stock-product-title" className="mt-1 line-clamp-2 text-xl font-bold">{product.name}</h2>
            <p className="mt-1 truncate text-xs text-muted">{product.sku || t('Sem SKU','No SKU')} · {qty(product.stock)} {product.unit}</p>
          </div>
          <button type="button" aria-label={t('Fechar ficha','Close details')} className={focus+' flex size-11 shrink-0 items-center justify-center hover:bg-fill/5'} onClick={onClose}><X size={19}/></button>
        </div>
        <nav aria-label={t('Seções do produto','Product sections')} className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-fill/5 p-1">
          {(Object.keys(names) as StockSection[]).map(k=><button type="button" data-stock-section={k} key={k}
            aria-pressed={page.section===k} onClick={()=>go(k)} className={focus+' min-h-10 px-1 text-xs font-semibold '+
              (page.section===k ? 'bg-panel text-sky shadow-sm ring-1 ring-line' : 'text-muted hover:bg-fill/5')}>{names[k]}</button>)}
        </nav>
      </div>
      <div ref={body} role="region" aria-label={names[page.section]} tabIndex={0}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-10 pt-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-6">
        {page.section==='overview' && <Overview {...props}/>}
        {page.section==='moves' && <Movements {...props}/>}
        {page.section==='costs' && <Costs {...props}/>}
        {page.section==='prices' && <Prices {...props}/>}
        {page.section==='results' && <Results {...props}/>}
        {page.section==='sources' && <Documents {...props}/>}
      </div>
    </div>
  </dialog>
}
