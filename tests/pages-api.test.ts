import { expect, test } from 'bun:test'
import { forwardApi } from '../functions/api/[[path]]'

const request = new Request('https://preview.example/api/chat/status?q=1', {
  headers: { cookie: 'private=hidden; gbos_session=example', 'x-client-secret': 'hidden' },
})
test('Pages reports missing Bun, SPA fallback and connection failure as unavailable JSON', async () => {
  const unbound = await forwardApi({ request, env: {} })
  expect(unbound.status).toBe(503)
  expect((await unbound.json()).error).toBe('backend_not_configured')
  const env = { GBOS_BACKEND_ORIGIN: 'https://backend.example' }
  for (const upstream of [() => new Response('<html>'), () => Response.json('x', { status: 302 }), () => { throw Error() }]) {
    const res = await forwardApi({ request, env }, upstream as typeof fetch)
    expect(res.status).toBe(502)
  }
})
test('Pages forwards ERP session only, keeps API status and rejects cross-origin writes', async () => {
  const env = { GBOS_BACKEND_ORIGIN: 'https://backend.example' }
  const send = (async (url, init) => {
    expect(String(url)).toBe('https://backend.example/api/chat/status?q=1')
    const headers = new Headers(init?.headers)
    expect(headers.get('cookie')).toBe('gbos_session=example')
    expect(headers.has('x-client-secret')).toBe(false)
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }) as typeof fetch
  expect((await forwardApi({ request, env }, send)).status).toBe(401)
  expect((await forwardApi({ request: new Request(request.url, { method: 'POST', headers: { origin: 'https://other.example' } }), env }, send)).status).toBe(403)
})

test('Pages carries a login cookie across real HTTP requests to the Bun handler', async () => {
  const { LedgerDb } = await import('../server/db')
  const { createHandler } = await import('../server/handler')
  const { createApi } = await import('../server/api')
  const { createChatApi } = await import('../server/chat')
  const { SessionStore } = await import('../server/session')
  const db = new LedgerDb()
  const sessions = new SessionStore()
  const server = Bun.serve({ hostname:'127.0.0.1', port:0, fetch:createHandler({db, sessions, api:createApi(db,{token:'local-test',orgId:'local'}),
    chat:createChatApi({sessions,provider:null}), loginSecret:'fixture-login',cookieSecure:true,sessionMaxAge:3600}) })
  const env = { GBOS_BACKEND_ORIGIN:'https://bun.example' }
  const upstream = ((input,init) => fetch(new URL(new URL(String(input)).pathname,server.url),init)) as typeof fetch
  try {
    const login = await forwardApi({env,request:new Request('https://pages.example/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({secret:'fixture-login'})})},upstream)
    expect(login.status).toBe(200)
    const cookie=login.headers.get('set-cookie')!
    expect(cookie).toContain('HttpOnly')
    const chat=await forwardApi({env,request:new Request('https://pages.example/api/chat/status',{headers:{cookie:cookie.split(';')[0]}})},upstream)
    expect((await chat.json()).authenticated).toBe(true)
    const ledger=await forwardApi({env,request:new Request('https://pages.example/api/ledger')},upstream)
    expect(ledger.status).toBe(401)
  } finally {server.stop(true);db.db.close()}
})
