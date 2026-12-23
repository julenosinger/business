import { expect, test } from 'bun:test'
import { changeErpSession, readErpSession, sessionIdentity, SessionError, UnconfiguredBackend } from '../src/lib/erp-session'
import { stagingOrigin as origin, stagingOrganization as org } from '../src/lib/staging-realm'
import { conversationOrg, historyScope, type JuneStatus } from '../src/lib/june-contract'
import { SessionStore } from '../server/session'
import { LedgerDb } from '../server/db'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { AppData } from '../src/lib/types'

GlobalRegistrator.register()
const { analysisContext } = await import('../src/lib/agent-context')

const workspace = { organizationId:org, workspaceId:org, sessionView:'a'.repeat(24), canChat:true }
const connected = { authenticated:true, workspace }
const anonymous = { authenticated:false }
const enter = { action:'login' as const, password:'only-a-fixture' }
const leave = { action:'logout' as const, view:workspace.sessionView }

function transport(...responses: (number|object)[]) {
  const paths: string[] = []
  const send = (async (path:string, init:RequestInit) => {
    paths.push(path)
    expect(init.credentials).toBe('same-origin')
    expect(init.cache).toBe('no-store')
    expect(init.redirect).toBe('error')
    if (path.startsWith('/api/auth/')) {
      expect(init.method).toBe('POST')
      expect(new Headers(init.headers).get('x-gbos-csrf')).toBe('1')
      expect(JSON.parse(String(init.body))).toEqual(path.endsWith('/login')?{secret:enter.password}:{})
    } else {
      expect(path).toBe('/api/chat/status?workspace=2')
      expect(init.method).toBe('GET')
      expect(init.body).toBeUndefined()
    }
    const data=responses.shift()
    if (data===undefined) throw Error('unplanned request')
    return typeof data==='number'?new Response('<html>',{status:data}):Response.json(data)
  }) as unknown as typeof fetch
  return {paths,send}
}

