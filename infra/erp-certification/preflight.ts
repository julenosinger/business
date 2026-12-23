// Run from /app via bun - on the approved service. No HTTP route and no initializer.
// Do not use immutable=1 on an active WAL database. Require existing sidecars.
import type { LedgerState } from '../../src/lib/accounting/types'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

// Read-only inspection of the live baseline and reviewed releases, never permission to deploy.
const approved = [
  'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3',
  '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b',
  'e8b8b8c4c09af05e50b3aed28fa4756bc3879a70',
]
const schema9 = '7b031f2f8a45dcc5cde308b797d5b1ca2cf3767a750e8d8160f7a8b995330447'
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
    const ddl = db
      .query("SELECT type,name,sql FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' ORDER BY type,name")
      .values()
    requireCheck(createHash('sha256').update(JSON.stringify(ddl)).digest('hex') === schema9)
    requireCheck(scalar('SELECT org FROM staging_identity WHERE id=1') === expectedOrg)
    requireCheck(!db.query('SELECT 1 FROM orgs WHERE org_id<>? LIMIT 1').get(expectedOrg))
    requireCheck(scalar('PRAGMA integrity_check') === 'ok' && !db.query('PRAGMA foreign_key_check').get())
    const raw = scalar('SELECT ledger_json FROM orgs') as string | undefined
    const ledger: LedgerState | null = raw === undefined ? null : JSON.parse(raw)
    if (raw !== undefined && !ledger) throw Error('missing_ledger')
    if (ledger) {
      requireCheck(ledger.orgId === expectedOrg && Array.isArray(ledger.journal) && Array.isArray(ledger.events))
      const unique = (ids: string[]) =>
        ids.every((id) => typeof id === 'string' && id.trim().length > 0) && new Set(ids).size === ids.length
      requireCheck(unique(ledger.journal.map((e) => e.id)) && unique(ledger.journal.map((e) => e.eventId)))
      requireCheck(unique(ledger.events.map((e) => e.id)) && unique(ledger.events.map((e) => e.idempotencyKey)))
      const posted = new Map(ledger.events.filter((e) => e.status === 'posted').map((e) => [e.id, e]))
      for (const entry of ledger.journal) {
        const event = posted.get(entry.eventId)
        requireCheck(
          event && event.journalEntryId === entry.id && event.idempotencyKey === entry.idempotencyKey &&
          event.orgId === expectedOrg && entry.orgId === expectedOrg && event.currency === entry.currency &&
          event.accountingDate === entry.accountingDate && event.environment === entry.environment &&
          validate(ledger, entry).length === 0,
        )
        posted.delete(entry.eventId)
      }
      requireCheck(posted.size === 0)
    }
    requireCheck(!db.query('SELECT 1 FROM web_sessions WHERE org_id IS NOT ? LIMIT 1').get(expectedOrg))
    // Existing receipts remain evidence only. Never repair or replay them from inspection.
    requireCheck(!scalar(
      'SELECT 1 FROM settlements GROUP BY chain_id,lower(tx_hash),lower(transfer_to),amount_minor HAVING count(*)>1 LIMIT 1',
    ))
    if (!ledger) requireCheck(!scalar('SELECT 1 FROM settlements LIMIT 1'))
    const events = new Map((ledger?.events ?? []).map((event) => [event.id, event]))
    requireCheck(events.size === (ledger?.events.length ?? 0))
    for (const row of db.query('SELECT event_id,idempotency_key,status,payload_json FROM events').iterate()) {
      const { event_id, idempotency_key, status, payload_json } = row as Record<string, string>
      const event = events.get(event_id)
      requireCheck(
        event?.orgId === expectedOrg &&
          event.idempotencyKey === idempotency_key &&
          event.status === status &&
          isDeepStrictEqual(event, JSON.parse(payload_json)),
      )
      events.delete(event_id)
    }
    requireCheck(events.size === 0)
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
      // checkout_tokens carries no tenant column. All scoped tables must match the same realm.
      if (name !== 'checkout_tokens') {
        const scope = cols.filter((c) => ['org', 'org_id', 'organization_id'].includes(String(c[1])))
        requireCheck(scope.length === 1)
        requireCheck(!db.query('SELECT 1 FROM ' + name + ' WHERE ' + scope[0][1] + ' IS NOT ? LIMIT 1').get(expectedOrg))
      }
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
