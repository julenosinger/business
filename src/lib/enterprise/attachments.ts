import { limits } from './sheet'
import type { Attachment } from './documents'

/** One record per file. Check limits and update in the same transaction across tabs. */
export async function attachments(scope:string,thread:string,operation?:{add:Attachment}|{remove:string},signal?:AbortSignal):Promise<Attachment[]>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('gbos:copilot:documents:v1',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('documents',{keyPath:['scope','thread','id']}).createIndex('scope','scope')
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(Error('storage'))
  })
  try{return await new Promise<Attachment[]>((resolve,reject)=>{
    const tx=db.transaction('documents',operation?'readwrite':'readonly'),store=tx.objectStore('documents')
    const abort=()=>{try{tx.abort()}catch{/* Transaction has already finished. */}}
    signal?.addEventListener('abort',abort,{once:true})
    const request=store.index('scope').getAll(scope)
    let result:Attachment[]=[],failure:unknown
    request.onsuccess=()=>{
      try{
        const all=request.result as (Attachment&{thread:string;scope:string})[]
        result=all.filter(a=>a.thread===thread)
        if(operation&&'add' in operation){
          const item=operation.add
          if(result.some(a=>a.id===item.id))return
          if(result.length>=limits.files||all.length>=24||all.reduce((n,a)=>n+JSON.stringify(a).length,0)+JSON.stringify(item).length>4_000_000)throw Error('limit')
          store.add({...item,scope,thread});result=[...result,item]
        }else if(operation&&'remove' in operation){
          store.delete([scope,thread,operation.remove]);result=result.filter(a=>a.id!==operation.remove)
        }
      }catch(e){failure=e;tx.abort()}
    }
    tx.oncomplete=()=>{signal?.removeEventListener('abort',abort);resolve(result)}
    tx.onabort=()=>{signal?.removeEventListener('abort',abort);reject(failure instanceof Error?failure:Error('storage'))}
    if(signal?.aborted)abort()
  })}finally{db.close()}
}
