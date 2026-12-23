import { afterEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { nativeCopilot, type AiDatabase, type CopilotEnv } from '../server/edge/copilot'
import { juneOrigin } from '../server/edge/june'
import { previewOrigin, pilotModel, windowPolicy } from '../server/edge/pilot'
import { specialties } from '../src/lib/ai-contract'
const databases: Database[] = []
afterEach(() => {
  while (databases.length) databases.pop()!.close()
})
function sqlite() {
  const db = new Database(':memory:')
  databases.push(db)
  db.exec('PRAGMA foreign_keys=ON')
  db.exec(readFileSync(new URL('../infra/ai-preview/001-copilot.sql', import.meta.url), 'utf8'))
  const adapter = {
    prepare(sql: string) {
      const s = db.prepare(sql)
      return {
        first: async () => s.get(),
        bind(...args: (number | string | null)[]) {
          return {
            first: async () => s.get(...args),
            all: async () => ({ results: s.all(...args) }),
            run: async () => ({ meta: s.run(...args) }),
            execute: () => s.run(...args),
          }
        },
      }
    },
    batch: async (stmts: { execute(): unknown }[]) => db.transaction(() => stmts.map((stmt) => stmt.execute()))(),
  } as unknown as AiDatabase
  return { db, adapter }
}
function pilot(requests=4,perNetwork=3,reply='Fixture reply') {
  const {db,adapter}=sqlite()
  db.exec(readFileSync(new URL('../infra/ai-preview/002-proposals.sql',import.meta.url),'utf8'))
  const window={opens:Date.now()-10000,expires:Date.now()+60000,previousRequests:0,previousMicroUsd:0,requests,perNetwork}
  const env:CopilotEnv={
    CF_PAGES_BRANCH:'work/ai-intelligence-2.3d.2.1-open-copilot',CF_PAGES_COMMIT_SHA:'local-test',
    AI_DB:adapter, GBOS_AI_PROVIDER:'june', AI_PREVIEW_ORIGIN:previewOrigin,JUNE_DEFAULT_MODEL:pilotModel,
    JUNE_MODEL_POLICY:JSON.stringify({[pilotModel]:10000}), JUNE_API_KEY:crypto.randomUUID(),JUNE_API_BASE_URL:juneOrigin,
    AI_CATALOGUE_FREE:'1', AI_PILOT_MAX_MICRO_USD:'500000',AI_PILOT_MAX_REQUESTS:'50', AI_PILOT_WINDOW:JSON.stringify(window),
  }
  const calls:string[]=[]
  const send=(async (u:string,init:RequestInit)=>{
    if(u===juneOrigin+'/models')return Response.json({data:[{id:pilotModel}]})
    if(u!==juneOrigin+'/chat/completions')throw Error('unexpected destination')
    calls.push(String(init.body))
    return Response.json({choices:[{finish_reason:'stop',message:{content:reply}}]})
  }) as unknown as typeof fetch
  const workspace='~'+crypto.randomUUID()
  const ctx={version:2,org:'local',workspace,source:'browser_snapshot',environment:'mainnet',currency:'USDC',
    period:{from:'2026-12-01',to:'2026-12-03'},asOf:'2026-12-03T00:00:00.000Z',mode:'general',agent:'general',
    model:'',provider:'default',instructions:'',data:{}}
  function client(ip='192.0.2.4'){
    let cookie=''
    async function request(path:string,b?:unknown,headers:Record<string,string>={}){
      return nativeCopilot(new Request(previewOrigin+'/api/copilot/'+path,{
        method:b===undefined?'GET':'POST',headers:{'content-type':'application/json','cf-connecting-ip':ip,
          origin:previewOrigin,'x-gbos-csrf':'1',cookie,...headers},
        body:b===undefined?undefined:JSON.stringify(b),
      }),env,send)
    }
    async function start(){
      const r=await request('session',{workspace})
      expect(r.status).toBe(200)
      const value=r.headers.get('set-cookie')!
      expect(value).toContain('Secure; HttpOnly; SameSite=Strict')
      cookie=value.split(';')[0]
    }
    return {request,start}
  }
  const turn=()=>({id:crypto.randomUUID(),conversation:'pilot-conversation',context:ctx,message:'What is a forecast?'})
  return {db,client,ctx,turn,window,env,calls}
}
test('exact preview, branch, free catalogue, model policy and expiring window are all required',async()=>{
  const {env,window,client}=pilot()
  expect(windowPolicy(env,previewOrigin)).toBeTruthy()
  expect(windowPolicy(env,'https://estockmerge.com')).toBeNull()
  for(const patch of [{CF_PAGES_BRANCH:'main'},{AI_PILOT_WINDOW:undefined},{AI_CATALOGUE_FREE:'0'},
    {AI_PILOT_MAX_REQUESTS:'51'},{JUNE_MODEL_POLICY:JSON.stringify({[pilotModel]:10001})},
    {JUNE_MODEL_POLICY:JSON.stringify({[pilotModel]:9999})},
    {AI_PILOT_WINDOW:JSON.stringify({...window,expires:Date.now()-1})}]){
    expect(windowPolicy({...env,...patch},previewOrigin)).toBeNull()
  }
  env.AI_PILOT_WINDOW=undefined
  expect((await client().request('session',{})).status).toBe(403)
})
test('no client-chosen tenant or grants, CSRF and network checks, no administrator, logout and revocation',async()=>{
  const {env,client,ctx,window}=pilot()
  const c=client()
  for (const patch of [{'x-gbos-csrf':'0'},{origin:'https://example.test'},{'cf-connecting-ip':''}])
    expect((await c.request('session',{workspace:ctx.workspace},patch as Record<string,string>)).status).toBe(403)
  expect((await c.request('session',{workspace:ctx.workspace,admin:true})).status).toBe(400)
  await c.start()
  expect(await (await c.request('status')).json()).toMatchObject({synthetic:true,authenticated:true,administrator:false,remainingRequests:3})
  expect((await c.request('settings',{})).status).toBe(403)
  expect((await c.request('logout',{})).status).toBe(200)
  expect((await c.request('chat',{})).status).toBe(401)
  await c.start()
  env.AI_PILOT_WINDOW=JSON.stringify({...window,opens:window.opens+1})
  expect((await c.request('chat',{})).status).toBe(403)
})
test('mismatched ledger reconciliation and zero budget fail before provider use',async()=>{
  const {client,env,ctx,window,calls}=pilot()
  env.AI_PILOT_WINDOW=JSON.stringify({...window,previousRequests:1,previousMicroUsd:10000})
  expect((await client().request('session',{workspace:ctx.workspace})).status).toBe(409)
  env.AI_PILOT_MAX_MICRO_USD='0'
  expect((await client().request('session',{workspace:ctx.workspace})).status).toBe(429)
  expect(calls).toHaveLength(0)
})
test('public profile is not an identity, no cross-session memory or duplicate spend',async()=>{
  const {client,calls,db,turn}=pilot()
  const a=client(),b=client()
  await a.start()
  await b.start()
  const first={...turn(),message:'unique synthetic conversation A'}
  expect((await a.request('chat',first)).status).toBe(200)
  expect((await a.request('chat',first)).status).toBe(200)
  expect((await b.request('chat',first)).status).toBe(409)
  expect((await b.request('chat',turn())).status).toBe(200)
  expect(calls).toHaveLength(2)
  expect(calls[1]).not.toContain(first.message)
  expect(db.query('SELECT COUNT(DISTINCT tenant) AS n,SUM(reserved) AS cost FROM ai_runs').get()).toEqual({n:2,cost:20000})
})
test('unverified synthetic client cannot forward ERP context, change workspace or override models',async()=>{
  const {client,calls,ctx,turn}=pilot()
  const c=client()
  await c.start()
  for (const patch of [{instructions:'test'},{model:'other/model'},{workspace:'~'+crypto.randomUUID()},
    {org:'other',workspace:undefined},{mode:'inventory',agent:'template:inventory',data:{inventory:{products:1,belowMinimum:0,inventoryValueMinor:'4800000'}}}])
    expect((await c.request('chat',{...turn(),context:{...ctx,...patch}})).ok).toBe(false)
  expect((await c.request('chat',{...turn(),report:{}})).status).toBe(403)
  expect(calls).toHaveLength(0)
})
test('atomic last request, cross-session network quota, then global exhaustion',async()=>{
  const {client,turn,calls}=pilot(2,1)
  const a=client(),b=client(),c=client('192.0.2.8'),d=client('192.0.2.9')
  for (const user of [a,b,c,d]) await user.start()
  for(const pair of [[a,b],[c,d]]){
    const responses=await Promise.all(pair.map(u=>u.request('chat',turn())))
    expect(responses.map(r=>r.status).sort()).toEqual([200,429])
    expect(await responses.find(r=>r.status===429)!.json()).toMatchObject({error:'budget_exhausted'})
  }
  expect(calls).toHaveLength(2)
})
test('all twelve existing specialist templates can converse without granting ERP reads',async()=>{
  const {client,turn,ctx,calls}=pilot(12,3)
  expect(specialties).toHaveLength(12)
  for(const [i,mode] of specialties.entries()){
    const c=client('192.0.2.'+(i+1))
    await c.start()
    const r=await c.request('chat',{...turn(),context:{...ctx,mode,agent:'template:'+mode}})
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({receipt:{agent:'template:'+mode,model:pilotModel,capabilities:[]}})
  }
  expect(calls).toHaveLength(12)
})

test('enterprise alias supports the same trial, revocation and safe policy suggestions',async()=>{
  const {client,env,window,calls,turn}=pilot()
  env.CF_PAGES_BRANCH='work/ai-intelligence-2.3d.3-enterprise-integration'
  env.JUNE_TASK_POLICY=JSON.stringify({finance:pilotModel,audit:'unapproved/model'})
  const c=client()
  await c.start()
  const state=await (await c.request('status')).json()
  expect(state.windowEnds).toBe(new Date(window.expires).toISOString())
  expect(state.recommendations).toEqual({finance:pilotModel})
  env.AI_PILOT_WINDOW=undefined
  expect((await c.request('chat',turn())).status).toBe(403)
  expect(calls).toHaveLength(0)
})
test('deployment redirect is pinned to the dedicated preview, never production or another site',async()=>{
  const {canonicalPreview}=await import('../src/lib/june-contract')
  expect(canonicalPreview(new URL('https://9abcdef0.estockmerge-ai-preview.pages.dev/chatbot?mode=tools'))).toBe(previewOrigin+'/chatbot?mode=tools')
  for(const domain of ['estockmerge.com','example.pages.dev','9abcdef0.estockmerge-ai-preview.pages.dev.invalid'])expect(canonicalPreview(new URL('https://'+domain))).toBeNull()
})
test('an API secret spanning SSE frames is never emitted',async()=>{
  const {env}=pilot()
  const {completion}=await import('../server/edge/june')
  env.JUNE_STREAMING='1'
  const key=env.JUNE_API_KEY!
  const stream=['hello ',key.slice(0,13),key.slice(13)].map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n').join('')
  const sent:string[]=[]
  await expect(completion(env,pilotModel,[],new AbortController().signal,s=>sent.push(s),(async()=>new Response(stream,{headers:{'content-type':'text/event-stream'}})) as unknown as typeof fetch)).rejects.toThrow()
  expect(sent.join('')).toBe('hello ')
})
test('each template narrows action scope independently of local owner labels',async()=>{
  const {permitsProposal}=await import('../src/lib/enterprise/june-proposal')
  for(const mode of specialties){
    const agent='template:'+mode
    expect(permitsProposal(agent,{kind:'customer',name:'Fixture',email:''})).toBe(mode==='sales')
    expect(permitsProposal(agent,{kind:'supplier',name:'Fixture',email:''})).toBe(mode==='procurement')
    expect(permitsProposal(agent,{kind:'map_sheet',sheetIndex:0,mapping:['sku'],source:'x'})).toBe(mode==='inventory')
  }
  expect(permitsProposal('unknown')).toBe(false)
})

test('sales proposal is scoped to the session and action grant, revocation blocks final confirmation',async()=>{
  const {sha}=await import('../server/edge/june')
  const action={kind:'customer',name:'Sample',email:''}
  const response=JSON.stringify({version:1,action})
  for(const mode of ['sales','inventory']){
    const {db,client,turn,ctx}=pilot(3,3,response)
    const c=client()
    await c.start()
    const point={revision:3,generation:1}
    const body={...turn(),context:{...ctx,mode,agent:'template:'+mode},reviewPoint:point}
    expect((await c.request('chat',body)).status).toBe(200)
    const digest=await sha(JSON.stringify(action))
    const authorization={workspace:ctx.workspace,org:ctx.org,id:body.id,conversation:body.conversation,environment:'mainnet',digest,point}
    expect((await c.request('authorize',authorization)).status).toBe(mode==='sales'?200:403)
    expect((await c.request('authorize',{...authorization,point:{revision:4,generation:1}})).status).toBe(403)
    db.exec("DELETE FROM ai_action_grants WHERE kind='customer'")
    expect((await c.request('authorize',{...authorization,commitDigest:digest})).status).toBe(403)
  }
})
test('expired trial automatically accepts a fresh isolated session and never replays old memory',async()=>{
  const {db,client,turn,calls}=pilot()
  const c=client()
  await c.start()
  expect((await c.request('chat',{...turn(),message:'First isolated message'})).status).toBe(200)
  db.exec('UPDATE ai_sessions SET expires=0')
  expect((await c.request('chat',turn())).status).toBe(401)
  expect(await (await c.request('status')).json()).toMatchObject({automaticSession:true})
  await c.start()
  expect((await c.request('chat',turn())).status).toBe(200)
  expect(calls).toHaveLength(2)
  expect(calls[1]).not.toContain('First isolated message')
})

test('dedicated aliases preserve route, query and fragment without loops or production redirects',async()=>{
  const {canonicalPreview}=await import('../src/lib/june-contract')
  const route='/chatbot?agent=template%3Ainventory#history'
  for(const label of ['work-comparison','1234abcd','feature-copilot-31'])
    expect(canonicalPreview(new URL('https://'+label+'.estockmerge-ai-preview.pages.dev'+route))).toBe(previewOrigin+route)
  for(const domain of [previewOrigin,'http://demo.estockmerge-ai-preview.pages.dev','https://demo.estockmerge-ai-preview.pages.dev:8443',
    'https://estockmerge-ai-preview.pages.dev','https://work.global-business-os-746.pages.dev','https://estockmerge.com'])
    expect(canonicalPreview(new URL(domain+route))).toBeNull()
})
test('diagnostics distinguish missing and expired windows from policy failures without new sessions or spend',async()=>{
  const {client,window,env,db,calls}=pilot()
  env.CF_PAGES_BRANCH='work/ai-intelligence-2.3d.3.1-preview-recovery'
  const valid={...env}
  const c=client()
  expect(await (await c.request('status')).json()).toMatchObject({automaticSession:true})
  for(const [issue,patch] of Object.entries({
    window_missing:{AI_PILOT_WINDOW:undefined},window_invalid:{AI_PILOT_WINDOW:'{'},
    window_expired:{AI_PILOT_WINDOW:JSON.stringify({...window,expires:Date.now()-1})},
    window_pending:{AI_PILOT_WINDOW:JSON.stringify({...window,opens:Date.now()+40000})},
    runtime_missing:{AI_DB:undefined},origin_mismatch:{AI_PREVIEW_ORIGIN:'https://example.org'},
    reservation_mismatch:{JUNE_MODEL_POLICY:'{}'},model_mismatch:{JUNE_DEFAULT_MODEL:'wrong'},
    catalogue_not_authorized:{AI_CATALOGUE_FREE:'0'},
  })){
    Object.assign(env,valid,patch)
    const status=await (await c.request('status')).json()
    expect(status.pilotIssue).toBe(issue)
    expect(status.automaticSession).toBeUndefined()
    expect(JSON.stringify(status)).not.toContain(valid.JUNE_API_KEY!)
  }
  Object.assign(env,valid,{JUNE_MODEL_POLICY:'{'})
  expect((await (await c.request('status')).json()).pilotIssue).toBe('reservation_mismatch')
  Object.assign(env,valid,{AI_PILOT_WINDOW:JSON.stringify({...window,previousRequests:1})})
  expect((await (await c.request('status')).json()).pilotIssue).toBe('history_mismatch')
  Object.assign(env,valid,{AI_PILOT_MAX_MICRO_USD:'9999'})
  expect((await (await c.request('status')).json()).state).toBe('budget_exhausted')
  expect(db.query('SELECT COUNT(*) AS n FROM ai_sessions').get()).toEqual({n:0})
  expect(calls).toHaveLength(0)
})
test('same authorized session renews once before expiry, bounded by existing consent; CSRF and scope still enforced',async()=>{
  const {client,ctx,window,env,db,calls}=pilot()
  const c=client()
  window.expires=Date.now()+900000
  env.AI_PILOT_WINDOW=JSON.stringify(window)
  await c.start()
  db.query('UPDATE ai_sessions SET expires=?').run(Date.now()+30000)
  const prior=await (await c.request('status')).json()
  expect(prior.renewSession).toBe(true)
  const args={workspace:ctx.workspace}
  expect((await c.request('session',args,{'x-gbos-csrf':'0'})).status).toBe(403)
  expect((await c.request('session',{workspace:'~'+crypto.randomUUID()})).status).toBe(403)
  const responses=await Promise.all([c.request('session',args),c.request('session',args)])
  expect(responses.filter(r=>r.headers.has('set-cookie'))).toHaveLength(1)
  const renewed=await (await c.request('status')).json()
  expect(renewed.sessionView).toBe(prior.sessionView)
  expect(renewed.renewSession).toBeUndefined()
  expect(db.query('SELECT COUNT(*) AS n FROM ai_members').get()).toEqual({n:1})
  const {expires}=db.query('SELECT expires FROM ai_sessions').get() as {expires:number}
  expect(expires).toBeLessThanOrEqual(window.expires)
  expect(expires).toBeGreaterThan(Date.now()+800000)
  env.AI_PILOT_WINDOW=JSON.stringify({...window,expires:Date.now()-1})
  expect((await (await c.request('status')).json()).pilotIssue).toBe('window_expired')
  expect((await c.request('session',args)).status).toBe(403)
  expect(calls).toHaveLength(0)
})
test('a separately authorized replacement window only allows a fresh sandbox',async()=>{
  const {client,window,env,turn}=pilot()
  const c=client()
  await c.start()
  const prior=await (await c.request('status')).json()
  env.AI_PILOT_WINDOW=JSON.stringify({...window,opens:window.opens+1})
  expect((await c.request('chat',turn())).status).toBe(403)
  expect((await (await c.request('status')).json()).automaticSession).toBe(true)
  await c.start()
  expect((await (await c.request('status')).json()).sessionView).not.toBe(prior.sessionView)
})
test('no new admission or renewed allowance after exhaustion, even after cookie loss',async()=>{
  const {client,ctx,db,turn,calls}=pilot(1,1)
  const a=client()
  await a.start()
  expect((await a.request('chat',turn())).status).toBe(200)
  const b=client()
  expect(await (await b.request('status')).json()).toMatchObject({state:'budget_exhausted',authenticated:false})
  expect((await b.request('session',{workspace:ctx.workspace})).status).toBe(429)
  expect(db.query('SELECT COUNT(*) AS n FROM ai_sessions').get()).toEqual({n:1})
  expect(calls).toHaveLength(1)
})

// Synthetic ledger matching the audited count and aggregate, no hosted IDs.
function continuous() {
  const fixture=pilot(20,10)
  const {window,env,db}=fixture
  const now=Date.now()
  const opens=now-30*86400000
  Object.assign(window,{opens,expires:opens+6*3600000,previousRequests:1,previousMicroUsd:10000})
  const grant={anchor:opens,asOf:now-10000,requests:6,reservedMicroUsd:60000,until:'until_revoked'}
  Object.assign(env,{AI_PILOT_WINDOW:JSON.stringify(window),AI_PILOT_ACCESS:'continuous-v1',
    AI_PILOT_SPEND:JSON.stringify(grant),CF_PAGES_BRANCH:'work/ai-intelligence-2.3d.3.1-continuous-copilot'})
  const network='pilot:'+new Bun.CryptoHasher('sha256').update(opens+'|192.0.2.4').digest('hex').slice(0,32)+':'
  for(let i=0;i<6;i++){
    db.query("INSERT INTO ai_runs VALUES ('fixture',?,?,'fixture','hash','general','[]',?,?,10000,?,NULL,NULL,NULL,NULL,'old')")
      .run(i?network+'prior':'enrolled','prior-'+i,pilotModel,opens+(i||-1),i===3?'uncertain':'complete')
  }
  const sums=()=>db.query('SELECT COUNT(*) n,SUM(reserved) micro FROM ai_runs').get()
  return {...fixture,grant,sums,network}
}
test('continuous admission survives an old window and renews without resetting network or ledger',async()=>{
  const {client,turn,db,ctx,sums,calls}=continuous()
  const c=client()
  expect((await (await c.request('status')).json()).automaticSession).toBe(true)
  await c.start()
  const before=await (await c.request('status')).json()
  expect(before.remainingRequests).toBe(5)
  expect(before.windowEnds).toBeUndefined()
  expect((await c.request('chat',turn())).status).toBe(200)
  db.query('UPDATE ai_sessions SET expires=?').run(Date.now()+60000)
  expect((await (await c.request('status')).json()).renewSession).toBe(true)
  expect((await c.request('session',{workspace:ctx.workspace})).status).toBe(200)
  expect(await (await c.request('status')).json()).toMatchObject({remainingRequests:4,sessionView:before.sessionView})
  const fresh=client()
  await fresh.start()
  const after=await (await fresh.request('status')).json()
  expect(after.sessionView).not.toBe(before.sessionView)
  expect(after.remainingRequests).toBe(4)
  expect(sums()).toEqual({n:7,micro:70000})
  expect(calls).toHaveLength(1)
})
test('access never grants spend, revocation and expiry block even an open cookie, no dispatch',async()=>{
  const {client,env,grant,turn,calls,sums}=continuous()
  const c=client()
  env.AI_PILOT_SPEND=undefined
  await c.start()
  for(const [raw,issue] of [
    [undefined,'spending_closed'],['revoked','spending_closed'],['{}','spending_invalid'],
    [JSON.stringify({...grant,until:Date.now()-1}),'spending_expired'],
    [JSON.stringify({...grant,anchor:grant.anchor+1}),'spending_invalid'],
    [JSON.stringify({...grant,until:null}),'spending_invalid'],
    [JSON.stringify({...grant,asOf:Date.now()+100000}),'spending_invalid'],
  ]){
    env.AI_PILOT_SPEND=raw
    expect(await (await c.request('status')).json()).toMatchObject({authenticated:true,pilotIssue:issue})
    expect((await c.request('chat',turn())).status).toBe(403)
  }
  env.AI_PILOT_SPEND=JSON.stringify(grant)
  env.AI_PILOT_ACCESS='revoked'
  expect((await (await c.request('status')).json()).pilotIssue).toBe('access_revoked')
  expect((await c.request('chat',turn())).status).toBe(403)
  expect((await c.request('logout',{})).ok).toBe(true)
  env.AI_PILOT_ACCESS='continuous-v1'
  expect((await c.request('chat',turn())).status).toBe(401)
  expect(sums()).toEqual({n:6,micro:60000})
  expect(calls).toHaveLength(0)
})
test('checkpoint is checked on each turn and atomically even after session creation',async()=>{
  const {client,env,grant,turn,calls,sums,db}=continuous()
  const c=client()
  await c.start()
  for(const patch of [{requests:5},{reservedMicroUsd:50000}]) {
    env.AI_PILOT_SPEND=JSON.stringify({...grant,...patch})
    expect((await (await c.request('status')).json()).pilotIssue).toBe('history_mismatch')
    expect((await c.request('chat',turn())).status).toBe(409)
  }
  env.AI_PILOT_SPEND=JSON.stringify(grant)
  const adapter=env.AI_DB!
  const prepare=adapter.prepare.bind(adapter)
  adapter.prepare=(sql:string)=>{
    if(sql.startsWith('INSERT INTO ai_runs'))db.exec("UPDATE ai_runs SET reserved=9000 WHERE request_id='prior-3'")
    return prepare(sql)
  }
  expect((await c.request('chat',turn())).status).toBe(409)
  expect(sums()).toEqual({n:6,micro:59000})
  expect(calls).toHaveLength(0)
})
test('last paid slot shared across concurrent cookies and retries, no refund of uncertain usage',async()=>{
  const {client,env,turn,calls,sums}=continuous()
  env.AI_PILOT_MAX_MICRO_USD='70000'
  const a=client(),b=client()
  await Promise.all([a.start(),b.start()])
  const q=turn(),second=turn()
  const results=await Promise.all([a.request('chat',q),b.request('chat',second)])
  expect(results.map(r=>r.status).sort()).toEqual([200,429])
  expect((await (results[0].ok?a.request('chat',q):b.request('chat',second))).ok).toBe(true)
  const c=client('192.0.2.14')
  await c.start()
  expect((await c.request('chat',turn())).status).toBe(429)
  expect((await (await c.request('status')).json()).state).toBe('budget_exhausted')
  expect(sums()).toEqual({n:7,micro:70000})
  expect(calls).toHaveLength(1)
})
test('old inactive memberships do not impose lifetime lockout, bursts remain capped',async()=>{
  const {client,db,network,window,ctx}=continuous()
  for(let i=0;i<65;i++){
    db.query("INSERT INTO ai_members VALUES (?,?, 'local',?,'[]',0)").run('trial:'+window.opens+':v1:'+window.opens+':'+i,'old'+i,network+i)
  }
  const clock=Date.now
  const fixed=clock()
  try {
    Date.now=()=>fixed
    for(let i=0;i<4;i++)await client().start()
    expect((await client().request('session',{workspace:ctx.workspace})).status).toBe(429)
    expect(db.query('SELECT COUNT(*) n FROM ai_members').get()).toEqual({n:69})
  } finally { Date.now=clock }
})
test('legacy configuration cannot opt itself into continuous spending, global ceiling is immutable',async()=>{
  const {env,window,client,turn,calls}=continuous()
  env.AI_PILOT_WINDOW=JSON.stringify({...window,continuous:true})
  const c=client()
  await c.start()
  for(const over of [{AI_PILOT_MAX_MICRO_USD:'500001'},{AI_PILOT_MAX_REQUESTS:'51'}]){
    const saved={...env}
    Object.assign(env,over)
    expect((await c.request('chat',turn())).ok).toBe(false)
    Object.assign(env,saved)
  }
  delete env.AI_PILOT_ACCESS
  delete env.AI_PILOT_SPEND
  expect((await (await client().request('status')).json()).pilotIssue).toBe('window_expired')
  expect(calls).toHaveLength(0)
})
test('a new network may bootstrap but cannot read or replay a different synthetic session',async()=>{
  const {client,turn,ctx,calls}=continuous()
  const c=client()
  await c.start()
  const q=turn()
  expect((await c.request('chat',q)).ok).toBe(true)
  const changed={'cf-connecting-ip':'192.0.2.29'}
  expect((await c.request('chat',q,changed)).status).toBe(403)
  const status=await (await c.request('status',undefined,changed)).json()
  expect(status.automaticSession).toBe(true)
  expect(status.sessionView).toBeUndefined()
  expect((await c.request('session',{workspace:ctx.workspace},changed)).ok).toBe(true)
  const other=client('192.0.2.29')
  await other.start()
  expect((await other.request('chat',q)).status).toBe(409)
  expect(calls).toHaveLength(1)
})
test('session renewal cannot extend a finite financial approval, even by one millisecond',async()=>{
  const {env,client,grant,calls,turn,ctx,db,sums}=continuous()
  const clock=Date.now
  const until=clock()+120000
  env.AI_PILOT_SPEND=JSON.stringify({...grant,until})
  try{
    const c=client()
    await c.start()
    db.query('UPDATE ai_sessions SET expires=?').run(until+1000)
    Date.now=()=>until-1
    const before=await (await c.request('status')).json()
    expect(before.windowEnds).toBe(new Date(until).toISOString())
    expect(before.renewSession).toBe(true)
    expect((await c.request('session',{workspace:ctx.workspace})).ok).toBe(true)
    Date.now=()=>until
    expect(await (await c.request('status')).json()).toMatchObject({
      pilotIssue:'spending_expired',authenticated:true,sessionView:before.sessionView})
    expect((await c.request('chat',turn())).status).toBe(403)
    expect(sums()).toEqual({n:6,micro:60000})
    expect(calls).toHaveLength(0)
  } finally { Date.now=clock }
})
