// Offline comparison, no network, database access or authority to restart.
// Metadata must come from a separate authenticated control-plane observation.
import { readFileSync, lstatSync, realpathSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import type { inspect } from './preflight'

const allowed = [
  'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3',
  'e8b8b8c4c09af05e50b3aed28fa4756bc3879a70',
]
const tables = (
  'orgs events settlements audit payment_intents payment_reservations payment_attempts checkout_tokens ' +
  'automation_jobs automation_effects payment_obligations checkout_monitor_status ai_tool_receipts'
).split(' ').sort()

export type Observation = {
  observedUTC: string
  service: string
  disk: string
  deploy: string
  sha: string
  result: ReturnType<typeof inspect> & { check: string; release: string }
}

function check(value: unknown) {
  if (!value) throw Error('unconfirmed_checkpoint')
}

function validate(value: Observation) {
  const p = value.result
  check(value.service === 'srv-dcgk6i6gekts73f9hccg' && value.disk === 'dsk-dcgk6iegekts73f9hcsg')
  check(/^dep-[a-z0-9]+$/.test(value.deploy) && allowed.includes(value.sha) && p.release === value.sha)
  check(p.check === 'PRECHECK_OK' && p.schema === 9 && p.journal === 'wal' && p.mode === '0600')
  check(p.integrity === 'ok' && p.foreignKeys === 'ok' && p.dbBytes > 0 && p.freeBytes > 0)
  check(isDeepStrictEqual(Object.keys(p.counts).sort(), tables))
  for (const n of [p.dbBytes, p.walBytes, p.freeBytes, p.sessions, p.entries, ...Object.values(p.counts)])
    check(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
  check(p.counts.orgs <= 1 && p.entries <= p.counts.events)
  for (const hash of [p.ledgerHash, p.financialHash]) check(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))
  check(new Date(value.observedUTC).toISOString() === value.observedUTC)
}

// A digest cannot prove there was a restart. Emit only an offline comparison.
// A legitimate new write must be reconciled separately, never rolled back here.
export function continuity(before: Observation, after: Observation) {
  validate(before)
  validate(after)
  check(before.observedUTC < after.observedUTC && (before.deploy !== after.deploy || before.sha === after.sha))
  const a = before.result
  const b = after.result
  check(a.entries === b.entries && a.ledgerHash === b.ledgerHash && a.financialHash === b.financialHash)
  check(isDeepStrictEqual(a.counts, b.counts))
  return {
    status: 'OFFLINE_CONTENT_MATCH_ONLY',
    deploymentChanged: before.deploy !== after.deploy,
    sessionCountChanged: a.sessions !== b.sessions,
    sessionValidityProven: false,
    restartProven: false,
    replayAllowed: false,
    restoreAllowed: false,
  }
}

function read(file: string, sha: string) {
  const stat = lstatSync(file)
  check(realpathSync(file) === file && stat.isFile() && stat.nlink === 1 && stat.size <= 8192)
  const bytes = readFileSync(file)
  check(createHash('sha256').update(bytes).digest('hex') === sha)
  const text = bytes.toString('utf8').trimEnd()
  const observation = JSON.parse(text) as Observation
  check(JSON.stringify(observation) === text)
  return observation
}

if (import.meta.main) {
  try {
    check(process.argv.length === 6)
    const [, , a, ah, b, bh] = process.argv
    console.log(JSON.stringify(continuity(read(a, ah), read(b, bh))))
  } catch {
    console.error('PARE. Evidência incompleta ou alteração de estado. Não restaure nem repita operações.')
    process.exitCode = 1
  }
}
