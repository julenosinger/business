// Disposable exercise with the published upstream CLI test vector only.
// No key generation here. The vector is public and must never protect user data.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendFileSync,
  constants,
  copyFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  statSync,
  mkdirSync,
  symlinkSync,
} from 'node:fs'
import { SessionStore } from '../../server/session'
import type { EventDraft } from '../../src/lib/accounting/types'
import assert from 'node:assert/strict'
import { initializeStaging } from '../../server/staging'
import { archive, hybrid, recipientPin, inspectEnvelope } from '../../server/staging-archive'
import { copyStage, hash } from '../../server/staging-copy'
import { LedgerDb } from '../../server/db'
import { createApi } from '../../server/api'
import { stagingOrganization as orgId } from '../../src/lib/staging-realm'
import { createHash, randomBytes } from 'node:crypto'

import { verifyPQReceipt, verifyRestore } from '../erp-certification/receipt'
assert.ok(!process.env.RENDER && !process.env.RENDER_GIT_COMMIT && !process.env.GBOS_DB_PATH)
process.umask(0o077)
const tools = resolve(process.argv[2]),
  binary = join(tools, 'age'),
  keygen = join(tools, 'age-keygen')
assert.equal(await hash(keygen), 'bcc001aa922dd062ebc8a83385abac101737e3cab7e7efc316097c374fabb7e3')
const root = mkdtempSync(join(tmpdir(), 'recovery-test-'))
try {
  const identity = join(root, 'identity'),
    file = join(root, 'staging.sqlite')
  const vault = join(root, 'vault'),
    backup = join(vault, 'staging.sqlite.age')
  const vector = execFileSync('curl', [
    '-q',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '-fsSL',
    '--retry',
    '2',
    '--max-time',
    '30',
    'https://raw.githubusercontent.com/FiloSottile/age/v1.4.0/cmd/age/testdata/hybrid.txt',
  ])
  assert.equal(
    createHash('sha256').update(vector).digest('hex'),
    '19654b6e768a83a5ee82f781b7dc7fd2633c91cb57d1c7dc8bef68d91aebaf4c',
  )
  const classic = join(root, 'old-test-vector')
  const lines = vector.toString().split('\n')
  for (const [path, len] of [
    [identity, 77],
    [classic, 74],
  ] as const) {
    const line = lines.find((x) => x.startsWith('AGE-SECRET-KEY-') && x.length === len)
    assert.ok(line)
    writeFileSync(path, line + '\n', { mode: 0o600, flag: 'wx' })
  }
  const derive = (path: string) => execFileSync(keygen, ['-y', path], { encoding: 'utf8' }).trim()
  const recipient = derive(identity)
  const recipientSha256 = recipientPin(recipient)
  assert.equal(recipientSha256, 'd41cb81cf6b9a2c10a03a72ac63893a57667341760b8ecf00ccb3f0b0ca81853')
  const inputs = { recipient, recipientSha256 }
  const invalid = recipient.slice(0, -1) + (recipient.endsWith('x') ? 'y' : 'x')
  await assert.rejects(archive(binary, file, vault, { ...inputs, recipient: derive(classic) }), /native_pq/)
  await assert.rejects(archive(binary, file, vault, { ...inputs, recipientSha256: '0'.repeat(64) }), /unapproved/)
  await assert.rejects(
    archive(binary, file, vault, { recipient: invalid, recipientSha256: recipientPin(invalid) }),
    /Command failed/,
  )
  execFileSync('python3', ['-I', '-B', 'infra/erp-certification/check-owner.py', tools, identity], {
    stdio: 'inherit',
  })
  initializeStaging(file)
  const db = new LedgerDb(file)
  const token = randomBytes(32).toString('hex')
  try {
    const api = createApi(db, { orgId, token })
    const sessions = new SessionStore(3600000, db, 'restore-test')
    const session = sessions.create(orgId)
    const event: EventDraft = {
      orgId,
      idempotencyKey: 'offline-test',
      type: 'cashbook.income',
      source: { module: 'cashbook', recordId: 'one' },
      occurredAt: '2026-11-22T10:00:00.000Z',
      accountingDate: '2026-11-22',
      currency: 'USDC',
      amountMinor: '100001',
      payload: { category: 'Outras receitas', description: 'synthetic', cashEntryId: 'one' },
      confirmation: 'confirmed',
    }
    assert.ok(api.postEvent('Bearer ' + token, event).ok)
    const old = await archive(binary, file, vault, inputs)
    assert.ok('ciphertext' in old && old.entries === 1)
    assert.equal(old.encryption, hybrid)
    assert.equal(old.recipientSha256, recipientSha256)
    assert.equal(await inspectEnvelope(binary, backup), hybrid)
    await assert.rejects(archive(binary, file, vault, inputs))
    assert.equal(await hash(backup), old.ciphertext)
    const evidence = { identity, recipientSha256, plaintext: old.sha256, ciphertext: old.ciphertext }
    // Simulate a second download into different storage; no network, key export
    // or assumption that two directories constitute independent hosted vaults.
    const second = join(root, 'second.age')
    copyFileSync(backup, second, constants.COPYFILE_EXCL)
    assert.equal(await hash(second), old.ciphertext)
    function counts<T extends { events: unknown; receipts: unknown }>(value: T) {
      assert.ok(typeof value.events === 'number' && typeof value.receipts === 'number')
      return { ...value, events: value.events, receipts: value.receipts }
    }
    const seal = { ...counts(old), release: '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b' }
    const scope = { accountId: 'synthetic', bucketId: 'private' }
    const pin = { ...scope, seal, slot: 'daily' as const, utc: '2026-01-01T00:00:00.000Z', fileId: 'version' }
    const bucket = {
      ...scope,
      bucketName: 'estockmerge-erp-staging-vault-8fb5301',
      bucketType: 'allPrivate',
      lifecycleRules: [],
      corsRules: [],
      fileLockConfiguration: {
        isClientAuthorizedToRead: true,
        value: { isFileLockEnabled: false, defaultRetention: { mode: null, period: null } },
      },
    }
    const info = {
      ...scope,
      fileId: pin.fileId,
      action: 'upload',
      contentLength: statSync(second).size,
      uploadTimestamp: Date.parse(pin.utc),
      fileName: 'staging/sqlite-pq-v1/' + seal.release + '/' + pin.utc + '/daily/staging.sqlite.age',
      fileRetention: { isClientAuthorizedToRead: true, value: { mode: null, retainUntilTimestamp: null } },
    }
    const verify = (b = bucket, i = info) => verifyPQReceipt(pin, b, i, second, binary, recipientSha256)
    assert.equal((await verify()).receipt, 'pq-ciphertext-private-no-lock')
    await assert.rejects(verify({ ...bucket, bucketType: 'allPublic' }))
    await assert.rejects(
      verify({
        ...bucket,
        fileLockConfiguration: { ...bucket.fileLockConfiguration, isClientAuthorizedToRead: false },
      }),
    )
    await assert.rejects(verify(bucket, { ...info, fileId: 'latest' }))
    await assert.rejects(verify(bucket, { ...info, fileName: info.fileName.replace('-pq-v1', '') }))
    await assert.rejects(verifyPQReceipt(pin, bucket, info, second, binary, 'f'.repeat(64)))
    await assert.rejects(
      archive(binary, backup, join(root, 'other'), { ...evidence, recipientSha256: '1'.repeat(64) }),
    )
    await assert.rejects(archive(binary, backup, join(root, 'downgrade'), { ...evidence, legacy: true }))
    // Simulate an archive from the old release, solely on this disposable ledger.
    const history = join(root, 'legacy.age')
    const snapshot = await copyStage('backup', file, join(root, 'fixture'))
    execFileSync(binary, ['-r', derive(classic), '-o', history, join(root, 'fixture', 'staging.sqlite')], {
      stdio: 'ignore',
    })
    const oldProof = { identity: classic, ciphertext: await hash(history), plaintext: snapshot.sha256 }
    await assert.rejects(archive(binary, history, join(root, 'auto'), { ...oldProof, recipientSha256 }))
    const later = await archive(binary, history, join(root, 'historical'), { ...oldProof, legacy: true })
    assert.equal(later.ledgerHash, old.ledgerHash)
    assert.equal(later.encryption, 'X25519')
    assert.equal(await hash(history), oldProof.ciphertext)
    // A rollback of the ERP must not strand new PQ snapshots. Exercise the
    // original recovery CLI on both pinned releases, never their old seal path.
    for (const release of [
      'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3',
      '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b',
    ]) {
      const checkout = join(root, release)
      mkdirSync(checkout)
      execFileSync('tar', ['xf', '-', '-C', checkout], {
        input: execFileSync('git', ['archive', release, 'server', 'src', 'package.json', 'tsconfig.json'], {
          maxBuffer: 96 * 1024 * 1024,
        }),
      })
      symlinkSync(resolve('node_modules'), join(checkout, 'node_modules'))
      const prior = join(checkout, 'server/staging-archive.ts')
      assert.equal(await hash(prior), '36a860bc5d37f00d84ebef47e29ebb22934a261935928c76f6ddf49f8004296c')
      const report = JSON.parse(
        execFileSync(
          process.execPath,
          [prior, 'recover', binary, join(checkout, 'proof'), identity, second, old.ciphertext, old.sha256],
          { cwd: checkout, encoding: 'utf8', env: { GBOS_DEPLOYMENT: 'staging', TMPDIR: root } },
        ),
      )
      assert.equal(report.ledgerHash, old.ledgerHash)
      assert.equal(report.schema, 9)
      assert.equal(report.entries, 1)
      assert.equal(await hash(second), old.ciphertext)
      console.log('Read-only compatibility OK with prior recovery program', release)
    }
    const newer = api.postEvent('Bearer ' + token, {
      ...event,
      idempotencyKey: 'later',
      source: { ...event.source, recordId: 'two' },
      payload: { ...event.payload, cashEntryId: 'two' },
    })
    assert.ok(newer.ok && !newer.duplicate)
    const restored = await archive(binary, backup, join(root, 'new'), evidence)
    assert.ok('sourceSha256' in restored)
    assert.equal(verifyRestore(seal, counts(restored)).journal, 'logical-match')
    assert.equal(restored.ledgerHash, old.ledgerHash)
    assert.equal(restored.events, old.events)
    await assert.rejects(archive(binary, backup, root, evidence))
    await assert.rejects(archive(binary, backup, join(root, 'wrong'), { ...evidence, plaintext: '0'.repeat(64) }))
    const damaged = join(root, 'damaged.age')
    copyFileSync(backup, damaged, constants.COPYFILE_EXCL)
    appendFileSync(damaged, 'corrupt')
    await assert.rejects(archive(binary, damaged, join(root, 'bad'), evidence))
    await assert.rejects(
      archive(binary, damaged, join(root, 'tampered'), { ...evidence, ciphertext: await hash(damaged) }),
    )
    assert.equal(await hash(backup), old.ciphertext)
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
      } finally {
        copy.close()
      }
    }
    assert.ok(sessions.validate(session.id))
    assert.equal(db.db.query('SELECT COUNT(*) FROM events').values()[0][0], 2)
    console.log(
      'PQ recovery OK. Native hybrid envelope, synthetic B2 no-lock receipt and explicit legacy recovery. Two local restores, sessions invalidated, replay deduplicated, newer live WAL preserved. Balanced journal, overwrite and tamper denied.',
    )
  } finally {
    db.close()
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
