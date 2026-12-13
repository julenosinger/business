// Disposable recovery exercise. Keys are generated and destroyed locally.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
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
    assert.ok(api.postEvent('Bearer ' + token, {
      orgId, idempotencyKey: 'offline-test', type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'one' }, occurredAt: '2026-11-22T10:00:00.000Z',
      accountingDate: '2026-11-22', currency: 'USDC', amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'one' },
      confirmation: 'confirmed',
    }).ok)
    const old = await archive(binary, file, vault, { recipient })
    assert.ok('ciphertext' in old && old.entries === 1)
    const evidence = { identity, plaintext: old.sha256, ciphertext: old.ciphertext }
    const restored = await archive(binary, backup, join(root, 'new'), evidence)
    assert.equal(restored.ledgerHash, old.ledgerHash)
    assert.equal(restored.events, old.events)
    await assert.rejects(archive(binary, backup, root, evidence))
    await assert.rejects(archive(binary, backup, join(root, 'wrong'), { ...evidence, plaintext: '0'.repeat(64) }))
    appendFileSync(backup, 'corrupt')
    await assert.rejects(archive(binary, backup, join(root, 'bad'), evidence))
    await assert.rejects(archive(binary, backup, join(root, 'tampered'), { ...evidence, ciphertext: await hash(backup) }))
    console.log('Encrypted recovery OK. Live WAL, balanced journal, matching events, overwrite and tamper denied.')
  } finally { db.close() }
} finally { rmSync(root, { recursive: true, force: true }) }
