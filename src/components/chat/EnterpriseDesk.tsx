import { ActionImpact } from './ActionImpact'
import { useEffect, useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { Modal } from '../ui'
import { confirmEnterprise, useCommittedStore } from '@/lib/committed-store'
import { readState } from '@/lib/erp-persistence'
import { currentScope } from '@/lib/ai-profile'
import { getLang, t } from '@/lib/i18n'
import { review, type EnterpriseAction, type Plan } from '@/lib/enterprise/actions'
import { extract, type Attachment } from '@/lib/enterprise/documents'
import { remember, forget, resume } from '@/lib/enterprise/intention'
import { AttachmentLifecycle, initialAttachments, type AttachmentPhase } from '@/lib/enterprise/attachment-lifecycle'
import { attachments } from '@/lib/enterprise/attachments'
import { classify, columns, limits, mapHeaders, message, type Field, type NumericLocale, type Row, type Sheet } from '@/lib/enterprise/sheet'
import type { AppData } from '@/lib/types'

const input='min-w-0 max-w-full rounded border border-line bg-panel p-2 text-ink'
const button='rounded border border-line px-3 py-2 text-sm text-ink hover:bg-fill/5 disabled:opacity-50'
const caption=(f:Field)=>getLang()==='pt'?columns[f][1]:columns[f][0]
const msg=(e:unknown)=>message(e instanceof Error?e.message:'storage')
type Submit=(action:EnterpriseAction)=>void
export function Grid({sheet,data,source,submit,suggested}:{suggested?:(Field|'')[];sheet:Sheet;data:AppData;source:string;submit:Submit}){
  const [header,setHeader]=useState(true),[mapping,setMapping]=useState(()=>suggested??mapHeaders(sheet.rows[0]??[]))
  const [loc,setLoc]=useState<NumericLocale>(getLang()),[rows,setRows]=useState(sheet.rows)
  const [choices,setChoices]=useState<Record<number,boolean>>({}),[page,setPage]=useState(0)
  const mapped:Row[]=rows.slice(header?1:0).map(cells=>Object.fromEntries(mapping.flatMap((field,i)=>field?[[field,cells[i]??'']]:[])))
  const inspected=classify(data,mapped,loc),selected=inspected.flatMap((row,i)=>row.ok&&(choices[i]??!row.existingId)?[{line:i+(header?2:1),raw:mapped[i],target:row.existingId??null}]:[])
  const newCount=inspected.filter(r=>r.ok&&!r.existingId).length,existing=inspected.filter(r=>r.ok&&r.existingId).length
  const ambiguous=new Set(mapping.filter(Boolean)).size!==mapping.filter(Boolean).length
  const width=Math.max(0,...rows.map(r=>r.length))
  return <section className="space-y-2">
    <p>{t('Linhas','Rows')} {mapped.length} · {t('Novos','New')} {newCount} · {t('Existentes','Existing')} {existing} · {t('Inválidos','Invalid')} {mapped.length-newCount-existing}</p>
    <label><input type="checkbox" checked={header} onChange={e=>{setHeader(e.target.checked);setChoices({});setPage(0)}}/> {t('Primeira linha contém cabeçalhos','First row contains headers')}</label>{' '}
    <label>{t('Formato numérico','Number format')} <select className={input} value={loc} onChange={e=>{setLoc(e.target.value as NumericLocale);setChoices({})}}><option value="pt">1.234,56</option><option value="en">1,234.56</option></select></label>
    <div className="max-w-full overflow-x-auto"><table className="text-left text-xs"><thead><tr><th>{t('Usar','Use')}</th><th>{t('Revisão','Review')}</th>{Array.from({length:width},(_,i)=><th key={i}><label>{header?rows[0][i]:i+1}<select aria-label={t('Mapear coluna','Map column')+' '+(i+1)} className={input} value={mapping[i]??''} onChange={e=>{setMapping(prev=>{const x=[...prev];x[i]=e.target.value as Field|'';return x});setChoices({})}}><option value="">{t('Ignorar','Ignore')}</option>{(Object.keys(columns) as Field[]).map(f=><option key={f} value={f}>{caption(f)}</option>)}</select></label></th>)}</tr></thead>
    <tbody>{inspected.slice(page*15,page*15+15).map((r,k)=>{const i=k+page*15,idx=i+(header?1:0);return <tr key={idx}><td><input type="checkbox" aria-label={t('Selecionar linha','Select row')+' '+(idx+1)} disabled={!r.ok} checked={r.ok&&(choices[i]??!r.existingId)} onChange={e=>setChoices({...choices,[i]:e.target.checked})}/></td><td>{r.ok?(r.existingId?t('Atualizar','Update')+' '+r.existingId:r.opening?t('Abertura documentada','Documented opening'):r.unresolved?t('Custo pendente','Cost pending'):t('Criar','Create')):message(r.code)}</td>{Array.from({length:width},(_,j)=><td key={j}><input className={input+' w-28'} aria-label={(idx+1)+' / '+(j+1)} value={rows[idx][j]??''} maxLength={limits.cell} onChange={e=>{const next=rows.map((v,n)=>n===idx?[...v]:v);next[idx][j]=e.target.value;setRows(next);setChoices({})}}/></td>)}</tr>})}</tbody></table></div>
    <button className={button} disabled={!page} onClick={()=>setPage(page-1)}>←</button> {page+1}/{Math.max(1,Math.ceil(mapped.length/15))} <button className={button} disabled={(page+1)*15>=mapped.length} onClick={()=>setPage(page+1)}>→</button>
    {ambiguous&&<p role="alert">{t('Mapeie cada campo uma vez.','Map each field once.')}</p>}
    <button className={button} disabled={!selected.length||ambiguous} onClick={()=>submit({kind:'products',locale:loc,source,sheet:sheet.name,selected})}>{t('Revisar importação','Review import')} ({selected.length})</button>
  </section>
}
function BusinessForm({data,submit}:{data:AppData;submit:Submit}){
  const [kind,setKind]=useState('customer'),[name,setName]=useState(''),[email,setEmail]=useState(''),[product,setProduct]=useState(''),[party,setParty]=useState(''),[qty,setQty]=useState('1'),[price,setPrice]=useState(''),[due,setDue]=useState('')
  const contact=kind==='customer'||kind==='supplier'
  const labels={customer:t('Cliente','Customer'),supplier:t('Fornecedor','Supplier'),sale:t('Venda a prazo','Credit sale'),purchase:t('Compra a receber','Purchase awaiting delivery'),inventory:t('Revisar estoque','Review inventory')}
  return <section className="grid gap-2">
    <select aria-label={t('Operação','Operation')} className={input} value={kind} onChange={e=>{setKind(e.target.value);setParty('')}}>{Object.entries(labels).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
    {contact?<><input className={input} aria-label={t('Nome','Name')} placeholder={t('Nome','Name')} value={name} onChange={e=>setName(e.target.value)}/><input className={input} aria-label="Email" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)}/></>:<>
    <select aria-label={t('Produto','Product')} className={input} value={product} onChange={e=>setProduct(e.target.value)}><option value="">{t('Selecione um produto','Select a product')}</option>{data.products.filter(v=>v.environment==='mainnet').map(v=><option value={v.id} key={v.id}>{v.name} · {v.sku}</option>)}</select>
    {kind==='inventory'?<p>{data.products.find(p=>p.id===product)?.stock} · <a href="/stock">{t('Conferir movimento no estoque','Review movement in Inventory')}</a></p>:<>
    <select aria-label={t('Contato','Contact')} className={input} value={party} onChange={e=>setParty(e.target.value)}><option value="">{t('Selecione um contato','Select a contact')}</option>{data.contacts.filter(v=>v.environment==='mainnet'&&v.kind===(kind==='sale'?'customer':'supplier')).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select>
    <label>{t('Quantidade','Quantity')} <input className={input} value={qty} onChange={e=>setQty(e.target.value)}/></label>
    <label>{t('Valor unitário','Unit amount')} ({data.settings.currency}) <input className={input} value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <label>{t('Vencimento','Due date')} <input className={input} type="date" value={due} onChange={e=>setDue(e.target.value)}/></label></>}
    </>}
    {kind!=='inventory'&&<button className={button} onClick={()=>submit(contact?{kind:kind,name,email}:{kind:kind as 'sale'|'purchase',product,party,quantity:qty,unitPrice:price,due})}>{t('Preparar operação','Prepare operation')}</button>}
  </section>
}
export function EnterpriseDesk({scope,thread,onExcerpt,documentsOnly=false}:{documentsOnly?:boolean;scope:string;thread:string;onExcerpt?:(text:string)=>void}){
  const {data}=useCommittedStore(),[open,setOpen]=useState(false),[docs,setDocs]=useState<Attachment[]>([]),[selected,setSelected]=useState(''),[sheet,setSheet]=useState(0),[query,setQuery]=useState('')
  const [tab,setTab]=useState('docs'),[plan,setPlan]=useState<Plan|null>(null),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false)
  const alive=useRef(true),inFlight=useRef(false)
  const [retryFile,setRetryFile]=useState<File|null>(null)
  const [state,setState]=useState(initialAttachments)
  const [lifecycle]=useState(()=>new AttachmentLifecycle(setState))
  const version=useRef(0)
  const working=['selected','validating','processing','saving','removing'].includes(state.phase)
  const unavailable=busy||working
  useEffect(()=>{
    alive.current=true
    const revision=++version.current
    const hydration=new AbortController()
    void attachments(scope,thread,undefined,hydration.signal).then(list=>{
      if(!hydration.signal.aborted&&revision===version.current){setDocs(list);setState({id:0,phase:list.length?'ready':'empty',name:list[0]?.name??''})}
    }).catch(()=>{if(!hydration.signal.aborted&&revision===version.current)setFeedback(message('storage'))})
    return()=>{hydration.abort();alive.current=false;lifecycle.invalidate()}
  },[scope,thread,lifecycle])
  async function task(fn:()=>Promise<void>){
    if(inFlight.current||working)return
    inFlight.current=true;setBusy(true);setFeedback('')
    try{await fn()}catch(e){if(alive.current)setFeedback(msg(e))}finally{inFlight.current=false;if(alive.current)setBusy(false)}
  }
  async function upload(files:File[]){
    if(!files.length||inFlight.current||plan)return
    version.current++
    const op=lifecycle.begin('selected',files[0].name)
    let name=files[0].name
    setFeedback('')
    try{
      if(files.length>limits.files)throw Error('limit')
      for(const file of files){
        name=file.name
        if(!lifecycle.step(op.id,'validating',name))return
        setRetryFile(file)
        if(!file.size||file.size>limits.bytes)throw Error('limit')
        lifecycle.step(op.id,'processing',name)
        const doc=await extract(file)
        if(!lifecycle.current(op.id))return
        if(currentScope((await readState()).data)!==scope)throw Error('denied')
        if(!lifecycle.step(op.id,'saving',name))return
        const list=await attachments(scope,thread,{add:doc},op.signal)
        if(!lifecycle.current(op.id))return
        setDocs(list);setSelected(doc.id);setSheet(0);setQuery('');setRetryFile(null)
      }
      lifecycle.step(op.id,'ready',name)
    }catch(e){if(lifecycle.step(op.id,'failed',name))setFeedback(msg(e))}
  }
  async function remove(doc:Attachment){
    if(inFlight.current||plan)return
    version.current++
    const op=lifecycle.begin('removing',doc.name)
    setFeedback('');setRetryFile(null)
    try{
      const list=await attachments(scope,thread,{remove:doc.id},op.signal)
      if(!lifecycle.current(op.id))return
      const next=list.find(d=>d.id===selected)??list[0]
      setDocs(list);setSelected(next?.id??'');setSheet(0);setQuery('')
      lifecycle.step(op.id,next?'ready':'empty',next?.name??'')
    }catch(e){if(lifecycle.step(op.id,'failed',doc.name))setFeedback(msg(e))}
  }
  const statuses:Record<AttachmentPhase,string>={
    empty:t('Nenhum anexo','No attachments'),selected:t('Selecionado','Selected'),validating:t('Validando','Validating'),
    processing:t('Processando','Processing'),saving:t('Salvando','Saving'),ready:t('Pronto','Ready'),failed:t('Falha','Failed'),
    removing:t('Removendo','Removing'),canceled:t('Cancelado','Canceled'),
  }
  const prepare:Submit=(a)=>{void task(async()=>{const base=await readState();if(JSON.stringify(base.data)!==JSON.stringify(data))throw Error('stale');const next=await review(base,scope,a);remember(scope,thread,next);setPlan(next)})}
  const doc=docs.find(d=>d.id===selected)??docs[0]
  const close=()=>{if(!inFlight.current&&!working){forget(scope,thread);setOpen(false);setPlan(null);setFeedback('')}}
  return <div className="shrink-0 px-3" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!unavailable&&!plan){setOpen(true);setTab('docs');void upload(Array.from(e.dataTransfer.files))}}}>
    <button className={button+' inline-flex items-center gap-2'} onClick={()=>{setOpen(true);void task(async()=>{if(documentsOnly)return;const saved=await resume(await readState(),scope,thread);if(saved?.plan){remember(scope,thread,saved.plan);setPlan(saved.plan)}else if(saved?.receipt){setFeedback(t('Gravado','Committed')+' · '+saved.receipt.id);forget(scope,thread)}})}}><Paperclip size={16}/>{t('Documentos e operações','Documents and operations')}</button>
    <Modal open={open} onClose={close} size="form" title={t('Documentos e operações','Documents and operations')}>
    <div className="space-y-3 text-sm" data-attachment-state={state.phase} data-attachment-operation={state.id}>
    {feedback&&<p role="status">{feedback}</p>}
    {busy&&<progress aria-label={t('Processando','Processing')}/>}
    {plan ? <section className="space-y-3"><h3>{t('Aguardando confirmação','Awaiting confirmation')}</h3><p>{plan.actor} · {plan.scope} · {plan.currency} · {t('Revisão','Revision')} {plan.revision}</p>
    <p>{t('Confira os dados. Produtos novos podem gerar estoque inicial e escrituração. Vendas a prazo geram recebíveis e baixam o estoque. Compras aguardam recebimento.','Review the data. New products can post opening stock and a journal entry. Credit sales create receivables and deduct stock. Purchases await receipt.')}</p>
    <ActionImpact plan={plan}/><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border border-line p-2">{JSON.stringify(JSON.parse(plan.serialized),null,2)}</pre>
    <button className={button} disabled={busy} onClick={()=>{forget(scope,thread);setPlan(null)}}>{t('Cancelar','Cancel')}</button>{' '}
    <button className={button} disabled={busy} onClick={()=>void task(async()=>{const receipt=await confirmEnterprise(plan);forget(scope,thread);setPlan(null);setFeedback(t('Gravado','Committed')+' · '+receipt.id)})}>{t('Confirmar gravação','Confirm and save')}</button></section>:<>
    <div className="flex flex-wrap gap-2">{[['docs',t('Documentos','Documents')],['ops',t('Operações','Operations')],['audit',t('Histórico','History')]].filter(([k])=>!documentsOnly||k==='docs').map(([k,v])=><button key={k} aria-pressed={k===tab} disabled={unavailable} className={button} onClick={()=>setTab(k)}>{v}</button>)}</div>
    {tab==='ops'?<BusinessForm data={data} submit={prepare}/>:tab==='audit'?<ul>{(data.enterpriseReceipts??[]).filter(r=>r.scope===scope).slice(-30).reverse().map(r=><li className="break-all" key={r.id}>{r.date} · {r.action.kind} · {r.actor} · {r.id} · {r.records.join(', ')}</li>)}</ul>:<>
    <label className="block rounded border border-dashed border-line p-3">{t('Selecionar ou soltar documentos','Select or drop documents')} · PDF, DOCX, TXT, CSV, XLSX · 2 MB
    <input className="block max-w-full disabled:opacity-50 disabled:cursor-not-allowed" type="file" multiple disabled={unavailable} accept=".txt,.csv,.docx,.pdf,.xlsx" onChange={e=>{if(!e.currentTarget.disabled)void upload(Array.from(e.target.files??[]));e.target.value=''}}/></label>
    <p aria-live="polite" className="text-xs text-subtle">{statuses[state.phase]}{state.name?' · '+state.name:''}</p>
    {state.phase==='processing'&&<button className={button} onClick={()=>{lifecycle.step(state.id,'canceled',state.name);setRetryFile(null)}}>{t('Cancelar processamento','Cancel processing')}</button>}
    {retryFile&&!unavailable&&<button className={button} onClick={()=>{if(retryFile)void upload([retryFile])}}>{t('Tentar novamente','Retry')}</button>}
    {docs.map(d=><div key={d.id} className="flex items-center justify-between gap-2"><button disabled={unavailable} className="min-w-0 truncate disabled:opacity-50" onClick={()=>{setSelected(d.id);setSheet(0);setQuery('')}}>{d.name} · {d.format.toUpperCase()} · {d.size} B</button><button className={button} disabled={busy||state.phase==='removing'||state.phase==='saving'} aria-label={t('Remover','Remove')+' '+d.name} onClick={()=>void remove(d)}>{t('Remover','Remove')}</button></div>)}
    {doc&&!working&&<section className="space-y-3" key={doc.id}><p className="break-all">{doc.name} · SHA-256 {doc.id}</p>
    {onExcerpt && <Excerpt key={doc.id+':'+sheet} doc={doc} sheet={sheet} share={text=>{close();onExcerpt(text)}}/>}
    {!doc.sheets.length?<><label>{t('Buscar trechos no documento','Find passages in the document')} <input className={input} value={query} onChange={e=>setQuery(e.target.value)}/></label><pre className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words">{doc.text.split(/\n|(?<=[.!?])\s+/).filter(s=>s.trim()&&s.toLowerCase().includes(query.toLowerCase().trim())).slice(0,10).join('\n').slice(0,4000)||t('Nenhum trecho encontrado','No matching passage')}</pre></>:<>
    <select aria-label={t('Planilha','Worksheet')} className={input} value={sheet} onChange={e=>setSheet(Number(e.target.value))}>{doc.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select>
    {documentsOnly && <pre className="max-h-60 overflow-auto">{JSON.stringify(doc.sheets[sheet]?.rows.slice(0,15),null,2)}</pre>}
    {!documentsOnly&&doc.sheets[sheet]&&<Grid key={doc.id+sheet} sheet={doc.sheets[sheet]} data={data} submit={prepare} source={doc.id}/>}</>}</section>}
    </>}</>}
    </div></Modal></div>
}

