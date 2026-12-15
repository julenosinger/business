// Offline Linux rehearsal. No Render API, shell credentials, RPC or provider.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, symlinkSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { LedgerDb } from '../../server/db'
import { createApi } from '../../server/api'
import { initializeStaging, verifyVolume } from '../../server/staging'
import { copyStage } from '../../server/staging-copy'
import { stagingOrganization as orgId, stagingOrigin as origin } from '../../src/lib/staging-realm'

const currentStage = 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3'
const parent = 'b0da74d22dd822e8102c1149cbf0976dfe5452cd'
const previous = '4332f0b5c23e57059b283783679fa147570f2d9f'
const rev = (name: string) => execFileSync('git', ['rev-parse', name], { encoding: 'utf8' }).trim()
const head = rev('HEAD')
assert.equal(rev(currentStage + '^{tree}'), 'd256a7385f342ab1519dfefa3d30ba0aa6386982')
assert.equal(rev(previous + '^{tree}'), 'af112d725e573736bbfe9e9f6c3e6034b7f89714')
assert.equal(rev(parent + '^{tree}'), '9d9c8524d48565e0c9baed45762ed22d8c56d344')
const root = mkdtempSync(join(tmpdir(), 'erp-rehearsal-'))
const old = join(root, 'previous'),
  path = join(root, 'staging.sqlite')
const random = () => randomBytes(32).toString('base64url')
const token = random(),
  secret = random(),
  key = random()
const fixture = {
  PATH: process.env.PATH,
  HOME: root,
  PORT: '0',
  GBOS_DEPLOYMENT: 'staging',
  GBOS_ALLOWED_ORIGIN: origin,
  GBOS_ORG_ID: orgId,
  GBOS_COOKIE_SECURE: '1',
  GBOS_DB_PATH: path,
  GBOS_API_TOKEN: token,
  GBOS_STAGING_KEY: key,
  GBOS_LOGIN_USERS: JSON.stringify([{ id: 'synthetic', secret, permissions: ['chat:write', 'ai:read:ledger'] }]),
}
let child: ReturnType<typeof spawn> | undefined,
  url = '',
  release = ''
