// Offline operator boundary. Encryption uses age's standard file format.
// The restore key is held on a separate recovery machine, never on Render.
import { execFileSync } from 'node:child_process'
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { copyStage, hash } from './staging-copy'
import { checkHost, volume } from './staging'

const pinned = '6626cb0c408c915ed7a0142e07a372407b7026acc851ae9850bdfed17f5707af'
const checksum = /^[a-f0-9]{64}$/
function sync(path: string) {
  const fd = openSync(path, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

export async function archive(
  binary: string, source: string, directory: string,
  operation: { recipient: string } | { identity: string; plaintext: string; ciphertext: string },
) {
  if (![binary, source, directory].every(isAbsolute) || (await hash(binary)) !== pinned)
    throw Error('unverified_archive_tool_or_path')
  const work = mkdtempSync(join(tmpdir(), 'erp-private-'))
  const run = (...args: string[]) => execFileSync(binary, args, { stdio: 'ignore', env: { HOME: work } })
  try {
    const plain = join(work, 'staging.sqlite')
    if ('recipient' in operation) {
      if (!/^age1[0-9a-z]{58}$/.test(operation.recipient)) throw Error('expected_approved_x25519_recipient')
      const snapshot = await copyStage('backup', source, join(work, 'snapshot'))
      mkdirSync(directory, { mode: 0o700 })
      const file = join(directory, 'staging.sqlite.age')
      const pending = mkdtempSync(join(directory, '.sealing-'))
      try {
        const path = join(pending, 'ciphertext')
        run('-r', operation.recipient, '-o', path, join(work, 'snapshot', 'staging.sqlite'))
        sync(path)
        const ciphertext = await hash(path)
        linkSync(path, file)
        sync(directory)
        return { ...snapshot, ciphertext }
      } finally { rmSync(pending, { recursive: true, force: true }) }
    }
    const stat = lstatSync(operation.identity)
    if (!isAbsolute(operation.identity) || !stat.isFile() || stat.mode & 0o077 ||
      !checksum.test(operation.plaintext) || !checksum.test(operation.ciphertext) ||
      await hash(source) !== operation.ciphertext) throw Error('invalid_recovery_evidence')
    run('-d', '-i', operation.identity, '-o', plain, source)
    return await copyStage('restore', plain, directory, operation.plaintext)
  } finally { rmSync(work, { recursive: true, force: true }) }
}

if (import.meta.main) {
  process.umask(0o077)
  const [, , mode, binary, directory, key, source, ciphertext, plaintext] = process.argv
  if (process.env.GBOS_DEPLOYMENT !== 'staging') throw Error('staging_only')
  if (mode === 'seal' && !source) {
    checkHost(process.env, await Bun.file('/proc/self/mountinfo').text())
    const evidence = await archive(binary, volume, directory, { recipient: key })
    console.log(JSON.stringify({ release: process.env.GBOS_RELEASE, ...evidence }))
  } else if (mode === 'recover' && !process.env.RENDER && !process.env.RENDER_GIT_COMMIT && plaintext) {
    console.log(JSON.stringify(await archive(binary, source, directory, { identity: key, ciphertext, plaintext })))
  } else throw Error('invalid_archive_command')
}
