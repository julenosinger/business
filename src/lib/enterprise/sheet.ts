import type { AppData, Product } from '../types'
import { validateProduct } from '../product'
import { isCurrency } from '../accounting/money'
import { weightInGrams } from '../quantity'
import { t } from '../i18n'

export const limits = { files: 4, bytes: 2_000_000, expanded: 8_000_000, rows: 500, columns: 64, cell: 2000, text: 120_000 }
export interface Sheet { name: string; rows: string[][] }
export const columns = {
  name:['Product name','Nome','Produto','Name','Nome do produto'], sku:['SKU','Código do produto'],
  barcode:['Barcode','Código de barras','GTIN','EAN'], category:['Category','Categoria'],
  description:['Description','Descrição'], unit:['Unit','Unidade'], stock:['Quantity','Quantidade','Estoque','Stock'],
  cost:['Average cost','Custo médio','Custo','Cost'], costCurrency:['Cost currency','Moeda do custo'],
  price:['Retail price','Preço de venda','Preço','Price'], wholesalePrice:['Wholesale price','Preço de atacado'],
  saleCurrency:['Sale currency','Moeda de venda'], minStock:['Minimum stock','Estoque mínimo'],
  primarySupplierId:['Supplier ID','ID do fornecedor'], unitsPerPackage:['Units per package','Unidades por embalagem'],
  netWeight:['Net weight','Peso líquido'], saleByWeight:['Sold by weight','Venda por peso'],
  document:['Opening document','Documento de abertura'],
} as const
export type Field = keyof typeof columns
export type Row = Partial<Record<Field,string>>
const norm = (s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export function mapHeaders(header:string[]) {
  return header.map(h=>(Object.keys(columns) as Field[]).find(k=>[k,...columns[k]].some(v=>norm(h)===norm(v))) ?? '')
}
export function csv(text:string):string[][] {
  const first=text.split(/\r?\n/,1)[0].replace(/"(?:[^"]|"")*"/g,'')
  const delim=[',',';','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0]
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false
  const add=()=>{if(cell.length>limits.cell||row.length>=limits.columns)throw Error('limit');row.push(cell);cell='';closed=false}
  const end=()=>{add();if(row.some(v=>v.trim()))rows.push(row);row=[];if(rows.length>limits.rows+1)throw Error('limit')}
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}else cell+=ch}
    else if(ch===delim)add()
    else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;end()}
    else if(!cell&&!closed&&ch==='"')quoted=true
    else if(closed||ch==='"')throw Error('format')
    else cell+=ch
    if(cell.length>limits.cell)throw Error('limit')
  }
  if(quoted)throw Error('format')
  end();return rows
}
export type NumericLocale='en'|'pt'
export function decimal(raw:string,locale:NumericLocale) {
  const value=raw.trim()
  const pattern=locale==='pt'?/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/:/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/
  if(!pattern.test(value))throw Error('number')
  const fixed=locale==='pt'?value.replace(/\./g,'').replace(',','.'):value.replace(/,/g,'')
  const n=Number(fixed)
  if(!Number.isFinite(n)||n>Number.MAX_SAFE_INTEGER||!/^\d+(?:\.\d{1,12})?$/.test(fixed))throw Error('number')
  const strip=(s:string)=>s.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')
  if(strip(String(n))!==strip(fixed))throw Error('number')
  return n
}
export function message(code:string):string {
  const labels:Record<string,[string,string]>={
    format:['Formato inválido ou incompatível','Invalid or unsupported format'],limit:['Limite do documento excedido','Document limit exceeded'],
    active:['Conteúdo ativo, fórmula ou vínculo externo','Active content, formula or external reference'],
    identity:['SKU ou código de barras ausente, ambíguo ou repetido','Missing, ambiguous or duplicate SKU or barcode'],
    number:['Número inválido para o formato selecionado','Invalid number for the selected format'],
    provenance:['Confira a moeda, o documento de abertura e o preço','Review currency, opening evidence and price'],
    immutable:['Custo ou estoque divergente: revise a movimentação no Estoque','Different cost or stock: review the movement in Inventory'],
    stale:['Os registros mudaram. Revise novamente.','Records changed. Review again.'],
    denied:['Autorização ou empresa incompatível','Authorization or organization mismatch'],
    document:['Texto indisponível. OCR não habilitado.','Text unavailable. OCR is unavailable.'],
    action:['Operação recusada. Confira os dados e a competência.','Operation declined. Review the data and accounting period.'],
    storage:['Armazenamento indisponível. Tente novamente.','Storage unavailable. Retry.'],
  }
  return t(...(labels[code]??labels.action))
}
export function validateRow(raw:Row){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.entries(raw).some(([k,v])=>!Object.prototype.hasOwnProperty.call(columns,k)||typeof v!=='string'||v.length>limits.cell))throw Error('format')
  if(Object.values(raw).some(v=>/^\s*[=+@-]/.test(v)))throw Error('active')
}
export type ProductInput=Omit<Product,'id'>
export function inspectRow(d:AppData,raw:Row,locale:NumericLocale){
  validateRow(raw)
  const r=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,v.trim()])) as Row
  if(!r.sku&&!r.barcode)throw Error('identity')
  const matches=d.products.filter(p=>p.environment==='mainnet'&&((r.sku&&p.sku===r.sku)||(r.barcode&&p.barcode===r.barcode)))
  const existing=matches[0]
  if(matches.length>1||existing&&((r.sku&&r.sku!==existing.sku)||(r.barcode&&existing.barcode&&r.barcode!==existing.barcode)))throw Error('identity')
  const p:ProductInput=existing?{...existing}:{sku:'',name:'',unit:'un',category:'',stock:0,cost:0,minStock:0,price:0,costCurrency:null}
  const patch:Partial<ProductInput>={}
  for(const k of ['name','sku','barcode','unit','category','description','primarySupplierId'] as const)if(r[k])patch[k]=r[k]
  for(const k of ['price','minStock','wholesalePrice','unitsPerPackage','netWeight'] as const)if(r[k])patch[k]=decimal(r[k],locale)
  if(r.saleByWeight){if(!['true','false','sim','não','yes','no','1','0'].includes(r.saleByWeight.toLowerCase()))throw Error('format');patch.saleByWeight=['true','sim','yes','1'].includes(r.saleByWeight.toLowerCase())}
  Object.assign(p,patch)
  const stock=r.stock?decimal(r.stock,locale):p.stock,cost=r.cost?decimal(r.cost,locale):p.cost
  if(existing&&(stock!==p.stock||cost!==p.cost||r.costCurrency&&r.costCurrency.toUpperCase()!==p.costCurrency))throw Error('immutable')
  p.stock=stock;p.cost=cost
  if(!existing)p.costCurrency=r.costCurrency?r.costCurrency.toUpperCase() as Product['costCurrency']:null
  if(!existing&&r.costCurrency&&!r.cost)throw Error('provenance')
  if(p.costCurrency&&!isCurrency(p.costCurrency)||r.saleCurrency&&r.saleCurrency.toUpperCase()!==d.settings.currency)throw Error('provenance')
  if(p.saleByWeight?(p.unit!=='kg'||stock>0&&weightInGrams(stock)===null):!Number.isSafeInteger(stock))throw Error('number')
  if(p.primarySupplierId&&!d.contacts.some(c=>c.id===p.primarySupplierId&&c.environment==='mainnet'&&c.kind==='supplier'))throw Error('identity')
  if(!validateProduct(p,'mainnet',false).ok)throw Error('format')
  const opening=!existing&&stock>0&&!!p.costCurrency&&cost>0
  if(opening&&(!r.cost||!r.document||r.document.length<3))throw Error('provenance')
  return {product:p,patch,existingId:existing?.id,opening,unresolved:!existing&&p.costCurrency===null}
}
export function classify(d:AppData,rows:Row[],locale:NumericLocale){
  const counts=new Map<string,number>()
  const keys=(r:Row)=>[r.sku?.trim()&&'s:'+r.sku.trim(),r.barcode?.trim()&&'b:'+r.barcode.trim()].filter((v):v is string=>!!v)
  rows.forEach(r=>keys(r).forEach(k=>counts.set(k,(counts.get(k)??0)+1)))
  return rows.map(r=>{try{if(keys(r).some(k=>counts.get(k)!>1))throw Error('identity');return {ok:true as const,...inspectRow(d,r,locale)}}catch(e){return {ok:false as const,code:e instanceof Error?e.message:'format'}}})
}