test('ERP login uses a single same-origin POST and requires a fresh authenticated cookie', async ()=>{
  const t=transport(anonymous,{ok:true},connected)
  expect(await changeErpSession(origin,enter,t.send)).toEqual({org,view:workspace.sessionView,renew:false})
  expect(t.paths).toEqual(['/api/chat/status?workspace=2','/api/auth/login','/api/chat/status?workspace=2'])
  await expect(changeErpSession(origin,enter,transport(anonymous,{ok:true},anonymous).send)).rejects.toEqual(new SessionError('cookie'))
})
test('ERP session ignores wallet claims and rejects aliases, foreign organizations and invalid proofs',async ()=>{
  const t=transport(anonymous)
  for (const host of [origin+'.attacker.invalid','https://work-ai-intelligence-2-3d-ju.estockmerge-ai-preview.pages.dev','http://estockmerge.com'])
    await expect(changeErpSession(host,enter,t.send)).rejects.toEqual(new SessionError('denied'))
  expect(t.paths).toHaveLength(0)
  expect(sessionIdentity(origin,{...anonymous,owner:true,wallet:'owner'})).toBeNull()
  for (const forged of [{workspaceId:'other'},{workspaceId:'other',organizationId:'other'},{sessionView:''},{organizationId:'local'}])
    expect(()=>sessionIdentity(origin,{...connected, workspace:{...workspace,...forged}})).toThrow('denied')
  expect(sessionIdentity(origin,{...connected,workspace:{...workspace,renewSession:true}})?.renew).toBe(true)
  expect(sessionIdentity(origin,{...connected,workspace:{...workspace,renewSession:true,canChat:false}})?.renew).toBe(false)
})
test('No credential replay, local fallback or false success on 401, 403, 429, 503 or SPA HTML',async ()=>{
  for(const [status,code] of [[401,'credentials'],[403,'denied'],[429,'limited'],[503,'unavailable'],[200,'unavailable']] as const){
    const t=transport(anonymous,status)
    await expect(changeErpSession(origin,enter,t.send)).rejects.toEqual(new SessionError(code))
    expect(t.paths).toHaveLength(2)
  }
  await expect(readErpSession(origin,transport(503).send)).rejects.toEqual(new SessionError('unavailable'))
})
test('A visible session near expiry renews once and rechecks the cookie without reauthentication',async ()=>{
  const due={...connected,workspace:{...workspace,renewSession:true}}
  for (const [reply,result] of [[{ok:true},connected],[401,anonymous]] as const) {
    const t=transport(due,reply,result)
    expect(await readErpSession(origin,t.send)).toEqual(sessionIdentity(origin,result))
    expect(t.paths).toEqual(['/api/chat/status?workspace=2','/api/auth/renew','/api/chat/status?workspace=2'])
  }
})
test('An obsolete browser cannot switch a live account or revoke a newer view',async ()=>{
  for (const op of [enter,{...leave,view:'b'.repeat(24)}]){
    const t=transport(connected)
    await expect(changeErpSession(origin,op,t.send)).rejects.toEqual(new SessionError('changed'))
    expect(t.paths).toHaveLength(1)
  }
  await expect(changeErpSession(origin,leave,transport(connected,{ok:true},connected).send)).rejects.toEqual(new SessionError('signout'))
  expect(await changeErpSession(origin,leave,transport(connected,{ok:true},anonymous).send)).toBeNull()
})
test('ERP history is partitioned by principal, anonymous and browser profile; pilot cannot adopt a local tenant',()=>{
  const a:JuneStatus={enterprise:true,runtime:'june-edge',state:'available',authenticated:true,org,workspace:org,historyKey:'a'.repeat(64)}
  const b={...a,historyKey:'b'.repeat(64)}
  const key=historyScope('~browser',a,true)
  for(const other of [historyScope('~browser',undefined,true),historyScope('~browser',b,true),historyScope('~browser2',a,true),
    historyScope('~browser',undefined), historyScope('~browser',{...a,authenticated:false},true)]) expect(other).not.toBe(key)
  expect(conversationOrg('local','~browser',a)).toBe(org)
  expect(conversationOrg('local','~browser',{...a,synthetic:true})).toBe('local')
  expect(conversationOrg('local','~browser',{...a,workspace:'other'})).toBe('local')
  expect(conversationOrg('other','other',a)).toBe('other')
})
test('Enterprise chat from the local Store omits client facts and custom instructions',()=>{
  const local={ledger:{orgId:'local'},settings:{currency:'BRL',accountingTimeZone:'America/Sao_Paulo'},customers:[{name:'private'}]} as unknown as AppData
  const option={mode:'general',agent:'general',provider:'default',model:'',instructions:'private'} as const
  const ctx=analysisContext(local,option,[],new Date('2026-12-01T02:00:00Z'),org)
  expect(ctx.org).toBe(org)
  expect(ctx.period.to).toBe('2026-11-30')
  expect(ctx.data).toEqual({})
  expect(JSON.stringify(ctx)).not.toContain('private')
  expect(local.ledger.orgId).toBe('local')
  expect(()=>analysisContext({...local,ledger:{...local.ledger,orgId:'other'}},option,[],new Date(),org)).toThrow('organization_changed')
})
test('ERP renewal honors absolute expiration, revocation and session store boundaries',()=>{
  const db=new LedgerDb(':memory:')
  try {
    const store=new SessionStore(3600000,db,'enterprise')
    const record=store.create(org)
    expect(new SessionStore(3600000,db,'pilot').validate(record.id)).toBeNull()
    const now=Date.now()
    db.db.query('UPDATE web_sessions SET created_at=?,expires_at=?').run(now-86400000+120000,now+30000)
    expect(store.renew(record.id)?.expiresAt).toBe(now+120000)
    store.revoke(record.id)
    expect(store.renew(record.id)).toBeNull()
    const expired=store.create(org)
    db.db.query('UPDATE web_sessions SET expires_at=?').run(Date.now()-1)
    expect(store.validate(expired.id)).toBeNull()
    expect(store.renew(expired.id)).toBeNull()
  } finally { db.close() }
})

test('Only explicit production Pages configuration errors identify local-only operation and no failure grants an identity',async()=>{
  const primary='https://estockmerge.com'
  const unavailable={service:'pages-api',error:'backend_not_configured'}
  for (const [host,status,body,local] of [
    [primary,503,unavailable,true], [origin,503,unavailable,false], [primary,403,unavailable,false],
    [primary,503,{service:'other',error:'backend_not_configured'},false],
    [primary,503,{service:'pages-api',error:'backend_timeout'},false], [primary,503,'not json',false],
  ] as const) {
    const calls: string[]=[]
    const send=(async (path:string,init:RequestInit)=>{
      calls.push(init.method+' '+path)
      return typeof body==='string' ? new Response(body,{status,headers:{'content-type':'application/json'}}) : Response.json(body,{status})
    }) as typeof fetch
    const answer=await readErpSession(host,send).catch((error:unknown)=>error)
    expect(answer).toBeInstanceOf(SessionError)
    expect(answer instanceof UnconfiguredBackend).toBe(local)
    expect(calls).toEqual(['GET /api/chat/status?workspace=2'])
  }
})
