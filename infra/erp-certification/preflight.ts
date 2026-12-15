// Run from /app via bun - on the approved service. No HTTP route and no initializer.
// Do not use immutable=1 on an active WAL database. Require existing sidecars.
import type { LedgerState } from '../../src/lib/accounting/types'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statfsSync } from 'node:fs'
import { join } from 'node:path'

const approved = ['fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3', '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b']
const expectedOrg = 'estockmerge-staging'
function requireCheck(value: unknown) {
  if (!value) throw Error('inspection_failed')
}

export function inspect(path: string, validate: (ledger: LedgerState, entry: LedgerState['journal'][number]) => unknown[]) {
  const sizes = ['', '-wal', '-shm'].map((ext) => {
    const file = path + ext
    const stat = lstatSync(file)
    requireCheck(realpathSync(file) === file && stat.isFile() && stat.nlink === 1 && (stat.mode & 0o777) === 0o600)
    return stat.size
  })
  const disk = statfsSync(path)
  const db = new Database(path, { readonly: true, strict: true })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN')
    const scalar = (sql: string) => db.query(sql).values()[0]?.[0]
    requireCheck(scalar('PRAGMA query_only') === 1 && scalar('PRAGMA journal_mode') === 'wal')
    requireCheck(
      db.query('SELECT version FROM schema_migrations ORDER BY version').values().flat().join(',') ===
        '1,2,3,4,5,6,7,8,9',
    )
    requireCheck(scalar('SELECT org FROM staging_identity WHERE id=1') === expectedOrg)
    requireCheck(!db.query('SELECT 1 FROM orgs WHERE org_id<>? LIMIT 1').get(expectedOrg))
    requireCheck(scalar('PRAGMA integrity_check') === 'ok' && !db.query('PRAGMA foreign_key_check').get())
    const raw = scalar('SELECT ledger_json FROM orgs') as string | undefined
    const ledger: LedgerState | null = raw === undefined ? null : JSON.parse(raw)
    if (raw !== undefined && !ledger) throw Error('missing_ledger')
    if (ledger) {
      requireCheck(ledger?.orgId === expectedOrg && Array.isArray(ledger.journal))
      requireCheck(new Set(ledger.journal.map((e) => e.id)).size === ledger.journal.length)
      for (const e of ledger.journal) requireCheck(e.orgId === expectedOrg && validate(ledger, e).length === 0)
    }
    requireCheck(!db.query('SELECT 1 FROM web_sessions WHERE org_id<>? LIMIT 1').get(expectedOrg))
    const digest = createHash('sha256')
    const counts: Record<string, number> = {}
    for (const name of [
      'orgs',
      'events',
      'settlements',
      'audit',
      'payment_intents',
      'payment_reservations',
      'payment_attempts',
      'checkout_tokens',
      'automation_jobs',
      'automation_effects',
      'payment_obligations',
      'checkout_monitor_status',
      'ai_tool_receipts',
    ]) {
      // Hash storage-typed rows in deterministic order, independent of VACUUM rowid changes.
      const cols = db.query('PRAGMA table_info(' + name + ')').values()
      requireCheck(cols.length > 0 && cols.every((c) => /^[a-zA-Z0-9_]+$/.test(String(c[1]))))
      const fields = cols.map((c) => 'typeof("' + c[1] + '"),hex("' + c[1] + '")').join(',')
      const rows: string[] = []
      for (const row of db.query('SELECT ' + fields + ' FROM ' + name).iterate())
        rows.push(createHash('sha256').update(JSON.stringify(row)).digest('hex'))
      counts[name] = rows.length
      digest.update(JSON.stringify([name, rows.sort()]))
    }
    return {
      schema: 9,
      integrity: 'ok',
      foreignKeys: 'ok',
      journal: 'wal',
      mode: '0600',
      dbBytes: sizes[0],
      walBytes: sizes[1],
      freeBytes: disk.bavail * disk.bsize,
      sessions: scalar('SELECT count(*) FROM web_sessions'),
      entries: ledger?.journal.length ?? 0,
      ledgerHash: createHash('sha256')
        .update(raw ?? '')
        .digest('hex'),
      financialHash: digest.digest('hex'),
      counts,
    }
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  try {
    const env = process.env
    requireCheck(
      process.cwd() === '/app' &&
        approved.includes(env.GBOS_RELEASE || '') &&
        env.RENDER_SERVICE_ID === 'srv-dcgk6i6gekts73f9hccg' &&
        env.GBOS_ORG_ID === expectedOrg,
    )
    const { checkHost, volume } = await import(join(process.cwd(), 'server/staging.ts'))
    checkHost(env, readFileSync('/proc/self/mountinfo', 'utf8'))
    const { validateEntry } = await import(join(process.cwd(), 'src/lib/accounting/engine.ts'))
    console.log(
      JSON.stringify({ check: 'PRECHECK_OK', release: env.GBOS_RELEASE, ...inspect(volume, validateEntry) }),
    )
  } catch {
    console.error('PARE: host, volume ou integridade sem confirmação. Não inicialize nem restaure.')
    process.exitCode = 1
  }
}
