// Operator only. New archives must be native age ML-KEM-768 + X25519.
// Legacy X25519 recovery is a separate, explicit, offline-only operation.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { copyStage, hash } from './staging-copy'
import { checkHost, volume } from './staging'

const pinned = {
  age: '6626cb0c408c915ed7a0142e07a372407b7026acc851ae9850bdfed17f5707af',
  'age-keygen': 'bcc001aa922dd062ebc8a83385abac101737e3cab7e7efc316097c374fabb7e3',
  'age-inspect': '8335bc01e1aafbcb18d58d6e83ba0ba261fa2aad891736e5a07627fb694c486f',
}
const checksum = /^[a-f0-9]{64}$/
// Do not admit known public demonstration keys to operational backups.
const publishedExamples = new Set([
  'd41cb81cf6b9a2c10a03a72ac63893a57667341760b8ecf00ccb3f0b0ca81853',
  'ec4f25e8c1c6bed2da27a5a8ba7d7f57d9fba4277957a30d73a4f8d3e37f2c9d',
  '564771996f98c86d4938e20c04616f13ad51ec87705ed9e9f1e891812b78d57a',
])
export const hybrid = 'mlkem768x25519'
export function recipientPin(input: string) {
  if (!/^age1pq1[023456789acdefghjklmnpqrstuvwxyz]{1952}$/.test(input))
    throw Error('one_native_pq_recipient_required')
  return createHash('sha256').update(input, 'ascii').digest('hex')
}

async function tool(binary: string, name: keyof typeof pinned) {
  const path = name === 'age' ? binary : join(dirname(binary), name)
  if (!isAbsolute(path) || !lstatSync(path).isFile() || (await hash(path)) !== pinned[name])
    throw Error('unverified_archive_tool_or_path')
  return path
}

// age-inspect reports the recipient types. Only age -d authenticates the file.
export async function inspectEnvelope(binary: string, path: string, legacy = false) {
  const inspect = await tool(binary, 'age-inspect')
  if (!isAbsolute(path) || !lstatSync(path).isFile()) throw Error('invalid_archive_file')
  const meta = JSON.parse(
    execFileSync(inspect, ['--json', path], {
      encoding: 'utf8',
      env: {},
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8192,
    }),
  )
  const scheme = legacy ? 'X25519' : hybrid
  if (
    meta.version !== 'age-encryption.org/v1' ||
    meta.armor !== false ||
    meta.postquantum !== (legacy ? 'no' : 'yes') ||
    !Array.isArray(meta.stanza_types) ||
    meta.stanza_types.length !== 1 ||
    meta.stanza_types[0] !== scheme
  )
    throw Error('unexpected_encryption_method')
  return scheme
}

