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
import { attachments } from '@/lib/enterprise/attachments'
import { classify, columns, limits, mapHeaders, message, type Field, type NumericLocale, type Row, type Sheet } from '@/lib/enterprise/sheet'
import type { AppData } from '@/lib/types'

const input='min-w-0 max-w-full rounded border border-line bg-panel p-2 text-ink'
const button='rounded border border-line px-3 py-2 text-sm text-ink hover:bg-fill/5 disabled:opacity-50'
const caption=(f:Field)=>getLang()==='pt'?columns[f][1]:columns[f][0]
const msg=(e:unknown)=>message(e instanceof Error?e.message:'storage')
type Submit=(action:EnterpriseAction)=>void
function Grid({sheet,data,source,submit}:{sheet:Sheet;data:AppData;source:string;submit:Submit}){
  const [header,setHeader]=useState(true),[mapping,setMapping]=useState(()=>mapHeaders(sheet.rows[0]??[]))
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
export function EnterpriseDesk({scope,thread}:{scope:string;thread:string}){
  const {data}=useCommittedStore(),[open,setOpen]=useState(false),[docs,setDocs]=useState<Attachment[]>([]),[selected,setSelected]=useState(''),[sheet,setSheet]=useState(0),[query,setQuery]=useState('')
  const [tab,setTab]=useState('docs'),[plan,setPlan]=useState<Plan|null>(null),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false)
  const alive=useRef(true),inFlight=useRef(false)
  const [retryFile,setRetryFile]=useState<File|null>(null)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  useEffect(()=>{let active=true;void attachments(scope,thread).then(x=>{if(active)setDocs(x)}).catch(()=>{if(active)setFeedback(message('storage'))});return()=>{active=false}},[scope,thread])
  async function task(fn:()=>Promise<void>){
    if(inFlight.current)return;inFlight.current=true;setBusy(true);setFeedback('')
    try{await fn()}catch(e){if(alive.current)setFeedback(msg(e))}finally{inFlight.current=false;if(alive.current)setBusy(false)}
  }
  function upload(files:File[]){void task(async()=>{
    if(files.length>limits.files||files.length+docs.length>limits.files)throw Error('limit')
    for(const file of files){setRetryFile(file);setFeedback(t('Extraindo','Extracting')+' '+file.name)
      const doc=await extract(file)
      if(!alive.current||currentScope((await readState()).data)!==scope)throw Error('stale')
      const list=await attachments(scope,thread,{add:doc});setDocs(list);setSelected(doc.id);setSheet(0);setRetryFile(null)}
    setFeedback('')
  })}
  const prepare:Submit=(a)=>{void task(async()=>{const base=await readState();if(JSON.stringify(base.data)!==JSON.stringify(data))throw Error('stale');const next=await review(base,scope,a);remember(scope,thread,next);setPlan(next)})}
  const doc=docs.find(d=>d.id===selected)??docs[0]
  const close=()=>{if(!inFlight.current){forget(scope,thread);setOpen(false);setPlan(null);setFeedback('')}}
  return <div className="shrink-0 px-3" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy&&!plan){setOpen(true);setTab('docs');upload(Array.from(e.dataTransfer.files))}}}>
    <button className={button+' inline-flex items-center gap-2'} onClick={()=>{setOpen(true);void task(async()=>{const saved=await resume(await readState(),scope,thread);if(saved?.plan){remember(scope,thread,saved.plan);setPlan(saved.plan)}else if(saved?.receipt){setFeedback(t('Gravado','Committed')+' · '+saved.receipt.id);forget(scope,thread)}})}}><Paperclip size={16}/>{t('Documentos e operações','Documents and operations')}</button>
    <Modal open={open} onClose={close} size="form" title={t('Documentos e operações','Documents and operations')}>
    <div className="space-y-3 text-sm">
    {feedback&&<p role="status">{feedback}</p>}
    {busy&&<progress aria-label={t('Processando','Processing')}/>}
    {plan ? <section className="space-y-3"><h3>{t('Aguardando confirmação','Awaiting confirmation')}</h3><p>{plan.actor} · {plan.scope} · {plan.currency} · {t('Revisão','Revision')} {plan.revision}</p>
    <p>{t('Confira os dados. Produtos novos podem gerar estoque inicial e escrituração. Vendas a prazo geram recebíveis e baixam o estoque. Compras aguardam recebimento.','Review the data. New products can post opening stock and a journal entry. Credit sales create receivables and deduct stock. Purchases await receipt.')}</p>
    <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border border-line p-2">{JSON.stringify(JSON.parse(plan.serialized),null,2)}</pre>
    <button className={button} disabled={busy} onClick={()=>{forget(scope,thread);setPlan(null)}}>{t('Cancelar','Cancel')}</button>{' '}
    <button className={button} disabled={busy} onClick={()=>void task(async()=>{const receipt=await confirmEnterprise(plan);forget(scope,thread);setPlan(null);setFeedback(t('Gravado','Committed')+' · '+receipt.id)})}>{t('Confirmar gravação','Confirm and save')}</button></section>:<>
    <div className="flex flex-wrap gap-2">{[['docs',t('Documentos','Documents')],['ops',t('Operações','Operations')],['audit',t('Histórico','History')]].map(([k,v])=><button key={k} aria-pressed={k===tab} className={button} onClick={()=>setTab(k)}>{v}</button>)}</div>
    {tab==='ops'?<BusinessForm data={data} submit={prepare}/>:tab==='audit'?<ul>{(data.enterpriseReceipts??[]).filter(r=>r.scope===scope).slice(-30).reverse().map(r=><li className="break-all" key={r.id}>{r.date} · {r.action.kind} · {r.actor} · {r.id} · {r.records.join(', ')}</li>)}</ul>:<>
    <label className="block rounded border border-dashed border-line p-3">{t('Selecionar ou soltar documentos','Select or drop documents')} · PDF, DOCX, TXT, CSV, XLSX · 2 MB
    <input className="block max-w-full" type="file" multiple disabled={busy} accept=".txt,.csv,.docx,.pdf,.xlsx" onChange={e=>{upload(Array.from(e.target.files??[]));e.target.value=''}}/></label>
    {retryFile&&!busy&&<button className={button} onClick={()=>retryFile&&upload([retryFile])}>{t('Tentar novamente','Retry')}</button>}
    {docs.map(d=><div key={d.id} className="flex items-center justify-between gap-2"><button className="min-w-0 truncate" onClick={()=>{setSelected(d.id);setSheet(0);setQuery('')}}>{d.name} · {d.format.toUpperCase()} · {d.size} B</button><button className={button} onClick={()=>void task(async()=>{setDocs(await attachments(scope,thread,{remove:d.id}));setSheet(0)})}>{t('Remover','Remove')}</button></div>)}
    {doc&&<section className="space-y-3" key={doc.id}><p className="break-all">{doc.name} · SHA-256 {doc.id}</p>
    {!doc.sheets.length?<><label>{t('Buscar trechos no documento','Find passages in the document')} <input className={input} value={query} onChange={e=>setQuery(e.target.value)}/></label><pre className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words">{doc.text.split(/\n|(?<=[.!?])\s+/).filter(s=>s.trim()&&s.toLowerCase().includes(query.toLowerCase().trim())).slice(0,10).join('\n').slice(0,4000)||t('Nenhum trecho encontrado','No matching passage')}</pre></>:<>
    <select aria-label={t('Planilha','Worksheet')} className={input} value={sheet} onChange={e=>setSheet(Number(e.target.value))}>{doc.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select>
    {doc.sheets[sheet]&&<Grid key={doc.id+sheet} sheet={doc.sheets[sheet]} data={data} submit={prepare} source={doc.id}/>}</>}</section>}
    </>}</>}
    </div></Modal></div>
}
