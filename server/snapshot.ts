import { Database } from 'bun:sqlite'
import { closeSync, fsyncSync, linkSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Publish a fully verified snapshot using a no-overwrite link on the destination volume. */
export function snapshot(mode: 'backup' | 'restore', source: string, target: string) {
  const parent = dirname(resolve(target))
  const staging = mkdtempSync(join(parent, '.gbos-snapshot-'))
  const file = join(staging, 'snapshot.sqlite')
  try {
    closeSync(openSync(file, 'wx', 0o600))
    const live = new Database(source, { readonly: true })
    try {
      live.exec('PRAGMA busy_timeout=10000')
      live.query('SELECT version FROM schema_migrations LIMIT 1').get()
      live.query('VACUUM INTO ?').run(file)
    } finally { live.close() }
    const copy = new Database(file)
    try {
      copy.exec('PRAGMA journal_mode=DELETE')
      // A disaster restore must not resurrect cookies revoked after the backup.
      if (mode === 'restore' && copy.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_sessions'").get())
        copy.exec('DELETE FROM web_sessions')
      const checks = copy.query('PRAGMA integrity_check').values()
      if (checks.length !== 1 || checks[0]?.[0] !== 'ok' || copy.query('PRAGMA foreign_key_check').get()) throw Error('snapshot_integrity_failed')
    } finally { copy.close() }
    const fd = openSync(file, 'r')
    try { fsyncSync(fd) } finally { closeSync(fd) }
    linkSync(file, target)
    const dir = openSync(parent, 'r')
    try { fsyncSync(dir) } finally { closeSync(dir) }
  } finally { rmSync(staging, { recursive: true, force: true }) }
}

if (import.meta.main) {
  const [mode, source, target] = process.argv.slice(2)
  if ((mode !== 'backup' && mode !== 'restore') || !source || !target)
    throw Error('Usage: bun server/snapshot.ts backup|restore SOURCE NEW_DESTINATION')
  snapshot(mode, source, target)
  console.log(JSON.stringify({ operation: mode, integrity: 'ok' }))
}