let output = ''
async function start(cwd: string, sha: string, reject = false) {
  output = ''
  release = sha
  const service = spawn(process.execPath, ['server/index.ts'], {
    cwd,
    env: { ...fixture, GBOS_RELEASE: sha, RENDER_GIT_COMMIT: reject ? '0'.repeat(40) : sha },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child = service
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(Error('start_timeout')), 20000)
    service.on('error', fail)
    service.stderr!.on('data', (b) => {
      if (!reject) process.stderr.write(b)
    })
    service.once('exit', (code) => {
      clearTimeout(timer)
      if (reject && code !== 0 && !output.includes('backend_listening')) done()
      else fail(Error('unexpected_child_exit'))
    })
    service.stdout!.on('data', (b) => {
      output += String(b)
      const port = /"port":(\d+)/.exec(output)
      if (port) {
        clearTimeout(timer)
        if (reject) return fail(Error('unexpected_start'))
        url = 'http://127.0.0.1:' + port[1]
        done()
      }
    })
  })
  if (reject) {
    child = undefined
    return
  }
  const health = await fetch(url + '/api/health')
  assert.equal(health.status, 200)
  assert.equal(((await health.json()) as { release: string }).release, sha)
  console.log('Bun', sha, readFileSync('/proc/' + service.pid + '/status', 'utf8').match(/VmRSS:.*kB/)?.[0])
}
async function stop(signal: 'SIGTERM' | 'SIGKILL') {
  const ended = once(child!, 'exit')
  child!.kill(signal)
  const [code, exitSignal] = await ended
  child = undefined
  if (signal === 'SIGTERM') {
    assert.equal(code, 0)
    assert.match(output, /staging_drained/)
  } else assert.equal(exitSignal, 'SIGKILL')
  verifyVolume(path)
}
function api(route: string, cookie = '', data?: object, bearer = false) {
  return fetch(url + '/api/' + route, {
    method: data ? 'POST' : 'GET',
    signal: AbortSignal.timeout(5000),
    headers: {
      origin,
      cookie,
      'x-gbos-staging-key': key,
      'x-gbos-release': release,
      'x-gbos-expected-deployment': 'staging',
      'x-gbos-csrf': '1',
      'content-type': 'application/json',
      ...(bearer ? { authorization: 'Bearer ' + token } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  })
}
async function check(cookie: string) {
  const principal = await api('ai/principal', cookie, {})
  assert.equal(principal.status, 200)
  const r = await api('ledger', '', undefined, true)
  assert.equal(r.status, 200)
  const ledger = (await r.json()) as { journal: { lines: { amountMinor: string }[] }[] }
  assert.equal(ledger.journal.length, 1)
  assert.deepEqual(
    ledger.journal[0].lines.map((l) => l.amountMinor),
    ['100001', '100001'],
  )
  assert.equal((await api('operations/status', '', undefined, true)).status, 200)
}
try {
  mkdirSync(old)
  execFileSync('tar', ['xf', '-', '-C', old], {
    input: execFileSync('git', ['archive', previous, 'server', 'src', 'package.json', 'tsconfig.json'], {
      maxBuffer: 100 * 1024 * 1024,
    }),
  })
  symlinkSync(resolve('node_modules'), join(old, 'node_modules'))
  initializeStaging(path)
  const ledger = new LedgerDb(path)
  try {
    const api = createApi(ledger, { orgId, token })
    const draft = {
      orgId,
      idempotencyKey: 'synthetic-1',
      type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'one' },
      occurredAt: '2026-11-22T10:00:00.000Z',
      accountingDate: '2026-11-22',
      currency: 'USDC',
      amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'one' },
      confirmation: 'confirmed',
    } as const
    assert.ok(api.postEvent('Bearer ' + token, draft).ok)
    assert.ok(api.postEvent('Bearer ' + token, draft).duplicate)
  } finally {
    ledger.close()
  }
  await start('.', head)
  const login = await api('auth/login', '', { secret })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  await check(cookie)
  for (const route of ['ledger', 'operations/status']) assert.equal((await api(route, cookie)).status, 403)
  assert.equal((await api('ledger/events', cookie, {}, true)).status, 403)
  const backup = await copyStage('backup', path, join(root, 'snapshot'))
  await stop('SIGTERM')
  await start('.', head, true)
  const deployed = join(root, 'stage31')
  mkdirSync(deployed)
  execFileSync('tar', ['-xf', '-', '-C', deployed], {
    input: execFileSync('git', ['archive', currentStage, 'server', 'src', 'package.json', 'tsconfig.json'], { maxBuffer: 96 * 1024 * 1024 }),
  })
  symlinkSync(resolve('node_modules'), join(deployed, 'node_modules'))
  await start(deployed, currentStage)
  await check(cookie)
  await stop('SIGTERM')
  const fallback = join(root, 'parent')
  mkdirSync(fallback)
  execFileSync('tar', ['-xf', '-', '-C', fallback], {
    input: execFileSync('git', ['archive', parent, 'server', 'src', 'package.json', 'tsconfig.json'], {
      maxBuffer: 64 * 1024 * 1024,
    }),
  })
  symlinkSync(resolve('node_modules'), join(fallback, 'node_modules'))
  await start(fallback, parent)
  await check(cookie)
  await stop('SIGTERM')
  await start(old, previous)
  await check(cookie)
  await stop('SIGKILL')
  await start('.', head)
  await check(cookie)
  assert.equal((await api('auth/logout', cookie, {})).status, 200)
  await stop('SIGTERM')
  await start('.', head)
  assert.equal((await api('ai/principal', cookie, {})).status, 401)
  const saved = join(root, 'detached')
  renameSync(path, saved)
  try {
    assert.equal((await fetch(url + '/api/health')).status, 503)
  } finally {
    renameSync(saved, path)
  }
  await stop('SIGTERM')
  const result = await copyStage(
    'restore',
    join(root, 'snapshot', 'staging.sqlite'),
    join(root, 'restore'),
    backup.sha256,
  )
  assert.equal(backup.ledgerHash, result.ledgerHash)
  const db = new Database(join(root, 'restore', 'staging.sqlite'), { readonly: true })
  try {
    assert.equal(db.query('SELECT count(*) FROM web_sessions').values()[0][0], 0)
  } finally {
    db.close()
  }
  console.log(
    'Local candidate → bad release denied → #31 → #30 → #29 → SIGKILL → candidate. SIGTERM drained. One balanced journal, 100001 micro-USDC per side. Logout persisted. Missing volume 503. Restore matched without sessions.',
  )
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit')
    child.kill('SIGKILL')
    await ended
  }
  rmSync(root, { recursive: true, force: true })
}
