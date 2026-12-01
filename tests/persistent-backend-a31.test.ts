import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Database } from 'bun:sqlite'
import { LedgerDb } from '../server/db'
import { loginUsers, sessionScope } from '../server/login'
import { SessionStore } from '../server/session'
import { createChatApi } from '../server/chat'
import { createApi } from '../server/api'
import { createHandler } from '../server/handler'
import { snapshot } from '../server/snapshot'
import { forwardApi } from '../functions/api/[[path]]'

const directories: string[] = []
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gbos-a31-'))
  directories.push(dir)
  return dir
}
afterEach(() => { for (const d of directories.splice(0)) rmSync(d, { recursive: true, force: true }) })

const owner = 'disposable-login-secret'
const key = 'disposable-bearer'
const members = JSON.stringify([{ id: 'assistant', secret: 'disposable-assistant', permissions: ['chat:write'] }])
const users = loginUsers(owner, members)

function setup(db: LedgerDb, org = 'shop', realm = 'preview', credentials = users) {
  const sessions = new SessionStore(300000, db, sessionScope(key, org, realm, credentials))
  const api = createApi(db, { token: key, orgId: org })
  const handle = createHandler({ sessions, api, db, chat: createChatApi({ sessions, provider: null }), users: credentials, cookieSecure: true, sessionMaxAge: 300 })
  return async (path: string, body?: object, cookie = '', extra: Record<string, string> = {}) => handle(new Request('https://service.example/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie, ...extra }, body: body && JSON.stringify(body),
  }))
}
const cookieFrom = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!

test('a logged-in owner survives disk reopen, remains scoped to the configured organization, realm and credentials, and can revoke from another connection', async () => {
  const path = join(directory(), 'ledger.sqlite')
  let db = new LedgerDb(path)
  const login = await setup(db)('auth/login', { secret: owner })
  expect(login.status).toBe(200)
  expect(login.headers.get('set-cookie')).toContain('Secure')
  const cookie = cookieFrom(login)
  const stored = JSON.stringify(db.db.query('SELECT * FROM web_sessions').all())
  expect(stored).not.toContain(cookie.split('=')[1]!)
  expect(stored).not.toContain(owner)
  db.close()
  db = new LedgerDb(path)
  const other = new LedgerDb(path)
  try {
    const call = setup(db)
    expect((await (await call('chat/status', undefined, cookie)).json()).authenticated).toBe(true)
    for (const scoped of [setup(other, 'other'), setup(other, 'shop', 'production'), setup(other, 'shop', 'preview', loginUsers('new-owner'))])
      expect((await (await scoped('chat/status', undefined, cookie)).json()).authenticated).toBe(false)
    expect((await setup(other)('auth/logout', {}, cookie, { 'x-gbos-csrf': '1' })).status).toBe(200)
    expect((await call('payment-intents?environment=mainnet', undefined, cookie)).status).toBe(401)
    const expired = new SessionStore(-1, db).create()
    expect(new SessionStore(undefined, other).validate(expired.id)).toBeNull()
  } finally { db.close(); other.close() }
})

test('member permissions come from the server and reject cross-origin writes, hidden form JSON and ambiguous credentials', async () => {
  const db = new LedgerDb()
  try {
    const api = setup(db)
    const cookie = cookieFrom(await api('auth/login', { secret: 'disposable-assistant', permissions: ['payments:write'] }))
    expect((await api('payment-intents?environment=mainnet', undefined, cookie)).status).toBe(403)
    expect((await api('chat', { message: 'oi' }, cookie, { 'x-gbos-csrf': '1' })).status).toBe(200)
    expect((await api('ledger', undefined, cookie)).status).toBe(401)
    expect((await api('auth/login', { secret: owner }, '', { origin: 'https://different.example' })).status).toBe(403)
    expect((await api('auth/login', { secret: owner }, '', { 'content-type': 'text/plain' })).status).toBe(415)
    expect(() => loginUsers(owner, members.replace('disposable-assistant', owner))).toThrow()
    expect(() => loginUsers(owner, members.replace('chat:write', 'ledger:admin'))).toThrow()
    expect((await api('operations/status', undefined, cookie)).status).toBe(401)
    const status = await api('operations/status', undefined, '', { authorization: 'Bearer ' + key })
    expect(await status.json()).toEqual({ monitor: null, jobs: [] })
  } finally { db.close() }
})

test('a tagged Preview sends calls only to its own binding and preserves backoff, version and timeout diagnostics', async () => {
  const env = { CF_PAGES_BRANCH: 'work/erp-2.0.1a.3.1-persistent-backend', CF_PAGES_COMMIT_SHA: 'a'.repeat(40),
    GBOS_BACKEND_ORIGIN: 'https://another.example', GBOS_A31_PREVIEW_ORIGIN: 'https://isolated.example' }
  const request = new Request('https://frontend.example/api/health')
  const send = (async (url: URL) => {
    expect(url.origin).toBe('https://isolated.example')
    return Response.json({ error: 'retry' }, { status: 503, headers: { 'retry-after': '20' } })
  }) as typeof fetch
  const r = await forwardApi({ env, request }, send)
  expect(r.status).toBe(503)
  expect(r.headers.get('retry-after')).toBe('20')
  expect(r.headers.get('x-gbos-pages-release')).toBe(env.CF_PAGES_COMMIT_SHA)
  expect((await forwardApi({ env: { ...env, GBOS_A31_PREVIEW_ORIGIN: undefined }, request }, send)).status).toBe(503)
  const timeout = (async () => { throw new DOMException('Timed out', 'TimeoutError') }) as typeof fetch
  expect((await forwardApi({ request, env }, timeout)).status).toBe(504)
})

