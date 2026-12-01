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