function Excerpt({doc,sheet,share}:{doc:Attachment;sheet:number;share:(value:string)=>void}){
  const [text,setText]=useState('')
  const [purpose,setPurpose]=useState(0)
  const prompts=[
    t('Analise este trecho autorizado.','Analyze this authorized excerpt.'),
    t('Resuma com citações.','Summarize with quotations.'),
    t('Extraia campos da fatura ou recibo. Indique lacunas.','Extract invoice or receipt fields and flag gaps.'),
    t('Compare valores e períodos da demonstração. Indique inconsistências.','Compare statement amounts and periods. Flag inconsistencies.'),
    t('Identifique obrigações, prazos e pontos do contrato para revisão.','Identify contractual obligations, deadlines and points for review.')
  ]
  const source=doc.sheets.length ? JSON.stringify(doc.sheets[sheet]?.rows[0]??[]) : doc.text
  return <section className="grid gap-1">
    {!doc.sheets.length&&<label>{t('Objetivo','Purpose')} <select className={input} value={purpose} onChange={e=>setPurpose(Number(e.target.value))}>{prompts.map((x,i)=><option key={x} value={i}>{x}</option>)}</select></label>}
    <label>{t('Trecho para análise externa pela June','Excerpt for external analysis by June')}
      <textarea className={input+' block w-full'} maxLength={1200} value={text} onChange={e=>setText(e.target.value)}/>
    </label>
    {doc.sheets.length>0 && source.length<=1200 && <button className={button} onClick={()=>setText(source)}>{t('Usar apenas os cabeçalhos','Use column headers only')}</button>}
    <p>{t('Copie apenas o trecho necessário ou o cabeçalho. Confira os dados antes de enviar a mensagem à June.','Copy only the required excerpt or header. Review the data before sending the message to June.')}</p>
    <button className={button} disabled={!text.trim()||!source.includes(text)} onClick={()=>share((doc.sheets.length?t('Sugira o mapeamento das colunas para revisão.','Suggest column mapping for review.'):prompts[purpose])+' '+JSON.stringify({source:doc.id.slice(0,24),...(doc.sheets.length?{sheetIndex:sheet}:{}),excerpt:text}))}>
      {t('Autorizar trecho e revisar mensagem','Authorize excerpt and review message')}</button>
  </section>
}
