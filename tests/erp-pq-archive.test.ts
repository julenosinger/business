import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { hybrid, recipientPin } from '../server/staging-archive'
import { validatePQSeal, verifyReceipt, verifyRestore } from '../infra/erp-certification/receipt'

const approved = 'a'.repeat(64)
const seal = {
  mode: 'backup',
  schema: 9,
  entries: 3,
  events: 2,
  receipts: 1,
  release: '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b',
  ledgerHash: 'b'.repeat(64),
  sha256: 'c'.repeat(64),
  ciphertext: 'd'.repeat(64),
  encryption: hybrid,
  ageVersion: '1.4.0',
  recipientSha256: approved,
}

test('Recipient fingerprint covers the exact canonical bytes. Native age validates the key separately', () => {
  const shape = 'age1pq1' + 'q'.repeat(1952)
  expect(recipientPin(shape)).toBe(createHash('sha256').update(shape).digest('hex'))
  for (const bad of [
    'age1' + 'q'.repeat(58),
    '',
    shape + '\n',
    shape + '\n' + shape,
    shape.toUpperCase(),
    shape.slice(1),
    shape + '0',
    shape.slice(0, -1) + '!',
    'age1pq1...',
  ])
    expect(() => recipientPin(bad)).toThrow()
})

test('New evidence cannot use an old-format receipt or a different key or executable version', async () => {
  expect(() => validatePQSeal(seal, approved)).not.toThrow()
  for (const update of [
    { encryption: 'X25519' },
    { encryption: 'unknown' },
    { ageVersion: 'unreviewed' },
    { recipientSha256: 'd'.repeat(64) },
  ])
    expect(() => validatePQSeal({ ...seal, ...update }, approved)).toThrow()
  expect(() => validatePQSeal(seal, '')).toThrow()
  const pin = { seal, accountId: 'test', bucketId: 'test', fileId: 'test', utc: 'invalid', slot: 'daily' as const }
  await expect(verifyReceipt(pin, {} as never, {} as never, '')).rejects.toThrow('unverified_evidence')
})

test('Restore evidence is tied to the exact PQ source, independently of session removal', () => {
  const recovered = {
    ...seal,
    mode: 'restore',
    sha256: 'e'.repeat(64),
    sourceSha256: seal.sha256,
    sourceCiphertext: seal.ciphertext,
  }
  expect(verifyRestore(seal, recovered).journal).toBe('logical-match')
  for (const change of [
    { encryption: undefined },
    { encryption: 'X25519' },
    { recipientSha256: undefined },
    { recipientSha256: 'e'.repeat(64) },
    { sourceSha256: recovered.sha256 },
    { sourceCiphertext: seal.sha256 },
    { sourceCiphertext: undefined },
    { ledgerHash: seal.sha256 },
  ])
    expect(() => verifyRestore(seal, { ...recovered, ...change })).toThrow()
})
