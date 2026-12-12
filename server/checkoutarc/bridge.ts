import type { Database } from 'bun:sqlite'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

type Row = { org: string; sale: string; cents: number; nonce: string; ref: string; state: string }
type Settings = { mode?: string; key?: string; signing?: string; origin?: string; tenants?: string }
const reply = (status: number, data: unknown = { error: status }) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
const equal = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const session = (nonce: string) => 'cs_' + hash('session' + nonce).slice(0, 32)
const environment = { environment: 'arc_testnet', currency: 'USD', settlement_token: 'USDB' }
const terminal = ['paid', 'refunded', 'expired', 'failed']
const validId = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s)

export function createBridge(db: Database, options: Settings, send: (r: Request) => Promise<Response> = fetch) {
  const { mode, key, signing, origin } = options
  let tenants: [string, string][] = []
  try { tenants = Object.entries(JSON.parse(options.tenants ?? '{}')) } catch { return () => reply(503) }
  const secrets = [key, signing, ...tenants.map(([, v]) => v)]
  if (mode !== 'arc_testnet' || !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    !key || !signing || !tenants.length || tenants.some(([id]) => !validId(id)) ||
    secrets.some(s => typeof s !== 'string' || !/^[a-f0-9]{64}$/.test(s)) ||
    new Set(secrets).size !== secrets.length) return () => reply(503)

  db.exec(`CREATE TABLE IF NOT EXISTS links(org TEXT, sale TEXT, cents INTEGER, nonce TEXT,
    ref TEXT UNIQUE, state TEXT, PRIMARY KEY(org,sale));
    CREATE TABLE IF NOT EXISTS changes(ref TEXT, state TEXT, source TEXT, at INTEGER, UNIQUE(ref,state));`)
  const lookup = db.query<Row, [string,string]>('SELECT * FROM links WHERE org=? AND sale=?')
  const byRef = db.query<Row, [string]>('SELECT * FROM links WHERE ref=?')
  const record = db.query('INSERT OR IGNORE INTO changes VALUES(?,?,?,?)')
  const reserve = db.transaction((org: string, sale: string, cents: number) => {
    const nonce = randomBytes(32).toString('hex')
    const ref = 'arc4c_' + hash('reference' + nonce)
    if (db.run("INSERT OR IGNORE INTO links VALUES(?,?,?,?,?,'pending')", [org,sale,cents,nonce,ref]).changes)
      record.run(ref,'pending','local',Date.now())
    return lookup.get(org,sale)!
  })
  // Re-read after network I/O. A late response cannot reverse a final webhook.
  const apply = db.transaction((data: Record<string, unknown>, ref: string, source: string) => {
    const row = byRef.get(ref)
    const state = data.status
    if (!row || data.reference !== ref || data.session_id !== session(row.nonce) ||
      data.amount_cents !== row.cents || Object.entries(environment).some(([k,v]) => data[k] !== v) ||
      typeof state !== 'string' || !(source === 'webhook' ? terminal : [...terminal,'open','processing']).includes(state))
      return reply(409)
    const advance = row.state === 'pending' || row.state === 'open' ||
      (row.state === 'processing' && terminal.includes(state)) || (row.state === 'paid' && state === 'refunded')
    if (advance && state !== row.state) {
      db.run('UPDATE links SET state=? WHERE ref=?',[state,ref])
      record.run(ref,state,source,Date.now())
    }
    return source === 'webhook' ? reply(200,{ received:true }) : view(byRef.get(ref)!)
  })
  function view(row: Row) {
    return reply(200,{ ...environment, sale:row.sale, amount_cents:row.cents, status:row.state,
      checkout_url: row.state === 'open' ? origin + '/checkout?session=' + session(row.nonce) : null,
      history:db.query('SELECT state,source,at FROM changes WHERE ref=? ORDER BY rowid').all(row.ref) })
  }

  return async (req: Request) => {
    const path = new URL(req.url).pathname
    if (req.method !== 'POST' || !['/api/checkoutarc/webhook','/api/checkoutarc/session','/api/checkoutarc/status'].includes(path))
      return reply(404)
    const raw = await req.text()
    if (raw.length > 4096) return reply(413)
    const webhook = path.endsWith('/webhook')
    const tenant = tenants.find(([,token]) => equal(req.headers.get('authorization') ?? '', 'Bearer ' + token))
    if (webhook) {
      const match = /^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(req.headers.get('x-checkout-signature') ?? '')
      if (!match || Math.abs(Date.now()/1000 - Number(match[1])) > 300 ||
        !equal(match[2], createHmac('sha256',signing).update(match[1]+'.'+raw).digest('hex'))) return reply(401)
    } else if (!tenant) return reply(401)
    let b
    try { b = JSON.parse(raw) } catch { return reply(400) }
    if (!b || typeof b !== 'object') return reply(400)
    if (webhook) return typeof b.reference === 'string' ? apply.immediate(b,b.reference,'webhook') : reply(400)
    if (!tenant || !validId(b.sale)) return reply(400)
    if (path.endsWith('/status')) {
      const row = lookup.get(tenant[0],b.sale)
      return row ? view(row) : reply(404)
    }
    if (!Number.isSafeInteger(b.amount_cents) || b.amount_cents < 1000 || b.amount_cents > 1000000 ||
      Object.entries(environment).some(([k,v]) => b[k] !== v)) return reply(400)
    const row = reserve.immediate(tenant[0],b.sale,b.amount_cents)
    if (row.cents !== b.amount_cents) return reply(409)
    try {
      const res = await send(new Request(origin + '/api/bridge/session', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
        headers:{ authorization:'Bearer '+key, 'content-type':'application/json' },
        body:JSON.stringify({ ...environment, nonce:row.nonce, amount_cents:row.cents })
      }))
      if (!res.ok) return reply(res.status === 409 ? 409 : 502)
      return apply.immediate(await res.json() as Record<string,unknown>,row.ref,'sync')
    } catch { return reply(503) }
  }
}