function sync(path: string) {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

type Operation =
  | { recipient: string; recipientSha256: string }
  | ({ identity: string; plaintext: string; ciphertext: string } & (
      | { legacy: true }
      | { legacy?: false; recipientSha256: string }
    ))

export async function archive(binary: string, source: string, directory: string, operation: Operation) {
  if (![binary, source, directory].every(isAbsolute)) throw Error('absolute_paths_required')
  await tool(binary, 'age')
  if (
    !('recipient' in operation) &&
    (process.env.RENDER ||
      process.env.RENDER_GIT_COMMIT ||
      process.env.CF_PAGES ||
      [directory, source, operation.identity].some(
        (p) => resolve(p) === '/data' || resolve(p).startsWith('/data/'),
      ))
  )
    throw Error('separate_recovery_host_required')
  const work = mkdtempSync(join(tmpdir(), 'erp-private-'))
  const run = (...args: string[]) => execFileSync(binary, args, { stdio: 'ignore', env: { HOME: work } })
  try {
    const plain = join(work, 'staging.sqlite')
    if ('recipient' in operation) {
      const recipientSha256 = recipientPin(operation.recipient)
      if (
        operation.recipientSha256 !== recipientSha256 ||
        (publishedExamples.has(recipientSha256) &&
          (import.meta.main || process.env.RENDER || resolve(source) === volume))
      )
        throw Error('unapproved_recipient')
      // The pinned native implementation validates the Bech32 checksum and the key
      // before SQLite is opened. No recipients file, plugin or passphrase fallback.
      run('-r', operation.recipient)
      const snapshot = await copyStage('backup', source, join(work, 'snapshot'))
      mkdirSync(directory, { mode: 0o700 })
      const file = join(directory, 'staging.sqlite.age')
      const pending = mkdtempSync(join(directory, '.sealing-'))
      try {
        const path = join(pending, 'ciphertext')
        run('-r', operation.recipient, '-o', path, join(work, 'snapshot', 'staging.sqlite'))
        const encryption = await inspectEnvelope(binary, path)
        sync(path)
        const ciphertext = await hash(path)
        linkSync(path, file)
        sync(directory)
        return { ...snapshot, ciphertext, encryption, recipientSha256, ageVersion: '1.4.0' }
      } finally {
        rmSync(pending, { recursive: true, force: true })
      }
    }
    const stat = lstatSync(operation.identity)
    if (
      !isAbsolute(operation.identity) ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.size > 8192 ||
      !lstatSync(source).isFile() ||
      !checksum.test(operation.plaintext) ||
      !checksum.test(operation.ciphertext) ||
      (await hash(source)) !== operation.ciphertext
    )
      throw Error('invalid_recovery_evidence')
    const encryption = await inspectEnvelope(binary, source, operation.legacy === true)
    const keygen = await tool(binary, 'age-keygen')
    // Native age identities only. No execution of an identity plugin.
    const key = execFileSync(keygen, ['-y', operation.identity], {
      encoding: 'utf8',
      env: { HOME: work },
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8192,
    }).replace(/\r?\n$/, '')
    if (
      operation.legacy === true
        ? !/^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(key)
        : recipientPin(key) !== operation.recipientSha256
    )
      throw Error('wrong_recovery_identity')
    run('-d', '-i', operation.identity, '-o', plain, source)
    if ((await hash(source)) !== operation.ciphertext) throw Error('archive_changed')
    const copy = await copyStage('restore', plain, directory, operation.plaintext)
    return {
      ...copy,
      encryption,
      sourceSha256: operation.plaintext,
      sourceCiphertext: operation.ciphertext,
      ...(operation.legacy === true ? {} : { recipientSha256: operation.recipientSha256 }),
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  process.umask(0o077)
  try {
    const [, , mode, binary, directory, key, arg, ciphertext, plaintext, pin, ...extra] = process.argv
    if (process.env.GBOS_DEPLOYMENT !== 'staging' || extra.length) throw Error('staging_only')
    if (mode === 'seal' && arg && !ciphertext && !plaintext && !pin) {
      checkHost(process.env, await Bun.file('/proc/self/mountinfo').text())
      if (!isAbsolute(key) || !lstatSync(key).isFile() || lstatSync(key).size > 2050)
        throw Error('public_file_required')
      const recipient = readFileSync(key, 'utf8').replace(/\r?\n$/, '')
      const evidence = await archive(binary, volume, directory, { recipient, recipientSha256: arg })
      console.log(JSON.stringify({ release: process.env.GBOS_RELEASE, ...evidence }))
    } else if (mode === 'recover' && pin && plaintext) {
      console.log(
        JSON.stringify(
          await archive(binary, arg, directory, { identity: key, ciphertext, plaintext, recipientSha256: pin }),
        ),
      )
    } else if (mode === 'recover-legacy' && !pin && plaintext) {
      console.log(
        JSON.stringify(
          await archive(binary, arg, directory, { identity: key, ciphertext, plaintext, legacy: true }),
        ),
      )
    } else throw Error('invalid_archive_command')
  } catch {
    console.error('STOP. Archive operation rejected. Keep earlier copies and check trusted evidence.')
    process.exitCode = 1
  }
}
