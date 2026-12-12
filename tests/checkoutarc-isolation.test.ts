import { expect, test } from 'bun:test'
import { sandboxBuild } from '../checkoutarc/build'
import worker, { isCheckoutPreview } from '../checkoutarc/isolation'
import { forwardApi } from '../functions/api/[[path]]'

const branch = 'feature/checkoutarc-integration'
const base = 'https://feature-checkoutarc.pages.dev'
const env = { CF_PAGES_BRANCH: branch, GBOS_BACKEND_ORIGIN: 'https://mainnet.example' }

test('isolated build on Pages, Vercel, CI, local checkout and explicit mode', () => {
  for (const key of ['CF_PAGES_BRANCH','VERCEL_GIT_COMMIT_REF','GITHUB_HEAD_REF','GITHUB_REF_NAME']) {
    expect(sandboxBuild('production', { [key]: branch }, () => '')).toBe(true)
  }
  expect(sandboxBuild('production', {}, () => branch)).toBe(true)
  expect(sandboxBuild('checkoutarc', {}, () => '')).toBe(true)
  expect(isCheckoutPreview('feature/checkoutarc-4c')).toBe(true)
  expect(sandboxBuild('production', { CF_PAGES_BRANCH: 'main' }, () => '')).toBe(false)
  expect(sandboxBuild('production', {}, () => 'feature/pdv')).toBe(false)
  expect(() => sandboxBuild('checkoutarc', { CF_PAGES_BRANCH: 'main' }, () => '')).toThrow()
  expect(() => sandboxBuild('production', { ...env, VERCEL_ENV: 'production' }, () => '')).toThrow()
})

test('checkout preview blocks all live reads and writes before forwarding, even with session and mainnet config', async () => {
  let calls = 0
  const send = (async (_input: URL) => { calls++; return Response.json({}) }) as typeof fetch
  for (const method of ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']) {
    for (const path of ['/api/ledger','/api/checkout/foo','/api/auth/login','/api/checkoutarc/health?network=mainnet']) {
      const request = new Request(base + path, { method, headers: { cookie: 'gbos_session=old', authorization: 'Bearer fixture' } })
      const res = await forwardApi({ request, env }, send)
      expect(res.status).toBe(method === 'GET' && path.includes('health') ? 200 : 503)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
  }
  expect(calls).toBe(0)
})

test('standalone preview Worker only serves isolated health and sanitized static reads', async () => {
  const reads: Request[] = []
  const assets = { ASSETS: { async fetch(r: Request) { reads.push(r); return new Response('preview') } } }
  const health = await worker.fetch(new Request(base + '/api/checkoutarc/health'), assets)
  expect(await health.json()).toEqual({ environment: 'sandbox', network: 'arc_testnet', chainId: 5042002,
    token: 'USDB', paymentsEnabled: false, liveLedger: false })
  for (const req of [new Request(base + '/api/ledger'), new Request(base + '/pay', { method: 'POST' })]) {
    expect((await worker.fetch(req, assets)).status).toBe(503)
  }
  expect(reads).toHaveLength(0)
  const response = await worker.fetch(new Request(base + '/?token=private', { headers: { cookie: 'gbos_session=old' } }), assets)
  expect(reads[0].url).toBe(base + '/')
  expect(reads[0].headers.has('cookie')).toBe(false)
  expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
})

test('main keeps its configured backend and ignores client branch overrides', async () => {
  const request = new Request(base + '/api/ledger?branch=' + branch, { headers: { 'CF-Pages-Branch': branch } })
  let target = ''
  const result = await forwardApi({ request, env: { ...env, CF_PAGES_BRANCH: 'main' } },
    (async (input: URL) => { target = input.origin; return Response.json({}) }) as typeof fetch)
  expect(result.status).toBe(200)
  expect(target).toBe(env.GBOS_BACKEND_ORIGIN)
})
