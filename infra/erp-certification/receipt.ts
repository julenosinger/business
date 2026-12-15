// Offline verification only. The owner authenticates the inventory and seal separately.
// No B2 credentials, uploads, key creation or changes to a remote policy.
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, readFileSync } from 'node:fs'

import { hybrid, inspectEnvelope } from '../../server/staging-archive'

const day = 86_400_000
const releases = ['fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3', '8fb5301100a651fb42c7adc6683ae6d8d8d17a3b']
const bucketName = 'estockmerge-erp-staging-vault-8fb5301'
const maxBytes = 100_000_000
const digest = /^[a-f0-9]{64}$/
type Backup = {
  release: string
  mode: string
  schema: number
  entries: number
  events: number
  receipts: number
  ledgerHash: string
  sha256: string
  ciphertext: string
  encryption?: string
  recipientSha256?: string
  ageVersion?: string
}
type Rules = {
  isClientAuthorizedToRead: boolean
  value: {
    isFileLockEnabled: boolean
    defaultRetention: { mode: string | null; period: { duration: number; unit: string } | null }
  }
}
type Bucket = {
  accountId: string
  bucketId: string
  bucketName: string
  bucketType: string
  fileLockConfiguration: Rules
  lifecycleRules: unknown[]
  corsRules: unknown[]
}
type Info = {
  accountId: string
  bucketId: string
  fileId: string
  fileName: string
  action: string
  contentLength: number
  uploadTimestamp: number
  fileRetention: {
    isClientAuthorizedToRead: boolean
    value: { mode: string | null; retainUntilTimestamp: number | null }
  }
}
type Pin = {
  accountId: string
  bucketId: string
  fileId: string
  slot: 'daily' | 'weekly'
  utc: string
  seal: Backup
}

function check(condition: boolean) {
  if (!condition) throw new Error('unverified_evidence')
}
const count = (x: number) => Number.isSafeInteger(x) && x >= 0
export function verifyCapacity(
  existingBytes: number,
  versions: number,
  size: number,
  b2FreeBytes: number,
  renderFreeBytes: number,
) {
  check([existingBytes, versions, size, b2FreeBytes, renderFreeBytes].every(count))
  check(versions < 12 && size > 0 && size <= maxBytes && existingBytes + size <= 12 * maxBytes)
  check(b2FreeBytes >= size && renderFreeBytes >= size)
}

// Previous locked receipts remain independently verifiable. They cannot attest PQ readiness.
export async function verifyReceipt(pin: Pin, bucket: Bucket, info: Info, download: string, now = Date.now()) {
  check(pin.seal.encryption === undefined && pin.seal.recipientSha256 === undefined && !pin.seal.ageVersion)
  return verifyObject(pin, bucket, info, download, now, false)
}

export function validatePQSeal(seal: Backup, trustedRecipientHash: string) {
  check(
    seal.ageVersion === '1.4.0' &&
      seal.encryption === hybrid &&
      typeof trustedRecipientHash === 'string' &&
      digest.test(trustedRecipientHash) &&
      seal.recipientSha256 === trustedRecipientHash,
  )
}

export async function verifyPQReceipt(
  pin: Pin,
  bucket: Bucket,
  info: Info,
  download: string,
  binary: string,
  trustedRecipientHash: string,
  now = Date.now(),
) {
  validatePQSeal(pin.seal, trustedRecipientHash)
  const result = await verifyObject(pin, bucket, info, download, now, true)
  await inspectEnvelope(binary, download)
  return result
}

