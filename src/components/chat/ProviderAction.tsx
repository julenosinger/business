import { ActionImpact } from './ActionImpact'
import { useState } from 'react'
import { record } from '../../lib/ai-contract'
import { confirmEnterprise, useCommittedStore } from '../../lib/committed-store'
import { readState } from '../../lib/erp-persistence'
import { review, sha, type EnterpriseAction, type Plan } from '../../lib/enterprise/actions'
import { attachments } from '../../lib/enterprise/attachments'
import type { Sheet } from '../../lib/enterprise/sheet'
import type { AssistedAction, ReviewPoint } from '../../lib/enterprise/june-proposal'
import { t } from '../../lib/i18n'
import { Grid } from './EnterpriseDesk'

export function ProviderAction({action,request,conversation,scope,org}:{
  action:AssistedAction; request:string; conversation:string; scope:string; org:string
}) {
  const {data}=useCommittedStore()
  const [sheet,setSheet]=useState<(Sheet & {digest:string})|null>(null)
  const [plan,setPlan]=useState<Plan|null>(null)
  const [busy,setBusy]=useState(false)
  const [feedback,setFeedback]=useState('')

  async function authorize(point:ReviewPoint,commitDigest?:string) {
    const digest=await sha(JSON.stringify(action))
    const response=await fetch('/api/copilot/authorize',{
      method:'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000),
      headers:{'content-type':'application/json','x-gbos-csrf':'1'},
      body:JSON.stringify({workspace:scope,org,environment:'mainnet',id:request,conversation,
        point:{revision:point.revision,generation:point.generation},digest,commitDigest})
    })
    if(!response.ok)throw Error('denied')
    const proof:unknown=await response.json()
    if(!record(proof)||proof.ok!==true||proof.workspace!==scope||proof.digest!==digest||typeof proof.actor!=='string')throw Error('denied')
    return proof.actor
  }

  async function handle(selected?:EnterpriseAction) {
    setBusy(true)
    setFeedback('')
    try {
      if(plan){
        const receipt=await confirmEnterprise(plan,()=>authorize(plan,plan.digest))
        setPlan(null)
        setSheet(null)
        setFeedback(t('Gravado','Committed')+' · '+receipt.id)
        return
      }
      const base=await readState()
      await authorize(base)
      if(action.kind==='map_sheet'){
        const docs=await attachments(scope,conversation)
        const matching=docs.filter(d=>d.id.slice(0,24)===action.source)
        if(matching.length!==1)throw Error('source')
        const file=matching[0]
        const source=file.sheets[action.sheetIndex]
        if(!source||action.mapping.length!==source.rows[0]?.length)throw Error('source')
        if(!selected){setSheet({...source,digest:file.id});return}
        if(selected.kind!=='products'||selected.source!==file.id||selected.sheet!==source.name)throw Error('source')
      }
      const next=action.kind==='map_sheet'?selected:action
      if(!next)throw Error('source')
      setPlan(await review(base,scope,next,{request,conversation}))
    }catch{
      setPlan(null)
      setSheet(null)
      setFeedback(t('Confira o anexo, a sessão, a permissão e a revisão dos registros. Consulte o histórico antes de tentar novamente.','Check the attachment, session, permission and record revision. Check the history before retrying.'))
    }finally{setBusy(false)}
  }

  return <section className="my-2 min-w-0 space-y-2 rounded border border-line p-2 text-sm">
    {plan && <><p>{t('Revise a proposta da June','Review the June proposal')} · {org} · {plan.currency} · {t('Revisão','Revision')} {plan.revision}</p><ActionImpact plan={plan}/><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{plan.serialized}</pre></>}
    {sheet && action.kind==='map_sheet' && !plan
      ? <Grid sheet={sheet} data={data} source={sheet.digest} suggested={action.mapping} submit={a=>{if(!busy)void handle(a)}}/>
      : <button className="rounded border border-line px-3 py-2" disabled={busy} onClick={()=>void handle()}>{plan?t('Confirmar gravação no ERP','Confirm ERP entry'):t('Revisar proposta','Review proposal')}</button>}
    {(plan||sheet) && <button disabled={busy} onClick={()=>{setPlan(null);setSheet(null)}}>{t('Cancelar','Cancel')}</button>}
    <p role="status">{feedback}</p>
  </section>
}
