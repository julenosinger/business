import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from '../infra/erp-certification/preflight'
import { LedgerDb } from '../server/db'
import { initializeStaging } from '../server/staging'
import { validateEntry } from '../src/lib/accounting/engine'
import { stagingOrganization } from '../src/lib/staging-realm'

function onDisposableDisk(run: (file: string, live: LedgerDb) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'erp-certification-'))
  try {
    const file = join(directory, 'staging.sqlite')
    initializeStaging(file)
    const live = new LedgerDb(file)
    try {
      run(file, live)
    } finally {
      live.close()
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('An unchanged migration number cannot hide a missing settlement uniqueness guard', () =>
  onDisposableDisk((file, live) => {
    expect(inspect(file, validateEntry).schema).toBe(9)
    live.db.exec('DROP INDEX settlements_evidence')
    const version = live.db.query('PRAGMA data_version').values()
    expect(live.db.query('SELECT max(version) FROM schema_migrations').values()).toEqual([[9]])
    expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
    expect(live.db.query('PRAGMA data_version').values()).toEqual(version)
    expect(live.db.query("SELECT 1 FROM sqlite_schema WHERE name='settlements_evidence'").values()).toEqual([])
  }))

test('Read-only evidence rejects a foreign audit row even without an organization or session row', () =>
  onDisposableDisk((file, live) => {
    live.db.query('INSERT INTO audit(org_id,at,action,detail) VALUES (?,?,?,?)').run('other', '2026-12-01', 'demo', '')
    const version = live.db.query('PRAGMA data_version').values()
    expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
    expect(live.db.query('PRAGMA data_version').values()).toEqual(version)
    expect(live.db.query('SELECT org_id FROM audit').values()).toEqual([['other']])
  }))

test('An orphaned event or changed idempotency reference halts reconciliation without repair', () =>
  onDisposableDisk((file, live) => {
    const event = { orgId: stagingOrganization, id: 'evt', idempotencyKey: 'dedupe', status: 'pending_review' }
    live.db
      .query('INSERT INTO events(org_id,idempotency_key,event_id,payload_json,status,created_at) VALUES(?,?,?,?,?,?)')
      .run(stagingOrganization, event.idempotencyKey, event.id, JSON.stringify(event), event.status, '2026-12-01')
    expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
    const raw = JSON.stringify({ orgId: stagingOrganization, events: [event], journal: [] })
    live.db.query('INSERT INTO orgs(org_id,ledger_json,updated_at) VALUES(?,?,?)').run(stagingOrganization, raw, '2026-12-01')
    expect(inspect(file, validateEntry).counts.events).toBe(1)
    live.db.exec("UPDATE events SET idempotency_key='different'")
    expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
    live.db.exec("UPDATE events SET idempotency_key='dedupe', payload_json='{}'")
    expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
    expect(live.db.query('SELECT ledger_json FROM orgs').values()).toEqual([[raw]])
  }))

test('Recovery CI covers the published and candidate branches with a read-only job and no deploy event', () => {
  const raw = readFileSync('.github/workflows/copilot-recovery.yml', 'utf8')
  const workflow = Bun.YAML.parse(raw) as {
    on: { push: { branches: string[] }; pull_request: { branches: string[] } }
    permissions: Record<string, string>
    jobs: { verify: { if: string; steps: { run?: string }[] } }
  }
  const prior = 'work/erp-2.3e.2.3-hosted-release-certification'
  const published = 'work/erp-2.3e.2.4-real-data-recovery'
  const candidate = 'work/erp-2.3e.2.6-hosted-enterprise-certification'
  expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push'])
  expect(Object.keys(workflow.on.pull_request)).toEqual(['branches'])
  expect(Object.keys(workflow.on.push)).toEqual(['branches'])
  for (const [head, base] of [[candidate, published], [published, prior]]) {
    expect(workflow.on.push.branches).toContain(head)
    expect(workflow.on.pull_request.branches).toContain(base)
    expect(workflow.jobs.verify.if).toContain("github.head_ref == '" + head + "' && github.base_ref == '" + base + "'")
  }
  expect(workflow.jobs.verify.if).toContain('github.event.pull_request.head.repo.full_name == github.repository')
  expect(workflow.permissions).toEqual({ contents: 'read' })
  expect(workflow.on.push.branches).not.toContain('main')
  expect(workflow.on.pull_request.branches).not.toContain('main')
  const steps = workflow.jobs.verify.steps.map((s) => s.run).join('\n')
  expect(steps).toContain('bun run test')
  expect(steps).toContain('python tests/browser/enterprise/preservation.py')
  expect(raw).not.toMatch(/continue-on-error|secrets\.|wrangler deploy|git push/)
})
