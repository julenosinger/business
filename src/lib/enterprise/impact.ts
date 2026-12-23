import { formatDecimal } from '../accounting/money'
import type { AppData, Product } from '../types'
import type { EnterpriseAction } from './actions'

// No generated IDs or timestamps in the comparison. Civil dates and monetary
// effects are binding, so a day boundary can require a fresh review.
export function impact(before:AppData,after:AppData,action:EnterpriseAction){
  const old = new Map(before.products.map(p=>[p.id,p]))
  const snapshot=(p:Product)=>({name:p.name,sku:p.sku,stock:p.stock,unit:p.unit,price:p.price,cost:p.cost,basis:p.costCurrency??null})
  const changes=after.products.flatMap(p=>{
    const prior=old.get(p.id)
    if(prior===p)return []
    const from=prior?snapshot(prior):null,to=snapshot(p)
    return JSON.stringify(from)===JSON.stringify(to)?[]:[{from,to}]
  })
  const diff=<T extends {id:string}>(a:T[],b:T[])=>{
    const ids=new Set(a.map(x=>x.id))
    return b.filter(x=>!ids.has(x.id))
  }
  const obligations=diff(before.accounts,after.accounts).map(a=>({
    kind:a.kind,party:a.contactName,due:a.dueDate,amount:a.amount,currency:a.currency??null
  }))
  const journal=diff(before.ledger.journal,after.ledger.journal).flatMap(j=>j.lines.map(l=>({
    date:j.accountingDate,account:l.accountCode,side:l.side,amount:formatDecimal(BigInt(l.amountMinor),j.currency),currency:j.currency
  })))
  const pending=diff(before.sales,after.sales).some(s=>s.cogsStatus==='pending_review')
  const order=action.kind==='sale'||action.kind==='purchase'?{
    party:before.contacts.find(c=>c.id===action.party)?.name,
    product:before.products.find(p=>p.id===action.product)?.name,quantity:action.quantity,price:action.unitPrice,due:action.due
  }:null
  return {changes,obligations,journal,pending,order}
}
export type Impact=ReturnType<typeof impact>
