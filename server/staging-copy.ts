// Local operator command, never served over HTTP. Publish into a NEW private
// directory only. Recovery is always a drill until the owner reconciles heads.
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, readdirSync, lstatSync } from 'node:fs'
import { isAbsolute, join, dirname } from 'node:path'
import { validateEntry } from '../src/lib/accounting/engine'
import type { LedgerState } from '../src/lib/accounting/types'
import { stagingOrganization } from '../src/lib/staging-realm'
import { snapshot } from './snapshot'
import { verifyVolume } from './staging'

export async function hash(path: string) {
  const h = createHash('sha256')
  for await (const data of createReadStream(path)) h.update(data)
  return h.digest('hex')
}

function inspect(path: string) {
  verifyVolume(path)
  const db = new Database(path, { readonly: true })
  try {
    const row = db.query('SELECT ledger_json FROM orgs WHERE org_id=?').get(stagingOrganization) as {
      ledger_json: string
    } | null
    const ledger = row ? (JSON.parse(row.ledger_json) as LedgerState) : undefined
    if (
      ledger &&
      (ledger.orgId !== stagingOrganization ||
        ledger.journal.some((entry) => entry.orgId !== stagingOrganization || validateEntry(ledger, entry).length) ||
        new Set(ledger.journal.map((entry) => entry.id)).size !== ledger.journal.length)
    )
      throw Error('staging_ledger_check_failed')
    return {
      schema: 9,
      entries: ledger?.journal.length ?? 0,
      events: db.query('SELECT COUNT(*) FROM events').values()[0][0],
      receipts: db.query('SELECT COUNT(*) FROM ai_tool_receipts').values()[0][0],
      ledgerHash: createHash('sha256')
        .update(row?.ledger_json ?? '')
        .digest('hex'),
    }
  } finally {
    db.close()
  }
}

export async function copyStage(mode: 'backup' | 'restore', source: string, directory: string, expected?: string) {
  if (!isAbsolute(directory) || !isAbsolute(source) || !source.endsWith('/staging.sqlite'))
    throw Error('invalid_copy_path')
  if (mode === 'restore') {
    if (
      !expected ||
      !/^[0-9a-f]{64}$/.test(expected) ||
      readdirSync(dirname(source)).length !== 1 ||
      lstatSync(source).mode & 0o077 ||
      (await hash(source)) !== expected
    )
      throw Error('snapshot_unverified')
  } else if (mode !== 'backup') throw Error('invalid_mode')
  const original = inspect(source)
  mkdirSync(directory, { mode: 0o700 })
  const path = join(directory, 'staging.sqlite')
  snapshot(mode, source, path)
  const summary = inspect(path)
  // Live backup may include later commits. Restore sources must be immutable.
  if (mode === 'restore' && (JSON.stringify(summary) !== JSON.stringify(original) || (await hash(source)) !== expected))
    throw Error('snapshot_changed')
  return { mode, ...summary, sha256: await hash(path) }
}

if (import.meta.main) {
  const [, , mode, source, directory, expected] = process.argv
  if (process.env.GBOS_DEPLOYMENT !== 'staging' || (mode !== 'backup' && mode !== 'restore') || !source || !directory)
    throw Error('usage: staging-copy.ts backup|restore ABSOLUTE_SOURCE NEW_DIRECTORY [TRUSTED_BACKUP_SHA256]')
  console.log(JSON.stringify(await copyStage(mode, source, directory, expected)))
}
