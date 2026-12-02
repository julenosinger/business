import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forwardApi } from '../functions/api/[[path]]'

test('the activation Preview fails closed for missing, invalid or shared origins and forwards only to its own HTTPS service', async () => {
  const env = {CF_PAGES_BRANCH:'work/erp-2.0.1a.5.1-backend-activation', GBOS_BACKEND_ORIGIN:'https://production.example'}
  const request = new Request('https://build.global-business-os-746.pages.dev/api/ledger')
  let calls = 0
  const send = (async (url: URL, init?: RequestInit) => {
    if (url.pathname === '/api/health') {
      expect(init?.headers).toBeUndefined()
      expect(init?.body).toBeUndefined()
      return Response.json({service:'gbos-bun', deployment:'preview', database:'file'})
    }
    expect(new Headers(init?.headers).get('x-gbos-expected-deployment')).toBe('preview')
    calls++
    expect(url.href).toBe('https://preview.example/api/ledger')
    return Response.json({error:'unauthorized'}, {status:401})
  }) as typeof fetch
  for (const origin of [undefined, 'http://preview.example', 'https://production.example/', request.url, 'https://preview.example/path']) {
    const res = await forwardApi({request, env:{...env, GBOS_A51_PREVIEW_ORIGIN:origin}}, send)
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('backend_not_configured')
  }
  expect((await forwardApi({request, env:{GBOS_BACKEND_ORIGIN:env.GBOS_BACKEND_ORIGIN}}, send)).status).toBe(503)
  expect(calls).toBe(0)
  expect((await forwardApi({request, env:{...env, GBOS_A51_PREVIEW_ORIGIN:'https://preview.example'}}, send)).status).toBe(401)
  expect(calls).toBe(1)
  const wrongRealm = (async (url: URL) => {
    expect(url.pathname).toBe('/api/health')
    return Response.json({service:'gbos-bun', deployment:'production', database:'file'})
  }) as typeof fetch
  const denied = await forwardApi({request, env:{...env, GBOS_A51_PREVIEW_ORIGIN:'https://different.example'}},wrongRealm)
  expect(denied.status).toBe(503)
  expect((await denied.json()).error).toBe('preview_backend_unverified')
})

test('Bun process restart on the same WAL volume retains the journal and scoped session, resumes the monitor and rejects duplicate writes', async () => {
  const dir = mkdtempSync(join(tmpdir(),'gbos-activation-'))
  const path = join(dir,'preview.sqlite')
  const token = crypto.randomUUID(), secret = crypto.randomUUID()
  const env = { GBOS_API_TOKEN:token, GBOS_LOGIN_SECRET:secret, GBOS_DB_PATH:path, GBOS_ORG_ID:'restart-fixture',
    GBOS_DEPLOYMENT:'preview', GBOS_RELEASE:'b'.repeat(40), GBOS_ACCOUNTING_TIME_ZONE:'UTC', PORT:'0' }
  const launch = () => Bun.spawn([process.execPath,'server/index.ts'], {env, stdout:'pipe', stderr:'pipe'})
  let child = launch()
  async function ready() {
    const reader = child.stdout.getReader()
    const decoder = new TextDecoder()
    let output = ''
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) throw Error('backend exited before listening')
        output += decoder.decode(next.value, {stream:true})
        const port = output.match(/"event":"backend_listening","port":(\d+)/)?.[1]
        if (port) return 'http://127.0.0.1:'+port+'/api/'
      }
    } finally { reader.releaseLock() }
  }
  const stop = async () => { child.kill(); await child.exited }
  try {
    let origin = await ready()
    const call = (path: string, body?: object, headers: Record<string,string> = {}) =>
      fetch(origin+path,{method:body ? 'POST':'GET',headers:{'content-type':'application/json',...headers},body:body && JSON.stringify(body)})
    const auth = {authorization:'Bearer '+token}
    const wrongRealm = await call('auth/login',{secret},{'x-gbos-expected-deployment':'production'})
    expect(wrongRealm.status).toBe(403)
    expect(wrongRealm.headers.get('set-cookie')).toBeNull()
    const login = await call('auth/login',{secret})
    expect(login.status).toBe(200)
    const setCookie = login.headers.get('set-cookie')!
    for (const flag of ['HttpOnly','SameSite=Lax','Secure']) expect(setCookie).toContain(flag)
    expect(setCookie.toLowerCase()).not.toContain('domain=')
    const cookie = setCookie.split(';')[0]!
    const event = { orgId:env.GBOS_ORG_ID, idempotencyKey:'fixture-sale', type:'cashbook.income', source:{module:'cashbook',recordId:'fixture'},
      occurredAt:'2026-01-01T12:00:00Z', accountingDate:'2026-01-01', currency:'USDC', amountMinor:'100',
      payload:{cashEntryId:'fixture',category:'Serviços prestados'},confirmation:'confirmed'}
    expect((await (await call('ledger/events',event,auth)).json()).ok).toBe(true)
    const before = await (await call('ledger',undefined,auth)).json()
    expect(before.journal).toHaveLength(1)
    const first = (await (await call('operations/status',undefined,auth)).json()).monitor
    expect(first.outcome).toBe('ok')
    await stop()
    child = launch()
    origin = await ready()
    const health = await (await call('health')).json()
    expect(health).toMatchObject({database:'file',service:'gbos-bun',release:env.GBOS_RELEASE})
    expect((await (await call('chat/status',undefined,{cookie})).json()).authenticated).toBe(true)
    for (const uri of ['ledger','operations/status','payment-intents?environment=mainnet']) expect((await call(uri)).status).toBe(401)
    const second = (await (await call('operations/status',undefined,auth)).json()).monitor
    expect(second.outcome).toBe('ok')
    expect(Date.parse(second.checked_at)).toBeGreaterThan(Date.parse(first.checked_at))
    const replay = await (await call('ledger/events',event,auth)).json()
    expect(replay.duplicate).toBe(true)
    expect((await (await call('ledger',undefined,auth)).json()).journal).toEqual(before.journal)
    expect((await call('auth/logout',{}, {cookie})).status).toBe(403)
    expect((await call('auth/logout',{}, {cookie,'x-gbos-csrf':'1'})).status).toBe(200)
    expect((await (await call('chat/status',undefined,{cookie})).json()).authenticated).toBe(false)
    const db = new Database(path,{readonly:true})
    try {
      expect(db.query('PRAGMA journal_mode').values()).toEqual([['wal']])
      expect(db.query('PRAGMA integrity_check').values()).toEqual([['ok']])
    } finally { db.close() }
  } finally { await stop(); rmSync(dir,{recursive:true,force:true}) }
}, 20000)
