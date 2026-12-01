// Local-only capability probe. Pass a directory containing an isolated installation of miniflare@4.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
interface Runtime {
  dispatchFetch(url:string):Promise<Response>
  getD1Database(name:string):Promise<{exec(sql:string):Promise<unknown>;prepare(sql:string):{first():Promise<{n:number}>};batch(queries:unknown[]):Promise<unknown>}>
  dispose():Promise<void>
}
const { Miniflare } = createRequire(resolve(process.argv[2], 'package.json'))('miniflare') as {Miniflare:new (config:Record<string,unknown>)=>Runtime}
const storage = await mkdtemp(join(tmpdir(), 'gbos-cloudflare-'))
const script = `
import { DurableObject } from 'cloudflare:workers'
export class Effects extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env)
    this.storage=ctx.storage
    this.sql=ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS effects(id TEXT PRIMARY KEY)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY)')
  }
  async fetch(request) {
    const url=new URL(request.url)
    if (url.pathname==='/count') return Response.json([this.sql.exec('SELECT count(*) AS n FROM effects').one().n,this.sql.exec('SELECT count(*) AS n FROM audit').one().n])
    try {
      this.storage.transactionSync(()=>{
        this.sql.exec('INSERT OR IGNORE INTO effects VALUES (?)',url.searchParams.get('id'))
        if (url.pathname==='/fail') throw Error('injected')
        this.sql.exec('INSERT OR IGNORE INTO audit VALUES (?)',url.searchParams.get('id'))
      })
      return new Response('ok')
    } catch {return new Response('rolled back',{status:409})}
  }
}
export default { async fetch(request,env) {
  const url=new URL(request.url)
  const object=env.EFFECTS.get(env.EFFECTS.idFromName(url.searchParams.get('org')))
  return object.fetch(request)
}}
`
const create = () =>
  new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2025-08-01',
    durableObjects: { EFFECTS: { className: 'Effects', useSQLite: true } },
    durableObjectsPersist: storage,
    d1Databases: ['DB'],
    d1Persist: join(storage, 'd1'),
  })
let runtime = create()
const send = (path:string, org = 'A') => runtime.dispatchFetch('http://local/' + path + '?id=x&org=' + org)
try {
  assert.equal((await send('fail')).status, 409)
  assert.deepEqual(await (await send('count')).json(), [0, 0])
  await Promise.all(Array.from({ length: 8 }, () => send('record')))
  assert.deepEqual(await (await send('count')).json(), [1, 1])
  assert.deepEqual(await (await send('count', 'B')).json(), [0, 0])
  const db = await runtime.getD1Database('DB')
  await db.exec('CREATE TABLE effect(id TEXT PRIMARY KEY)')
  await assert.rejects(
    db.batch([db.prepare("INSERT INTO effect VALUES ('x')"), db.prepare("INSERT INTO effect VALUES ('x')")]),
  )
  assert.equal((await db.prepare('SELECT count(*) AS n FROM effect').first()).n, 0)
  await runtime.dispose()
  runtime = create()
  assert.deepEqual(await (await send('count')).json(), [1, 1])
  console.log(
    'Local workerd: SQLite Durable Object rollback, eight concurrent retries, tenant isolation and restart passed; D1 failed batch rolled back.',
  )
} finally {
  await runtime.dispose()
  await rm(storage, { recursive: true, force: true })
}
