import { currentScope } from '../ai-profile'
import type { CommittedState } from '../erp-persistence'
import { review, type EnterpriseAction, type Plan } from './actions'

const key=(scope:string,thread:string)=>'gbos:copilot:confirmation:'+JSON.stringify([scope,thread])
export function remember(scope:string,thread:string,plan:Plan){sessionStorage.setItem(key(scope,thread),JSON.stringify({...plan,effects:undefined}))}
export function forget(scope:string,thread:string){sessionStorage.removeItem(key(scope,thread))}
export async function resume(base:CommittedState,scope:string,thread:string) {
  const stored=sessionStorage.getItem(key(scope,thread))
  if(!stored)return null
  const previous=JSON.parse(stored) as Plan
  if(currentScope(base.data)!==scope||previous.scope!==scope||base.generation!==previous.generation||base.data.settings.owner!==previous.actor)throw Error('denied')
  const receipt=base.data.enterpriseReceipts?.find(r=>r.id===previous.id&&r.digest===previous.digest&&r.scope===scope&&r.actor===previous.actor)
  if(receipt)return {receipt}
  // A restored proposal is only a draft. A fresh review and explicit click are mandatory.
  if(base.revision!==previous.revision)throw Error('stale')
  const plan=await review(base,scope,JSON.parse(previous.serialized) as EnterpriseAction)
  if(plan.digest!==previous.digest)throw Error('stale')
  return {plan}
}
