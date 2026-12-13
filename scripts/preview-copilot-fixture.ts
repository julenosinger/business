/** Loopback transport for browser tests. A disposable workerd/D1 instance handles every API request. */
import {build} from 'esbuild'
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http'
import type {AiDatabase} from '../server/edge/copilot'
import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
interface FixtureWorker {getD1Database(name:string):Promise<AiDatabase>;dispatchFetch(url:string,init:RequestInit):Promise<Response>;dispose():Promise<void>}
const {Miniflare}=await import(process.env.MINIFLARE_MODULE || 'miniflare') as {Miniflare:new(options:Record<string,unknown>)=>FixtureWorker}
const pilot=process.env.PILOT_TEST==='1'
const origin='https://work-ai-intelligence-2-3d-ju.estockmerge-ai-preview.pages.dev'
const lifecycle = pilot ? process.env.PILOT_TEST_LIFECYCLE : undefined
const continuous=pilot && process.env.PILOT_TEST_CONTINUOUS==='1'
const anchor=Date.now()-30*86400000
let shortSession = lifecycle === 'renew'
const model=pilot?'openai/gpt-6-luna':'fixture/browser'
const secret=randomUUID()
const profile=randomUUID()
const bundle=await build({stdin:{contents:"import {onRequest} from './functions/api/[[path]].ts'; export default {fetch:(request,env)=>onRequest({request,env})}",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',target:'es2022'})
const worker=new Miniflare({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2025-04-01',
  d1Databases:['AI_DB'],bindings:{CF_PAGES_BRANCH:pilot?'work/ai-intelligence-2.3d.3.1-preview-recovery':'work/ai-intelligence-2.3d-june-cloudflare',AI_PREVIEW_ORIGIN:origin,
    ...(pilot?{AI_PILOT_WINDOW:JSON.stringify({opens:Date.now()-10000,expires:Date.now()+(lifecycle==='expired'?-1000:3600000),previousRequests:0,previousMicroUsd:0,requests:20,perNetwork:5}),
      CF_PAGES_COMMIT_SHA:'local-only',AI_CATALOGUE_FREE:'1'}:{}),
    ...(continuous?{
      AI_PILOT_ACCESS:'continuous-v1',
      AI_PILOT_WINDOW:JSON.stringify({opens:anchor,expires:anchor+21600000,previousRequests:0,previousMicroUsd:0,requests:20,perNetwork:5}),
      AI_PILOT_SPEND:JSON.stringify({anchor,asOf:Date.now()-60000,requests:0,reservedMicroUsd:0,until:'until_revoked'}),
    }:{}),
    AI_PILOT_MAX_MICRO_USD:pilot?'200000':'4000',AI_PILOT_MAX_REQUESTS:pilot?'20':'4',JUNE_API_KEY:'fixture-only',GBOS_AI_PROVIDER:'june',
    JUNE_API_BASE_URL:'https://api.blockchain.info/ai/api/v1',JUNE_DEFAULT_MODEL:model,JUNE_MODEL_POLICY:JSON.stringify({[model]:pilot?10000:1000})},
  outboundService:async(r:Request)=>{
    if(r.url==='https://api.blockchain.info/ai/api/v1/models')return Response.json({data:[{id:model}]})
    if(r.url!=='https://api.blockchain.info/ai/api/v1/chat/completions')throw Error('unexpected fixture destination')
    const b=await r.json() as {messages:{content:string}[]}
    const question=b.messages[b.messages.length-1]?.content??''
    const file=question.match(/"source":"([a-f0-9]{24})"/)
    if(file && (question.includes('S0000') || question.includes('Product 0')))throw Error('data minimization failed')
    if(pilot && (b.messages[1]?.content.includes('monthlySales') || b.messages[1]?.content.includes('server_verified')))throw Error('unexpected ERP context')
    if(pilot && question==='Follow up' && !b.messages.some(m=>m.content==='First question'))throw Error('missing history')
    const content=file && question.includes('sheetIndex')?JSON.stringify({version:1,action:{kind:'map_sheet',source:file[1],sheetIndex:0,mapping:['sku','name','price']}}):question.includes('merchant')?JSON.stringify({version:1,action:{kind:'customer',name:'Synthetic merchant',email:''}}):question==='Follow up'?'Synthetic follow-up received.':'Synthetic excerpt received.'
    return Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:32,completion_tokens:12}})
  }})
const db=await worker.getD1Database('AI_DB')
for(const f of ['001-copilot.sql','002-proposals.sql']){
  const sql=await readFile(new URL('../infra/ai-preview/'+f,import.meta.url),'utf8')
  for(const statement of sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run()
}
if(!pilot){
const login=createHash('sha256').update(secret).digest('hex')
await db.prepare('INSERT INTO ai_members VALUES(?,?,?,?,?,1)').bind(login,'~'+profile,'local','browser-reviewer','["sales","cashFlow","intelligence","reconciliation","inventory"]').run()
await db.prepare('INSERT INTO ai_policy VALUES(?,?,?,?,?)').bind('~'+profile,model,'default',4000,4000).run()
await db.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(login,'customer').run()
await db.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(login,'map_sheet').run()
}
async function serve(req:IncomingMessage,res:ServerResponse){
  try {
    if(!req.url?.startsWith('/api/')){res.writeHead(404).end();return}
    const chunks:Buffer[]=[];for await(const c of req){if(!Buffer.isBuffer(c))throw Error('invalid chunk');chunks.push(c)}
    const headers=new Headers()
    for(const k of ['cookie','origin','content-type','x-gbos-csrf'])if(typeof req.headers[k]==='string')headers.set(k,req.headers[k])
    if(pilot)headers.set('cf-connecting-ip','192.0.2.8')
    const response=await worker.dispatchFetch(origin+req.url,{method:req.method,headers,body:chunks.length?Buffer.concat(chunks):undefined})
    if (shortSession && req.url==='/api/copilot/session' && response.ok) {
      shortSession=false
      await db.prepare('UPDATE ai_sessions SET expires=?').bind(Date.now()+60000).run()
    }
    res.writeHead(response.status,Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end()}
}
const server=createServer((req,res)=>{void serve(req,res)})
server.listen(0,'127.0.0.1',()=>{const addr=server.address();if(addr && typeof addr!=='string')console.log(JSON.stringify({port:addr.port,origin,...(pilot?{}:{profile,secret})}))})
process.on('SIGTERM',()=>{server.close();void worker.dispose().then(()=>process.exit(0))})
