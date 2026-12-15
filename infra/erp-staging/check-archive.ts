// Disposable recovery exercise. Keys are generated and destroyed locally.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { appendFileSync, constants, copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { SessionStore } from '../../server/session'
import type { EventDraft } from '../../src/lib/accounting/types'
import assert from 'node:assert/strict'
import { initializeStaging } from '../../server/staging'
import { archive } from '../../server/staging-archive'
import { hash } from '../../server/staging-copy'
import { LedgerDb } from '../../server/db'
import { createApi } from '../../server/api'
import { stagingOrganization as orgId } from '../../src/lib/staging-realm'
import { randomBytes } from 'node:crypto'

process.umask(0o077)
const tools = resolve(process.argv[2]), binary = join(tools, 'age'), keygen = join(tools, 'age-keygen')
assert.equal(await hash(keygen), 'bcc001aa922dd062ebc8a83385abac101737e3cab7e7efc316097c374fabb7e3')
const root = mkdtempSync(join(tmpdir(), 'recovery-test-'))
try {
  const identity = join(root, 'identity'), file = join(root, 'staging.sqlite')
  const vault = join(root, 'vault'), backup = join(vault, 'staging.sqlite.age')
  execFileSync(keygen, ['-pq=false', '-o', identity], { stdio: 'ignore' })
  const recipient = execFileSync(keygen, ['-y', identity], { encoding: 'utf8' }).trim()
  initializeStaging(file)
  const db = new LedgerDb(file)
  const token = randomBytes(32).toString('hex')
  try {
    const api = createApi(db, { orgId, token })
    const sessions = new SessionStore(3600000, db, 'restore-test')
    const session = sessions.create(orgId)
    const event: EventDraft = {
      orgId, idempotencyKey: 'offline-test', type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'one' }, occurredAt: '2026-11-22T10:00:00.000Z',
      accountingDate: '2026-11-22', currency: 'USDC', amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'one' },
      confirmation: 'confirmed',
    }
    assert.ok(api.postEvent('Bearer ' + token, event).ok)
    const old = await archive(binary, file, vault, { recipient })
    assert.ok('ciphertext' in old && old.entries === 1)
    const evidence = { identity, plaintext: old.sha256, ciphertext: old.ciphertext }
    // Simulate a second download into different storage; no network, key export
    // or assumption that two directories constitute independent hosted vaults.
    const second = join(root, 'second.age')
    copyFileSync(backup, second, constants.COPYFILE_EXCL)
    assert.equal(await hash(second), old.ciphertext)
    const newer = api.postEvent('Bearer ' + token, {
      ...event, idempotencyKey: 'later', source: { ...event.source, recordId: 'two' },
      payload: { ...event.payload, cashEntryId: 'two' },
    })
    assert.ok(newer.ok && !newer.duplicate)
    const restored = await archive(binary, backup, join(root, 'new'), evidence)
    assert.equal(restored.ledgerHash, old.ledgerHash)
    assert.equal(restored.events, old.events)
    await assert.rejects(archive(binary, backup, root, evidence))
    await assert.rejects(archive(binary, backup, join(root, 'wrong'), { ...evidence, plaintext: '0'.repeat(64) }))
    appendFileSync(backup, 'corrupt')
    await assert.rejects(archive(binary, backup, join(root, 'bad'), evidence))
    await assert.rejects(archive(binary, backup, join(root, 'tampered'), { ...evidence, ciphertext: await hash(backup) }))
    const alternate = await archive(binary, second, join(root, 'alternative'), evidence)
    for (const result of [restored, alternate]) {
      assert.equal(result.schema, 9)
      assert.equal(result.events, 1)
      assert.equal(result.entries, 1)
      assert.equal(result.receipts, old.receipts)
      assert.equal(result.ledgerHash, old.ledgerHash)
    }
    for (const path of ['new', 'alternative']) {
      const copy = new LedgerDb(join(root, path, 'staging.sqlite'))
      try {
        assert.equal(new SessionStore(3600000, copy, 'restore-test').validate(session.id), null)
        assert.equal(copy.db.query('SELECT COUNT(*) FROM web_sessions').values()[0][0], 0)
        const retry = createApi(copy, { orgId, token }).postEvent('Bearer ' + token, event)
        assert.ok(retry.ok && retry.duplicate)
        assert.equal(copy.db.query('SELECT COUNT(*) FROM events').values()[0][0], 1)
      } finally { copy.close() }
    }
    assert.ok(sessions.validate(session.id))
    assert.equal(db.db.query('SELECT COUNT(*) FROM events').values()[0][0], 2)
    console.log('Encrypted recovery OK. Two local restores, sessions invalidated, replay deduplicated, newer live WAL preserved. Balanced journal, overwrite and tamper denied.')
  } finally { db.close() }
} finally { rmSync(root, { recursive: true, force: true }) }
