/** Loopback transport for browser tests. A disposable workerd/D1 instance handles every API request. */
import {build} from 'esbuild'
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http'
import type {AiDatabase} from '../server/edge/copilot'
import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
interface FixtureWorker {getD1Database(name:string):Promise<AiDatabase>;dispatchFetch(url:string,init:RequestInit):Promise<Response>;dispose():Promise<void>}
const {Miniflare}=await import(process.env.MINIFLARE_MODULE || 'miniflare') as {Miniflare:new(options:Record<string,unknown>)=>FixtureWorker}
const origin='https://browser.estockmerge-ai-preview.pages.dev'
const model='fixture/browser'
const secret=randomUUID()
const profile=randomUUID()
const bundle=await build({stdin:{contents:"import {onRequest} from './functions/api/[[path]].ts'; export default {fetch:(request,env)=>onRequest({request,env})}",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',target:'es2022'})
const worker=new Miniflare({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2025-04-01',
  d1Databases:['AI_DB'],bindings:{CF_PAGES_BRANCH:'work/ai-intelligence-2.3d-june-cloudflare',AI_PREVIEW_ORIGIN:origin,
    AI_PILOT_MAX_MICRO_USD:'4000',AI_PILOT_MAX_REQUESTS:'4',JUNE_API_KEY:'fixture-only',GBOS_AI_PROVIDER:'june',
    JUNE_API_BASE_URL:'https://api.blockchain.info/ai/api/v1',JUNE_DEFAULT_MODEL:model,JUNE_MODEL_POLICY:JSON.stringify({[model]:1000})},
  outboundService:async(r:Request)=>{
    if(r.url==='https://api.blockchain.info/ai/api/v1/models')return Response.json({data:[{id:model}]})
    if(r.url!=='https://api.blockchain.info/ai/api/v1/chat/completions')throw Error('unexpected fixture destination')
    const b=await r.json() as {messages:{content:string}[]}
    const question=b.messages[b.messages.length-1]?.content??''
    const file=question.match(/"source":"([a-f0-9]{24})"/)
    if(file && (question.includes('S0000') || question.includes('Product 0')))throw Error('data minimization failed')
    const content=file && question.includes('sheetIndex')?JSON.stringify({version:1,action:{kind:'map_sheet',source:file[1],sheetIndex:0,mapping:['sku','name','price']}}):question.includes('merchant')?JSON.stringify({version:1,action:{kind:'customer',name:'Synthetic merchant',email:''}}):'Synthetic excerpt received.'
    return Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:32,completion_tokens:12}})
  }})
const db=await worker.getD1Database('AI_DB')
for(const f of ['001-copilot.sql','002-proposals.sql']){
  const sql=await readFile(new URL('../infra/ai-preview/'+f,import.meta.url),'utf8')
  for(const statement of sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run()
}
const login=createHash('sha256').update(secret).digest('hex')
await db.prepare('INSERT INTO ai_members VALUES(?,?,?,?,?,1)').bind(login,'~'+profile,'local','browser-reviewer','["sales","cashFlow","intelligence","reconciliation","inventory"]').run()
await db.prepare('INSERT INTO ai_policy VALUES(?,?,?,?,?)').bind('~'+profile,model,'default',4000,4000).run()
await db.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(login,'customer').run()
await db.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(login,'map_sheet').run()
async function serve(req:IncomingMessage,res:ServerResponse){
  try {
    if(!req.url?.startsWith('/api/')){res.writeHead(404).end();return}
    const chunks:Buffer[]=[];for await(const c of req){if(!Buffer.isBuffer(c))throw Error('invalid chunk');chunks.push(c)}
    const headers=new Headers()
    for(const k of ['cookie','origin','content-type','x-gbos-csrf'])if(typeof req.headers[k]==='string')headers.set(k,req.headers[k])
    const response=await worker.dispatchFetch(origin+req.url,{method:req.method,headers,body:chunks.length?Buffer.concat(chunks):undefined})
    res.writeHead(response.status,Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end()}
}
const server=createServer((req,res)=>{void serve(req,res)})
server.listen(0,'127.0.0.1',()=>{const addr=server.address();if(addr && typeof addr!=='string')console.log(JSON.stringify({port:addr.port,profile,secret,origin}))})
process.on('SIGTERM',()=>{server.close();void worker.dispose().then(()=>process.exit(0))})
