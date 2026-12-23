import { erpApproval } from './erp-approval'
import type { CommittedState } from '../erp-persistence'
import type { AppData } from '../types'
import { impact } from './impact'
import { storeCommands, type Store } from '../store'
import { activeJournal } from '../accounting/obligations'
import { can } from '../accounting/auth'
import { currentScope } from '../ai-profile'
import { getNetwork } from '../network'
import { classify, decimal, limits, type NumericLocale, type Row } from './sheet'

export type Selection = { line: number; raw: Row; target: string | null }
export type EnterpriseAction =
  | { kind: 'products'; source: string; sheet: string; locale: NumericLocale; selected: Selection[] }
  | { kind: 'customer' | 'supplier'; name: string; email: string }
  | { kind: 'sale' | 'purchase'; product: string; party: string; quantity: string; unitPrice: string; due: string }

export interface EnterpriseReceipt {
  id: string; scope: string; actor: string; environment: 'mainnet'; revision: number; generation: number
  enterpriseActor?: string; providerActor?: string; providerRequest?: string; date: string; permission: 'copilot.execute'; digest: string; records: string[]; action: EnterpriseAction
}
export const enterpriseTools = {
  reports: { level: 1 }, documents: { level: 2 }, inventoryProposal: { level: 2 },
  products: { level: 3 }, customer: { level: 3 }, supplier: { level: 3 }, sale: { level: 3 }, purchase: { level: 3 },
  treasuryProposal: { level: 4 },
} as const
function exact(o:object, keys:string[]) {
  if (!o || Object.keys(o).length!==keys.length || keys.some(k=>!Object.prototype.hasOwnProperty.call(o,k))) throw Error('format')
}
function str(v:unknown,max:number) { return typeof v==='string' && v.length<=max }
export function checkAction(d:AppData,a:EnterpriseAction) {
  if(a.kind==='products') {
    exact(a,['kind','source','sheet','locale','selected'])
    if(!str(a.source,150)||!str(a.sheet,128)||!['en','pt'].includes(a.locale)||!Array.isArray(a.selected)||!a.selected.length||a.selected.length>limits.rows)throw Error('format')
    const lines=new Set<number>()
    for(const s of a.selected){
      exact(s,['line','raw','target'])
      if(!Number.isSafeInteger(s.line)||s.line<1||s.line>limits.rows+1||lines.has(s.line))throw Error('format')
      lines.add(s.line)
    }
    const inspected=classify(d,a.selected.map(s=>s.raw),a.locale)
    inspected.forEach((r,i)=>{if(!r.ok)throw Error(r.code);if((r.existingId??null)!==a.selected[i].target)throw Error('stale')})
  } else if(a.kind==='customer'||a.kind==='supplier'){
    exact(a,['kind','name','email'])
    if(!str(a.name,180)||!a.name.trim()||!str(a.email,254)||a.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email))throw Error('format')
  } else if(a.kind==='sale'||a.kind==='purchase'){
    exact(a,['kind','product','party','quantity','unitPrice','due'])
    const p=d.products.find(p=>p.id===a.product&&p.environment==='mainnet')
    if(!p||!d.contacts.some(c=>c.id===a.party&&c.environment==='mainnet'&&c.kind===(a.kind==='sale'?'customer':'supplier')))throw Error('identity')
    if(!/^\d{4}-\d{2}-\d{2}$/.test(a.due)||new Date(a.due).toISOString().slice(0,10)!==a.due)throw Error('format')
    const q=decimal(a.quantity,'en')
    if(q<=0||!p.saleByWeight&&!Number.isInteger(q)||decimal(a.unitPrice,'en')<=0)throw Error('number')
  } else throw Error('denied')
}
export function stageAction(store:Store,a:EnterpriseAction,id:string):string[]{
  checkAction(store.snapshot(),a)
  if(a.kind==='products'){
    const inspected=classify(store.snapshot(),a.selected.map(s=>s.raw),a.locale)
    return inspected.map((r,i)=>{
      if(!r.ok)throw Error(r.code)
      if(r.existingId){if(!store.updateProduct(r.existingId,r.patch))throw Error('action');return r.existingId}
      const pid=store.addProduct(r.product,r.opening,a.selected[i].raw.document,r.product.costCurrency??null)
      if(!pid)throw Error('action')
      if(r.opening){
        const ledger=store.snapshot().ledger,event=ledger.events.find(e=>e.idempotencyKey==='inventory:'+pid+':opening'&&e.environment==='mainnet')
        if(!event||!activeJournal(ledger,event))throw Error('action')
      }
      return pid
    })
  }
  if(a.kind==='customer'||a.kind==='supplier'){
    const result=store.addContact({kind:a.kind,name:a.name.trim(),email:a.email.trim(),doc:'',phone:'',wallet:''})
    if(!result.ok)throw Error('action');return [result.id]
  }
  if(a.kind==='sale'){
    const sale=store.recordSale({intentId:id,customerId:a.party,dueDate:a.due,method:'prazo',items:[{productId:a.product,qty:decimal(a.quantity,'en'),price:decimal(a.unitPrice,'en')}]})
    if(!sale.ok||!sale.accountId)throw Error('action')
    const ledger=store.snapshot().ledger,event=ledger.events.find(e=>e.idempotencyKey==='sale:'+sale.saleId+':recorded'&&e.environment==='mainnet')
    if(ledger.flags.adapters.sales&&(!event||!activeJournal(ledger,event)))throw Error('action')
    return [sale.saleId,sale.accountId]
  }
  if(a.kind!=='purchase'||!store.recordPurchase({intentId:id,supplierId:a.party,dueDate:a.due,paidNow:false,awaitReceipt:true,items:[{productId:a.product,qty:decimal(a.quantity,'en'),cost:decimal(a.unitPrice,'en')}] }))throw Error('action')
  const purchase=store.snapshot().purchases.find(p=>p.intentId===id)
  if(!purchase)throw Error('action');return [purchase.id]
}
export interface Plan { approval?: {actor:string; sessionView:string};effects:string;provider?:{request:string;conversation:string};id:string; scope:string; actor:string; generation:number; revision:number; currency:string; serialized:string; digest:string}
export async function sha(input:Uint8Array<ArrayBuffer>|string){
  const hash=await crypto.subtle.digest('SHA-256',typeof input==='string'?new TextEncoder().encode(input):input)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
const issued=new WeakSet<Plan>()
export async function review(base:CommittedState,scope:string,action:EnterpriseAction,provider?:Plan['provider']):Promise<Plan>{
  if(getNetwork()!=='mainnet'||currentScope(base.data)!==scope||!base.data.settings.owner?.trim()||!can('owner','copilot.execute'))throw Error('denied')
  checkAction(base.data,action)
  const serialized=JSON.stringify(action)
  const id=provider?'june-'+await sha(JSON.stringify([scope,provider.conversation,provider.request])):crypto.randomUUID()
  const preview={current:structuredClone(base.data)}
  const commands=storeCommands(preview.current,preview,d=>{preview.current=d},
    ()=>Promise.reject(Error('denied')),()=>{throw Error('denied')})
  stageAction(commands,JSON.parse(serialized) as EnterpriseAction,id)
  const effects=JSON.stringify(impact(base.data,preview.current,action))
  const digest=await sha(serialized)
  const approval=provider ? undefined : await erpApproval(scope,action.kind,digest)
  const plan=Object.freeze({...(approval?{approval:Object.freeze(approval)}:{}),effects,id,...(provider?{provider:Object.freeze({...provider})}:{}),scope,actor:base.data.settings.owner,generation:base.generation,revision:base.revision,currency:base.data.settings.currency,serialized,digest})
  issued.add(plan);return plan
}
export function verifyPlan(base:CommittedState,p:Plan){
  if(!issued.has(p)||currentScope(base.data)!==p.scope||base.data.settings.owner!==p.actor||getNetwork()!=='mainnet'||base.generation!==p.generation||!can('owner','copilot.execute'))throw Error('denied')
  const prior=base.data.enterpriseReceipts?.find(r=>r.id===p.id)
  if(prior){if(prior.digest!==p.digest||prior.scope!==p.scope||prior.actor!==p.actor)throw Error('denied');return prior}
  if(base.revision!==p.revision||base.data.settings.currency!==p.currency)throw Error('stale')
}
