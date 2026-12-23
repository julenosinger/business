/**
 * Notas/comprovantes internos (não-fiscais) para impressão ou salvamento em PDF.
 *
 * Gera um HTML imprimível (limpo, com CSS de impressão) e abre a janela de impressão do navegador
 * via `window.print()`. Não é um documento fiscal (NF-e); é um comprovante interno para imprimir/salvar.
 *
 * Integridade monetária: o TOTAL exibido é sempre o valor AUTORITATIVO da operação (nunca a soma dos
 * itens); a soma dos itens é calculada e, quando diverge do total além da tolerância de arredondamento,
 * a divergência é exibida de forma visível.
 *
 * As funções `saleNote`/`purchaseNote`/`accountNote` são PURAS (devolvem HTML) e testáveis;
 * `openNote` é o único efeito colateral (abre a janela), restrito ao navegador.
 */
import {toDisplayNumber} from './accounting/money'
import {customerCharge,invoiceFreight} from './trade-freight'
import { quotation } from './quotation'
import { saleBreakdown } from './sale-pricing'
import type { ReceiptPaper } from './pos-equipment'
import type { Account, Environment, PurchaseRef, Sale, Settings } from './types'
import { merchandiseBreakdown, merchandiseValue } from './accounting/money'
import { formatCurrency, formatMinorCurrency, fmtDate, num, round2 } from './format'
import { getLang, locale, t } from './i18n'
import { BRAND_NAME } from './brand'

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

/** Formata um valor na moeda do app (settings.currency), nunca na moeda global do processo. */
const fmt = (settings: Settings, value: number): string => formatCurrency(value, settings.currency)

export interface NoteItem {
  discount?: number
  name: string
  sku?: string
  qty: number
  quantityUnit?: 'kg'
  unitValue: number
  total: number
}

export interface NotePayload {
  kind: 'sale' | 'purchase' | 'account'
  /** Título do tipo de operação (ex.: "Venda", "Compra", "Conta a pagar"). */
  kindLabel: string
  number: string
  date: string
  partyLabel: string
  party: string
  status: string
  total: number
  items: NoteItem[]
  extra: { label: string; value: string }[]
  /** Ambiente de origem (Mainnet/Testnet), quando aplicável. */
  environment?: Environment
}

export interface NoteIntegrity {
  itemsTotal: number
  total: number
  diff: number
  /** True quando a soma dos itens diverge do total autoritativo além da tolerância de arredondamento. */
  diverged: boolean
}

/** Soma os itens e compara com o total da operação (integridade monetária, testável). */
export function noteIntegrity(total: number, items: NoteItem[]): NoteIntegrity {
  const itemsTotal = round2(items.reduce((s, i) => s + i.total, 0))
  const diff = round2(Math.abs(total - itemsTotal))
  return { itemsTotal, total, diff, diverged: diff > 0.005 }
}

const envLabel = (e?: Environment): string | undefined => (e === 'mainnet' ? 'Mainnet' : e === 'testnet' ? 'Testnet' : undefined)

const CSS = `
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; margin: 0; padding: 20px 24px; font-size: 13px; line-height: 1.45; }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 14px; margin-bottom: 18px; }
  h1 { font-size: 20px; margin: 0; line-height: 1.25; }
  .co { color: #555; font-size: 12px; }
  .tag { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: #666; }
  .number { font-size: 15px; font-weight: 700; margin-top: 2px; }
  .emitted { margin-top: 6px; color: #777; font-size: 11px; }
  .meta { width: 100%; border-collapse: collapse; }
  .meta td { border: none; padding: 3px 0; vertical-align: top; }
  .meta td:first-child { color: #666; width: 42%; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  thead th { border-bottom: 2px solid #ddd; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #eee; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .03em; color: #666; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .summary { margin-top: 16px; width: 260px; margin-left: auto; }
  .summary .row { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; }
  .summary .row.sub { color: #555; }
  .summary .row.grand { border-top: 2px solid #111; margin-top: 4px; padding-top: 8px; font-size: 16px; font-weight: 700; }
  .status { display: inline-block; margin-top: 14px; padding: 4px 10px; border-radius: 999px; font-weight: 600; font-size: 12px; background: #eee; }
  .env { display: inline-block; margin-left: 6px; padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; background: #eef2f7; color: #334; }
  .divergence { margin-top: 12px; padding: 8px 10px; border: 1px solid #d9a514; background: #fff7e0; border-radius: 8px; color: #7a5b00; font-size: 12px; }
  .foot { margin-top: 22px; padding-top: 10px; border-top: 1px solid #ddd; color: #888; font-size: 11px; }
  .print-btn { margin-top: 18px; padding: 8px 16px; font-size: 13px; }
  tr { break-inside: avoid; }
  @page { margin: 16mm; }
  @media print {
    .print-btn { display: none; }
    body { padding: 0; }
  }
`