async function verifyObject(pin: Pin, bucket: Bucket, info: Info, download: string, now: number, pq: boolean) {
  const { seal, slot, utc } = pin
  check(['daily', 'weekly'].includes(slot) && releases.includes(seal.release))
  check(seal.mode === 'backup' && seal.schema === 9 && [seal.entries, seal.events, seal.receipts].every(count))
  check([seal.sha256, seal.ciphertext, seal.ledgerHash].every((s) => typeof s === 'string' && digest.test(s)))
  check([pin.accountId, pin.bucketId, pin.fileId].every((s) => typeof s === 'string' && s.trim().length > 0))
  check(
    bucket.accountId === pin.accountId &&
      info.accountId === pin.accountId &&
      bucket.bucketId === pin.bucketId &&
      info.bucketId === pin.bucketId &&
      info.fileId === pin.fileId,
  )
  check(
    bucket.bucketName === bucketName &&
      bucket.bucketType === 'allPrivate' &&
      Array.isArray(bucket.lifecycleRules) &&
      !bucket.lifecycleRules.length &&
      Array.isArray(bucket.corsRules) &&
      !bucket.corsRules.length,
  )
  const lock = bucket.fileLockConfiguration
  const rule = lock.value.defaultRetention
  check(lock.isClientAuthorizedToRead === true)
  if (pq) {
    check(lock.value.isFileLockEnabled === false && rule.mode === null && rule.period === null)
  } else {
    check(
      lock.value.isFileLockEnabled === true &&
        rule.mode === 'governance' &&
        rule.period?.duration === 7 &&
        rule.period.unit === 'days',
    )
  }
  check(
    new Date(utc).toISOString() === utc &&
      count(info.uploadTimestamp) &&
      Date.parse(utc) <= info.uploadTimestamp &&
      info.uploadTimestamp <= now,
  )
  const key =
    (pq ? 'staging/sqlite-pq-v1/' : 'staging/sqlite/') +
    seal.release +
    '/' +
    utc +
    '/' +
    slot +
    '/staging.sqlite.age'
  check(info.action === 'upload' && info.fileName === key)
  const r = info.fileRetention
  const until = r.value.retainUntilTimestamp
  check(r.isClientAuthorizedToRead === true)
  if (pq) {
    check(r.value.mode === null && until === null)
  } else {
    check(
      r.value.mode === 'governance' &&
        until !== null &&
        count(until) &&
        until >= info.uploadTimestamp + (slot === 'weekly' ? 28 : 7) * day &&
        until > now,
    )
  }
  const st = lstatSync(download)
  check(st.isFile() && st.size === info.contentLength && st.size > 0 && st.size <= maxBytes)
  const sha = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(download)) {
    bytes += chunk.length
    check(bytes <= maxBytes)
    sha.update(chunk)
  }
  check(bytes === st.size && sha.digest('hex') === seal.ciphertext)
  // This does not decrypt, verify financial state, or prove actual account ownership.
  return { receipt: pq ? 'pq-ciphertext-private-no-lock' : 'ciphertext-and-retention-match', slot, bytes, until }
}

export function verifyRestore(
  seal: Backup,
  recovered: Omit<Backup, 'ciphertext' | 'release'> & { sourceSha256?: string; sourceCiphertext?: string },
) {
  if (seal.encryption !== undefined || recovered.encryption === hybrid) {
    validatePQSeal(seal, recovered.recipientSha256 ?? '')
    check(
      recovered.encryption === hybrid &&
        digest.test(seal.sha256) &&
        digest.test(seal.ciphertext) &&
        recovered.sourceSha256 === seal.sha256 &&
        recovered.sourceCiphertext === seal.ciphertext,
    )
  }
  check(
    seal.mode === 'backup' &&
      seal.schema === 9 &&
      recovered.mode === 'restore' &&
      recovered.schema === 9 &&
      digest.test(recovered.sha256) &&
      digest.test(seal.ledgerHash) &&
      seal.ledgerHash === recovered.ledgerHash,
  )
  for (const field of ['entries', 'events', 'receipts'] as const)
    check(count(seal[field]) && seal[field] === recovered[field])
  return { journal: 'logical-match', schema: 9 }
}

if (import.meta.main) {
  try {
    const [, , mode, ...args] = process.argv
    check(mode === 'pq' || mode === 'legacy-locked')
    const binary = mode === 'pq' ? args.shift() : undefined
    const recipient = mode === 'pq' ? args.shift() : undefined
    const [pinPath, pinHash, bucketPath, infoPath, download, restorePath, ...extra] = args
    check(extra.length === 0 && digest.test(pinHash))
    const read = (path: string) => {
      const st = lstatSync(path)
      check(st.isFile() && st.size <= 65536)
      return readFileSync(path)
    }
    const data = read(pinPath)
    check(createHash('sha256').update(data).digest('hex') === pinHash)
    const pin = JSON.parse(data.toString())
    const json = (path: string) => JSON.parse(read(path).toString())
    console.log(
      JSON.stringify({
        ...(mode === 'pq'
          ? await verifyPQReceipt(pin, json(bucketPath), json(infoPath), download, binary ?? '', recipient ?? '')
          : await verifyReceipt(pin, json(bucketPath), json(infoPath), download)),
        ...(restorePath ? verifyRestore(pin.seal, json(restorePath)) : { journal: 'pending' }),
      }),
    )
  } catch {
    console.error('PARE: evidência ausente, inválida ou divergente.')
    process.exitCode = 1
  }
}