test('consistent online backup and isolated restore preserve committed effects, never replace files and invalidate restored sessions', async () => {
  const dir = directory(), source = join(dir, 'source.sqlite'), backup = join(dir, 'backup.sqlite'), target = join(dir, 'restored.sqlite')
  const db = new LedgerDb(source)
  try {
    const session = new SessionStore(undefined, db).create()
    db.db.query("INSERT INTO audit(org_id, at, action, detail) VALUES ('shop','now','validated','ok')").run()
    snapshot('backup', source, backup)
    expect(statSync(backup).mode & 0o777).toBe(0o600)
    const saved = readFileSync(backup)
    db.db.query("INSERT INTO audit(org_id, at, action, detail) VALUES ('shop','later','new','ok')").run()
    expect(() => snapshot('backup', source, backup)).toThrow()
    snapshot('restore', backup, target)
    expect(() => snapshot('restore', backup, source)).toThrow()
    const copy = new LedgerDb(target)
    try {
      expect(copy.db.query('SELECT action FROM audit').values()).toEqual([['validated']])
      expect(new SessionStore(undefined, copy).validate(session.id)).toBeNull()
      expect(new SessionStore(undefined, db).validate(session.id)).not.toBeNull()
      expect(readFileSync(backup)).toEqual(saved)
      expect(db.db.query('SELECT count(*) FROM audit').values()).toEqual([[2]])
    } finally { copy.close() }
  } finally { db.close() }
})

test('concurrent Bun startup safely migrates one file and observes a single schema history', async () => {
  const path = join(directory(), 'fresh.sqlite')
  const processes = Array.from({ length: 4 }, () => Bun.spawn([process.execPath, '-e',
    "import {LedgerDb} from './server/db'; new LedgerDb(process.argv[1]).close()", path], { stdout: 'ignore', stderr: 'pipe' }))
  const outcomes = await Promise.all(processes.map(async p => ({
    status: await p.exited, error: await new Response(p.stderr).text(),
  })))
  for (const outcome of outcomes) expect(outcome).toEqual({ status: 0, error: '' })
  const db = new Database(path, { readonly: true })
  try { expect(db.query('PRAGMA integrity_check').values()).toEqual([['ok']])
    expect(db.query('SELECT COUNT(*), MAX(version) FROM schema_migrations').values()).toEqual([[9, 9]])
  } finally { db.close() }
}, 15000)


test('HTTPS through the Pages function returns Bun JSON and an authenticated Secure cookie on the preview host', async () => {
  const dir = directory()
  const keyPath = join(dir, 'local.key'), crtPath = join(dir, 'local.crt')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', keyPath, '-out', crtPath, '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' })
  const ca = readFileSync(crtPath, 'utf8'), tls = { cert: ca, key: readFileSync(keyPath, 'utf8') }
  const db = new LedgerDb(join(dir, 'tls.sqlite')), sessions = new SessionStore(undefined, db, 'preview')
  const handle = createHandler({ api: createApi(db, { orgId: 'tls', token: key }), db, sessions,
    chat: createChatApi({ sessions, provider: null }), loginSecret: owner, cookieSecure: true, sessionMaxAge: 300 })
  const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', tls, fetch: handle })
  const env = { GBOS_BACKEND_ORIGIN: upstream.url.origin, CF_PAGES_COMMIT_SHA: 'a'.repeat(40) }
  const trusted = ((input, init) => fetch(input, { ...init, tls: { ca } })) as typeof fetch
  const edge = Bun.serve({ port: 0, hostname: '127.0.0.1', tls,
    fetch: request => forwardApi({ env, request }, trusted) })
  try {
    const get = (path: string, options?: RequestInit) => trusted(new URL(path, edge.url), options)
    const health = await get('/api/health')
    expect(health.headers.get('x-gbos-pages-release')).toBe(env.CF_PAGES_COMMIT_SHA)
    expect((await health.json()).database).toBe('file')
    const login = await get('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: edge.url.origin }, body: JSON.stringify({ secret: owner }) })
    expect(login.status).toBe(200)
    expect(login.headers.get('set-cookie')).toContain('Secure')
    const status = await get('/api/chat/status', { headers: { cookie: cookieFrom(login) } })
    expect(await status.json()).toEqual({ provider: null, authenticated: true })
    expect((await get('/api/ledger')).status).toBe(401)
  } finally { edge.stop(true); upstream.stop(true); db.close() }
})

test('checkout detail and sharing are restricted to the authenticated company and the payments permission', async () => {
  const db = new LedgerDb()
  try {
    const api = setup(db)
    const cookie = cookieFrom(await api('auth/login', { secret: owner }))
    const payment = await api('payment-intents', { environment: 'mainnet', amountDecimal: '1', description: 'prova', currency: 'USDC', idempotencyKey: 'isolated' }, cookie)
    const charge = await payment.json()
    expect(payment.status).toBe(200)
    const path = 'payment-intents/' + charge.intentId
    expect((await (await api(path, undefined, cookie)).json()).intentId).toBe(charge.intentId)
    const share = await api(path + '/share', {}, cookie)
    expect(share.status).toBe(200)
    expect((await share.json()).checkoutToken).toBeTruthy()
    const other = setup(db, 'other')
    const otherCookie = cookieFrom(await other('auth/login', { secret: owner }))
    expect((await other(path, undefined, otherCookie)).status).toBe(404)
    expect((await other(path + '/share', {}, otherCookie)).status).toBe(404)
    const member = cookieFrom(await api('auth/login', { secret: 'disposable-assistant' }))
    expect((await api(path, undefined, member)).status).toBe(403)
    expect(db.db.query('SELECT count(*) FROM payment_intents').values()).toEqual([[1]])
  } finally { db.close() }
})
