// The staging volume is claimed explicitly and only when empty. A missing mount,
// foreign file or future migration must fail before LedgerDb can write to it.
import { Database } from 'bun:sqlite'
import { closeSync, readdirSync, lstatSync, openSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { stagingOrganization, stagingOrigin } from '../src/lib/staging-realm'
import { LedgerDb } from './db'
import type { LoginUser } from './login'

export const volume = '/data/staging.sqlite'
export function checkHost(env: NodeJS.ProcessEnv, mounts: string) {
  const target = mounts
    .split('\n')
    .map((line) => line.split(' '))
    .filter((fields) => fields[4] === '/data')
  if (
    env.GBOS_DEPLOYMENT !== 'staging' ||
    env.GBOS_DB_PATH !== volume ||
    !/^[a-f0-9]{40}$/.test(env.GBOS_RELEASE ?? '') ||
    env.GBOS_RELEASE !== env.RENDER_GIT_COMMIT ||
    env.RENDER_EXTERNAL_HOSTNAME !== 'estockmerge-bun-staging.onrender.com' ||
    target.length !== 1 ||
    !target[0][5]?.split(',').includes('rw') ||
    / - (tmpfs|ramfs|overlay) /.test(target[0].join(' '))
  )
    throw Error('unverified_staging_host')
}

export function initializeStaging(path: string) {
  if (!isAbsolute(path) || !path.endsWith('/staging.sqlite')) throw Error('invalid_staging_path')
  closeSync(openSync(path, 'wx', 0o600))
  const db = new LedgerDb(path)
  try {
    db.db.exec('CREATE TABLE staging_identity (id INTEGER PRIMARY KEY CHECK(id=1), org TEXT NOT NULL) STRICT')
    db.db.query('INSERT INTO staging_identity VALUES (1,?)').run(stagingOrganization)
  } finally {
    db.close()
  }
}

export function verifyVolume(path: string) {
  if (
    !isAbsolute(path) ||
    !path.endsWith('/staging.sqlite') ||
    realpathSync(path) !== path ||
    !lstatSync(path).isFile() ||
    lstatSync(path).nlink !== 1
  )
    throw Error('invalid_staging_volume')
  for (const file of readdirSync(dirname(path))) {
    if (['staging.sqlite', 'staging.sqlite-wal', 'staging.sqlite-shm', 'staging.sqlite-journal'].includes(file)) {
      const stat = lstatSync(join(dirname(path), file))
      if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077)) throw Error('unsafe_staging_file')
    }
  }
  const db = new Database(path, { readonly: true })
  try {
    const versions = db.query('SELECT version FROM schema_migrations ORDER BY version').values().flat()
    if (
      versions.join(',') !== '1,2,3,4,5,6,7,8,9' ||
      db.query('SELECT org FROM staging_identity WHERE id=1').values()[0]?.[0] !== stagingOrganization ||
      db.query('SELECT 1 FROM orgs WHERE org_id<>? LIMIT 1').get(stagingOrganization) ||
      db.query('PRAGMA integrity_check').values()[0]?.[0] !== 'ok' ||
      db.query('PRAGMA foreign_key_check').get()
    )
      throw Error('invalid_staging_database')
  } finally {
    db.close()
  }
}

export function checkStaging(env: NodeJS.ProcessEnv, users: LoginUser[]) {
  if (
    env.GBOS_ORG_ID !== stagingOrganization ||
    env.GBOS_ALLOWED_ORIGIN !== stagingOrigin ||
    env.GBOS_COOKIE_SECURE !== '1' ||
    env.GBOS_LOGIN_SECRET ||
    env.GBOS_ALLOW_MEMORY ||
    env.GBOS_AI_WORKSPACE_ID ||
    env.GBOS_AI_TOOL_AGENTS ||
    env.AI_PILOT_ACCESS ||
    env.AI_PILOT_SPEND ||
    (env.RENDER_GIT_COMMIT !== undefined && env.RENDER_GIT_COMMIT !== env.GBOS_RELEASE) ||
    env.GBOS_AI_PROVIDER ||
    env.GBOS_AI_API_KEY ||
    env.JUNE_API_KEY ||
    env.GBOS_DEPOSITOR_MAINNET ||
    !/^[a-f0-9]{40}$/.test(env.GBOS_RELEASE ?? '') ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(env.GBOS_STAGING_KEY ?? '') ||
    !env.GBOS_API_TOKEN ||
    env.GBOS_API_TOKEN.length < 32 ||
    env.GBOS_API_TOKEN === env.GBOS_STAGING_KEY ||
    !users.length ||
    users.some(
      (u) =>
        u.secret.length < 32 ||
        u.secret === env.GBOS_STAGING_KEY ||
        u.secret === env.GBOS_API_TOKEN ||
        u.permissions.includes('payments:write'),
    )
  )
    throw Error('invalid_staging_configuration')
  verifyVolume(env.GBOS_DB_PATH ?? '')
}

export function trustedBridge(request: Request) {
  const actual = Buffer.from(request.headers.get('x-gbos-staging-key') ?? '')
  const expected = Buffer.from(process.env.GBOS_STAGING_KEY ?? '')
  return (
    expected.length >= 43 &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected) &&
    request.headers.get('x-gbos-expected-deployment') === 'staging' &&
    request.headers.get('x-gbos-release') === process.env.GBOS_RELEASE
  )
}

if (import.meta.main) {
  if (process.argv[2] !== 'init' || process.env.GBOS_DEPLOYMENT !== 'staging') throw Error('staging_only')
  if (process.env.RENDER || process.env.RENDER_GIT_COMMIT || process.env.GBOS_DB_PATH?.startsWith('/data/'))
    throw Error('use_staging_host_commissioning')
  initializeStaging(process.env.GBOS_DB_PATH ?? '')
}