function paperCss(paper: ReceiptPaper): string {
  if (paper === 'a4') return ''
  const width = paper === '58' ? 58 : 80
  return `
    @page { margin: 2mm; }
    body { max-width: ${width - 4}mm; margin: 0 auto; padding: 2mm; font-size: 10px; overflow-wrap: anywhere; }
    header { display: block; padding-bottom: 6px; margin-bottom: 6px; }
    h1, .summary .row.grand { font-size: 13px; }
    .number, .co, .emitted, th { font-size: 9px; }
    table { margin-top: 6px; }
    th, td { padding: 3px 2px; }
    .summary { width: 100%; margin-top: 8px; }
    .foot { margin-top: 10px; font-size: 9px; }
    @media print { body { padding: 0; } }
  `
}

export function printTestNote(paper: ReceiptPaper): string {
  return `<!doctype html><html lang="${getLang() === 'pt' ? 'pt-BR' : 'en'}"><head><meta charset="utf-8">
  <title>${t('Teste de impressão', 'Print test')}</title><style>${CSS}${paperCss(paper)}</style></head>
  <body><h1>${BRAND_NAME}</h1><p>${t('Teste de impressão', 'Print test')} · ${paper === 'a4' ? 'A4' : paper + ' mm'}</p>
  <p>${t('Confira a largura e a impressão dos acentos: café, pão e açúcar.', 'Check the print width and characters: café, pão, and açúcar.')}</p>
  <button class="print-btn" onclick="window.print()">${t('Imprimir', 'Print')}</button>
  <script>setTimeout(function(){ window.focus(); window.print(); }, 250);</script></body></html>`
}

