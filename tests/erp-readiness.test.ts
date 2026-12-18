import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { continuity, type Observation } from '../infra/erp-certification/continuity'
import { inspect } from '../infra/erp-certification/preflight'
import { LedgerDb } from '../server/db'
import { initializeStaging } from '../server/staging'
import { createApi } from '../server/api'
import { validateEntry } from '../src/lib/accounting/engine'
import { stagingOrganization as orgId, stagingOrigin } from '../src/lib/staging-realm'
import { sessionIdentity } from '../src/lib/erp-session'

const release = 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3'
const candidate = 'e8b8b8c4c09af05e50b3aed28fa4756bc3879a70'
const draft = {
  orgId,
  idempotencyKey: 'staging-interrupted-write',
  type: 'cashbook.income',
  source: { module: 'cashbook', recordId: 'disposable' },
  occurredAt: '2026-12-01T10:00:00.000Z',
  accountingDate: '2026-12-01',
  currency: 'USDC',
  amountMinor: '100001',
  payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'disposable' },
  confirmation: 'confirmed',
} as const
function onTestDisk(run: (file: string, disk: LedgerDb, reopen: () => LedgerDb) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'erp-readiness-'))
  const file = join(dir, 'staging.sqlite')
  try {
    initializeStaging(file)
    let disk = new LedgerDb(file)
    try {
      run(file, disk, () => {
        disk.close()
        disk = new LedgerDb(file)
        return disk
      })
    } finally {
      disk.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function observe(file: string, next = false): Observation {
  const sha = next ? candidate : release
  return {
    observedUTC: next ? '2026-12-17T20:01:00.000Z' : '2026-12-17T20:00:00.000Z',
    service: 'srv-dcgk6i6gekts73f9hccg',
    disk: 'dsk-dcgk6iegekts73f9hcsg',
    deploy: next ? 'dep-sampleb' : 'dep-samplea',
    sha,
    result: { check: 'PRECHECK_OK', release: sha, ...inspect(file, validateEntry) },
  }
}

function post(disk: LedgerDb) {
  const token = randomBytes(32).toString('hex')
  return createApi(disk, { orgId, token }).postEvent('Bearer ' + token, draft)
}

test('A WAL reader ignores an interrupted uncommitted writer and preserves a deduplicated six-decimal posting', () =>
  onTestDisk((file, disk, reopen) => {
    expect(post(disk).ok).toBe(true)
    const first = observe(file)
    expect(first.result.walBytes).toBeGreaterThan(32)
    disk.db.exec("BEGIN IMMEDIATE; UPDATE orgs SET ledger_json='{}'")
    const during = observe(file, true)
    expect(continuity(first, during).status).toBe('OFFLINE_CONTENT_MATCH_ONLY')
    const reopened = reopen()
    // Freeze writers for the restart comparison. The duplicate attempt
    // intentionally appends an audit event, so validate it separately.
    const after = observe(file, true)
    expect(after.result.entries).toBe(1)
    expect(after.result.counts.events).toBe(1)
    const entry = JSON.parse(String(reopened.db.query('SELECT ledger_json FROM orgs').values()[0][0])).journal[0]
    expect(entry.lines.map((line: {amountMinor:string}) => line.amountMinor)).toEqual(['100001', '100001'])
    expect(continuity(first, after).restartProven).toBe(false)
    expect(continuity(first, after).replayAllowed).toBe(false)
    const original = reopened.loadLedger(orgId)!
    const retry = post(reopened)
    expect(retry.ok && retry.duplicate).toBe(true)
    const ledger = reopened.loadLedger(orgId)!
    expect(ledger.events).toEqual(original.events)
    expect(ledger.journal).toEqual(original.journal)
    expect(ledger.audit[ledger.audit.length - 1]?.action).toBe('event.duplicate')
    const audited = observe(file, true)
    expect(audited.result.counts.audit).toBe(first.result.counts.audit + 1)
    expect(() => continuity(first, audited)).toThrow()
  }))

test('Correct DDL and balanced sums alone cannot validate an orphan, duplicate or mismatched journal', () =>
  onTestDisk((file, disk) => {
    expect(post(disk).ok).toBe(true)
    const original = String(disk.db.query('SELECT ledger_json FROM orgs').values()[0][0])
    const j = JSON.parse(original).journal[0]
    for (const journal of [[], [j, { ...j, id: 'copy' }], [{ ...j, eventId: 'other' }], [{ ...j, idempotencyKey: 'other' }], [{ ...j, currency: 'BRL' }]]) {
      const updated = JSON.stringify({ ...JSON.parse(original), journal })
      disk.db.query('UPDATE orgs SET ledger_json=?').run(updated)
      expect(() => inspect(file, validateEntry)).toThrow('inspection_failed')
      expect(disk.db.query('SELECT ledger_json FROM orgs').values()).toEqual([[updated]])
    }
  }))

test('A changed disk, realm, release, event count or digest cannot pass continuity validation', () =>
  onTestDisk((file, disk) => {
    const a = observe(file)
    const b = observe(file, true)
    for (const change of [{disk: 'other'}, {service:'other'}, {sha:release}, {deploy:a.deploy}, {observedUTC:a.observedUTC}])
      expect(() => continuity(a, { ...b, ...change })).toThrow()
    for (const change of [{counts:{}}, {mode:'0644'}, {integrity:'fail'}, {check:'partial'}, {ledgerHash:'0'.repeat(64)}, {sessions:-1}])
      expect(() => continuity(a, { ...b, result: { ...b.result, ...change } })).toThrow()
    const report = continuity(a, { ...b, result: { ...b.result, sessions: 2 } })
    expect(report.sessionCountChanged).toBe(true)
    expect(report.sessionValidityProven).toBe(false)
    expect(report.restoreAllowed).toBe(false)
    expect(post(disk).ok).toBe(true)
    expect(() => continuity(a, observe(file, true))).toThrow()
  }))

test('A pre-login host, a Copilot display ID and an unrelated realm cannot impersonate the ERP view', () => {
  const workspace = { organizationId: orgId, workspaceId: orgId, canChat: true }
  const view = 'e'.repeat(24)
  expect(sessionIdentity(stagingOrigin, {authenticated:false})).toBeNull()
  for (const change of [{}, {sessionView:'e'.repeat(20)}, {sessionView:view, organizationId:'another'}, {sessionView:view, workspaceId:'local'}])
    expect(() => sessionIdentity(stagingOrigin, {authenticated:true, workspace:{...workspace,...change}})).toThrow()
  expect(sessionIdentity(stagingOrigin, {authenticated:true, workspace:{...workspace,sessionView:view}})).toEqual({org:orgId,view,renew:false})
})

test('The isolated certification branch only targets its reviewed predecessor in verification CI', () => {
  const raw = readFileSync('.github/workflows/copilot-recovery.yml', 'utf8')
  const workflow = Bun.YAML.parse(raw) as {on:{push:{branches:string[]},pull_request:{branches:string[]}},jobs:{verify:{if:string}}}
  const head='work/erp-2.3e.2.7-real-data-staging-certification'
  const base='work/erp-2.3e.2.6-hosted-enterprise-certification'
  expect(workflow.on.push.branches).toContain(head)
  expect(workflow.on.pull_request.branches).toContain(base)
  expect(workflow.jobs.verify.if).toContain("github.head_ref == '" + head + "' && github.base_ref == '" + base + "'")
  expect(raw).not.toMatch(/pull_request_target|write-all|contents: write|git push|pages deploy/)
})
