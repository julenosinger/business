import { afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Database } from 'bun:sqlite'
import { commission, inspectEmpty } from '../server/staging-host'
import { verifyVolume, volume } from '../server/staging'
import { prepare } from '../infra/erp-staging/prepare'
import { verifyRoutes } from '../infra/erp-staging/verify'

const release = 'd'.repeat(40)
const env = {
  GBOS_DEPLOYMENT: 'staging', GBOS_DB_PATH: volume, GBOS_RELEASE: release,
  RENDER_GIT_COMMIT: release, RENDER_EXTERNAL_HOSTNAME: 'estockmerge-bun-staging.onrender.com',
}
const mount = '267 199 8:1 / /data rw,relatime - ext4 /dev/disk rw'
const dirs: string[] = []
function disk() {
  const dir = mkdtempSync(join(tmpdir(), 'empty-stage-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('Commissioning binds release and mount, refuses unexpected state and cannot initialize twice', () => {
  const dir = disk()
  mkdirSync(join(dir, 'lost+found'))
  const id = inspectEmpty(dir, mount, env)
  expect(id).toHaveLength(64)
  expect(() => commission(dir, mount.replace('8:1', '8:2'), env, id)).toThrow('changed_mount')
  const other = 'c'.repeat(40)
  expect(() => commission(dir, mount, { ...env, RENDER_GIT_COMMIT: other, GBOS_RELEASE: other }, id)).toThrow()
  expect(() => commission(disk(), mount, env, id)).toThrow()
  expect(commission(dir, mount, env, id)).toEqual({ release, fingerprint: id, schema: 9, integrity: 'ok' })
  expect(() => commission(dir, mount, env, id)).toThrow('nonempty')
  const path = join(dir, 'staging.sqlite')
  expect(statSync(path).mode & 0o777).toBe(0o600)
  const db = new Database(path, { readonly: true })
  try { expect(db.query('PRAGMA journal_mode').values()).toEqual([['wal']]) } finally { db.close() }
  chmodSync(path, 0o644)
  expect(() => verifyVolume(path)).toThrow('unsafe_staging_file')
})

test('Disk inspection fails closed on recovered files and links including SQLite sidecars', () => {
  const dir = disk(), lost = join(dir, 'lost+found')
  const id = inspectEmpty(dir, mount, env)
  mkdirSync(lost)
  writeFileSync(join(lost, 'unexpected'), 'preserve')
  expect(() => commission(dir, mount, env, id)).toThrow('nonempty')
  expect(readFileSync(join(lost, 'unexpected'), 'utf8')).toBe('preserve')
  const linked = disk()
  symlinkSync(disk(), join(linked, 'lost+found'))
  expect(() => inspectEmpty(linked, mount, env)).toThrow()
  const fresh = disk()
  commission(fresh, mount, env, inspectEmpty(fresh, mount, env))
  const file = join(fresh, 'staging.sqlite')
  symlinkSync(file, file + '-journal')
  expect(() => verifyVolume(file)).toThrow('unsafe_staging_file')
})

test('Staging blueprints isolate first boot, forbid autosync, extra secrets, pilot and live targets', () => {
  const render = readFileSync('infra/erp-staging/render.yaml', 'utf8')
  const pages = readFileSync('infra/erp-staging/pages.json', 'utf8')
  const { plan, commission } = prepare(render, pages, release)
  expect(commission).toContain('staging-host.ts commission')
  expect(commission).toContain('healthCheckPath: /commission')
  expect(plan.authorizedMicroUSD).toBe(0)
  expect(plan.approvedForProvisioning).toBe(false)
  expect(plan.sql).toEqual(['001-copilot.sql', '002-proposals.sql', '001-realm.sql', '003-stage.sql'])
  for (const modified of [render.replace('"off"', '"commit"'), render.replace('sizeGB: 1', 'sizeGB: 2'),
    render.replace('GBOS_API_TOKEN', 'JUNE_API_KEY'), render.replace('sync: false', 'value: unapproved')])
    expect(() => prepare(modified, pages, release)).toThrow()
  expect(() => prepare(render, pages.replace('estockmerge-erp-staging', 'estockmerge-ai-preview'), release)).toThrow()
  expect(() => prepare(render, pages.replace('disabled-production-no-deploy', 'main'), release)).toThrow()
  expect(() => prepare(render, pages, 'main')).toThrow()
})

test('Release verification rejects SPA, wrong release, redirects and anonymous ledger success', async () => {
  const headers = { 'cache-control': 'no-store', 'x-gbos-pages-release': release }
  const health = { release, database: 'file', service: 'gbos-bun', deployment: 'staging' }
  for (const response of [new Response('SPA'), Response.redirect('https://example.org'),
    Response.json({ ...health, release: 'c'.repeat(40) }, { headers }),
    Response.json(health, { headers: { ...headers, 'x-gbos-pages-release': 'wrong' } })])
    await expect(verifyRoutes(release, async () => response)).rejects.toThrow()
  const paths: string[] = []
  await expect(verifyRoutes(release, async path => {
    paths.push(path)
    return Response.json(path === 'health' ? health : { provider: null, authenticated: false }, { headers })
  })).rejects.toThrow()
  expect(paths).toEqual(['health', 'chat/status', 'ledger'])
})