function renderNote(settings: Settings, p: NotePayload, paper: ReceiptPaper = 'a4'): string {
  const amounts = p.kind === 'sale'
    ? saleBreakdown(p.items.map(i => ({ qty: i.qty, price: i.unitValue, discount: i.discount })), settings.currency)
    : p.kind !== 'account'
    ? merchandiseBreakdown(p.items.map(i => ({ quantity: i.qty, unitValue: i.unitValue })), settings.currency)
    : undefined
  // Registros antigos podem trazer mais casas ou resíduos de ponto flutuante no total salvo.
  const recorded = amounts ? merchandiseValue([{ quantity: 1, unitValue: p.total }], settings.currency, true) ?? p.total : p.total
  const integrity = amounts
    ? { itemsTotal: amounts.total, diff: Math.abs(amounts.total - recorded), diverged: amounts.total !== recorded }
    : noteIntegrity(p.total, p.items)
  const emittedAt = new Date().toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })
  const env = envLabel(p.environment)

  const itemRows = p.items.length
    ? p.items
        .map(
          (i, index) =>
            `<tr><td>${esc(i.name)}${i.discount ? ' · ' + t('Desconto', 'Discount') + ' ' + fmt(settings, i.discount) : ''}${i.sku ? ` <span style="color:#888">(${esc(i.sku)})</span>` : ''}</td>` +
            `<td class="num">${i.quantityUnit === 'kg' ? i.qty.toLocaleString(locale(), { minimumFractionDigits: 3 }) + ' kg' : num(i.qty)}</td>` +
            `<td class="num">${formatCurrency(i.unitValue, settings.currency, p.kind !== 'account' ? 20 : undefined)}${i.quantityUnit === 'kg' ? '/kg' : ''}</td>` +
            `<td class="num">${amounts ? formatMinorCurrency(amounts.subtotals[index], settings.currency) : fmt(settings, i.total)}</td></tr>`,
        )
        .join('')
    : ''

  const extraRows = p.extra.map((e) => `<tr><td>${esc(e.label)}</td><td>${esc(e.value)}</td></tr>`).join('')

  const itemsSection = p.items.length
    ? `<table>
        <thead><tr><th>${t('Item', 'Item')}</th><th class="num">${t('Qtd', 'Qty')}</th><th class="num">${t('Unitário', 'Unit')}</th><th class="num">${t('Total', 'Total')}</th></tr></thead>
        <tbody>${itemRows}</tbody>
      </table>`
    : ''

  const quote = p.kind === 'sale' ? quotation(p.items.map(i => ({ qty:i.qty, price:i.unitValue, discount:i.discount })),settings.currency,p.total) : null
  const quoteSummary = quote
    ? `<div class="row sub"><span>${t('Valor bruto', 'Gross amount')}</span><span class="num">${formatMinorCurrency(quote.gross,settings.currency)}</span></div>
       <div class="row sub"><span>${t('Desconto', 'Discount')}</span><span class="num">${formatMinorCurrency(quote.discount,settings.currency)}</span></div>`
    : ''
  const summarySection = p.items.length
    ? `<div class="summary">${quoteSummary}
        <div class="row sub"><span>${quote ? t('Soma dos itens (líquido)','Items total (net)') : t('Soma dos itens', 'Items total')}</span><span class="num">${amounts === null ? '—' : fmt(settings, integrity.itemsTotal)}</span></div>
        <div class="row grand"><span>${t('Total', 'Total')}</span><span class="num">${fmt(settings, p.total)}</span></div>
      </div>`
    : `<div class="summary"><div class="row grand"><span>${t('Total', 'Total')}</span><span class="num">${fmt(settings, p.total)}</span></div></div>`

  const divergence = amounts === null
    ? `<div class="divergence">${p.kind === 'sale'
      ? t('A soma dos itens não é representável na moeda da venda. Confira os itens e o total registrado.', 'The sum of the items cannot be represented in the sale currency. Check the items and the recorded total.')
      : t('A soma dos itens não é representável na moeda da compra. Confira o total registrado.', 'The item sum cannot be represented in the purchase currency. Check the recorded total.')}</div>`
    : integrity.diverged
      ? `<div class="divergence">${t('Atenção: a soma dos itens difere do total da operação em', 'Note: the sum of items differs from the operation total by')} ${fmt(settings, integrity.diff)}. ${t('O valor da operação é o autoritativo.', 'The operation value is authoritative.')}</div>`
      : ''

  return `<!doctype html>
<html lang="${getLang() === 'pt' ? 'pt-BR' : 'en'}">
<head><meta charset="utf-8"><title>${esc(p.kindLabel)} ${esc(p.number)} · ${BRAND_NAME}</title><style>${CSS}${paperCss(paper)}</style></head>
<body>
  <header>
    <div>
      <h1>${esc(settings.company || BRAND_NAME)}</h1>
      ${settings.branch ? `<div class="co">${esc(settings.branch)}</div>` : ''}
      ${settings.owner ? `<div class="co">${esc(settings.owner)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="tag">${esc(p.kindLabel)}</div>
      <div class="number">${esc(p.number)}</div>
      <div class="emitted">${t('Emitido em', 'Issued at')} ${esc(emittedAt)}</div>
    </div>
  </header>

  <table class="meta">
    <tbody>
      <tr><td>${t('Data', 'Date')}</td><td>${esc(fmtDate(p.date))}</td></tr>
      <tr><td>${esc(p.partyLabel)}</td><td>${esc(p.party || '—')}</td></tr>
      ${env ? `<tr><td>${t('Ambiente', 'Environment')}</td><td>${esc(env)}</td></tr>` : ''}
      ${extraRows}
    </tbody>
  </table>

  ${itemsSection}

  ${summarySection}

  <span class="status">${esc(p.status)}</span>${env ? `<span class="env">${esc(env)}</span>` : ''}

  ${divergence}

  <div class="foot">${BRAND_NAME} · ${t('Comprovante interno — não é documento fiscal.', 'Internal receipt — not a fiscal document.')}</div>
  <button class="print-btn" onclick="window.print()">${t('Imprimir / Salvar PDF', 'Print / Save PDF')}</button>
  <script>setTimeout(function(){ window.focus(); window.print(); }, 250);</script>
</body>
</html>`
}

/** Nota de uma venda (PDV). */
function shippingRow(minor:bigint,c:Settings['currency']){
  const cost=toDisplayNumber(minor,c)
  return minor?[{name:t('Frete','Shipping'),qty:1,unitValue:cost,total:cost}]:[]
}
export function saleNote(sale: Sale, settings: Settings, paper: ReceiptPaper = 'a4'): string {
  const status = sale.canceledAt ? t('Cancelada', 'Canceled') : t('Concluída', 'Completed')
  const methodLabel =
    sale.method === 'prazo'
      ? t('A prazo', 'On credit')
      : sale.method === 'usdc'
        ? 'USDC'
        : sale.method === 'cartao'
          ? t('Cartão', 'Card')
          : sale.method === 'dinheiro'
            ? t('Dinheiro', 'Cash')
            : 'Pix'
  return renderNote({ ...settings, currency: sale.currency ?? settings.currency }, {
    kind: 'sale',
    kindLabel: t('Venda', 'Sale'),
    number: sale.id,
    date: sale.date,
    partyLabel: t('Cliente', 'Customer'),
    party: sale.customerName,
    status,
    total: sale.total,
    items: [...sale.items.map((i) => ({ name: i.name, qty: i.qty, quantityUnit: i.quantityUnit, unitValue: i.price, discount: i.discount, total: i.qty * i.price - (i.discount ?? 0) })),...shippingRow(customerCharge(sale),sale.currency??settings.currency)],
    extra: [{ label: t('Pagamento', 'Payment'), value: methodLabel },
      ...(sale.workOrderId ? [{label: t('Ordem de serviço','Work order'),value:sale.workOrderId}] : [])],
    environment: sale.environment,
  }, paper)
}

/** Nota de uma compra registrada. */
export function purchaseNote(purchase: PurchaseRef, settings: Settings): string {
  const partial = (purchase.receivedQty ?? 0) > 0 && purchase.receivedQty! < purchase.items.reduce((n, i) => n + i.qty, 0)
  const status = partial ? t('Parcialmente recebida', 'Partially received') : purchase.stockPosted ? t('Recebida', 'Received') : t('Aguardando recebimento', 'Awaiting receipt')
  return renderNote(purchase.inbound?{...settings,currency:purchase.inbound.terms.currency}:settings, {
    kind: 'purchase',
    kindLabel: t('Compra', 'Purchase'),
    number: purchase.id,
    date: purchase.date,
    partyLabel: t('Fornecedor', 'Supplier'),
    party: purchase.supplierName,
    status,
    total: purchase.total,
    items: [...purchase.items.map(i => i.packaging
      ? {
        name: `${i.name} · ${num(i.packaging.kgPerPackage, 3)} kg/${t('embalagem', 'package')} · ${num(i.qty, 3)} kg`,
        sku: i.sku, qty: i.packaging.count, unitValue: i.packaging.pricePerPackage,
        total: i.packaging.count * i.packaging.pricePerPackage,
      }
      : { name: i.name, sku: i.sku, qty: i.qty, quantityUnit: i.quantityUnit, unitValue: i.cost, total: i.qty * i.cost }),...shippingRow(invoiceFreight(purchase.inbound),purchase.currency??settings.currency)],
    extra: [],
    environment: purchase.environment,
  })
}

/** Nota de uma conta a pagar/receber. */
export function accountNote(account: Account, settings: Settings): string {
  const partial = (account.settlements?.length ?? 0) > 0 && account.status === 'open'
  const status =
    account.status === 'paid'
      ? account.kind === 'payable'
        ? t('Paga', 'Paid')
        : t('Recebida', 'Received')
      : partial
        ? t('Parcial', 'Partial')
        : t('Aberta', 'Open')
  const extra: { label: string; value: string }[] = []
  if (account.kind === 'payable' && account.dueDate) extra.push({ label: t('Vencimento', 'Due date'), value: fmtDate(account.dueDate) })
  if (account.category) extra.push({ label: t('Categoria', 'Category'), value: account.category })
  if (account.documentNumber) extra.push({ label: t('Documento', 'Document'), value: account.documentNumber })
  return renderNote(settings, {
    kind: 'account',
    kindLabel: account.kind === 'payable' ? t('Conta a pagar', 'Payable') : t('Conta a receber', 'Receivable'),
    number: account.documentNumber || account.id,
    date: account.issuedAt || account.dueDate,
    partyLabel: account.kind === 'payable' ? t('Fornecedor', 'Supplier') : t('Cliente', 'Customer'),
    party: account.contactName,
    status,
    total: account.amount,
    items: [{ name: account.description, qty: 1, unitValue: account.amount, total: account.amount }],
    extra,
    environment: account.environment,
  })
}

/** Abre a nota em uma janela para imprimir/salvar em PDF (navegador apenas). */
export function openNote(html: string): void {
  if (typeof window === 'undefined') return
  const w = window.open('', '_blank')
  if (!w) return
  w.document.write(html)
  w.document.close()
}
