// Dedicated Render entrypoint. No migrations, file creation or automatic recovery
// on normal starts. Keep the commissioning probe separate from ERP health.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { checkHost, initializeStaging, verifyVolume } from './staging'

// This fingerprint binds inspection to one mount and release. The operator
// independently matches the provider disk ID before running init.
export function inspectEmpty(dir: string, mounts: string, env: NodeJS.ProcessEnv) {
  checkHost(env, mounts)
  const info = lstatSync(dir, { bigint: true })
  if (!info.isDirectory() || realpathSync(dir) !== dir) throw Error('unexpected_mount')
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name !== 'lost+found' || !lstatSync(path).isDirectory() || readdirSync(path).length)
      throw Error('nonempty_staging_disk')
  }
  const mount = mounts.split('\n').find((row) => row.split(' ')[4] === '/data')
  return createHash('sha256').update([env.GBOS_RELEASE, mount, info.dev, info.ino].join('|')).digest('hex')
}

export function commission(dir: string, mounts: string, env: NodeJS.ProcessEnv, fingerprint: string) {
  if (inspectEmpty(dir, mounts, env) !== fingerprint) throw Error('changed_mount_or_release')
  const file = join(dir, 'staging.sqlite')
  initializeStaging(file)
  verifyVolume(file)
  return { release: env.GBOS_RELEASE, fingerprint, schema: 9, integrity: 'ok' }
}

if (import.meta.main) {
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8')
  checkHost(process.env, mounts)
  if (realpathSync('/data') !== '/data') throw Error('unexpected_mount')
  const mode = process.argv[2] ?? 'serve'
  if (mode === 'serve') {
    await import('./index')
  } else if (mode === 'commission') {
    inspectEmpty('/data', mounts, process.env)
    // The operator can use the service shell on the live mount. This process
    // cannot serve business requests or initialize storage over HTTP.
    Bun.serve({
      port: Number(process.env.PORT ?? 10000),
      fetch(req) {
        if (req.method !== 'GET' || new URL(req.url).pathname !== '/commission')
          return Response.json({ error: 'not_in_service' }, { status: 503 })
        return Response.json({ service: 'commissioning', release: process.env.GBOS_RELEASE })
      },
    })
  } else if (mode === 'inspect') {
    console.log(JSON.stringify({ release: process.env.GBOS_RELEASE, fingerprint: inspectEmpty('/data', mounts, process.env) }))
  } else if (mode === 'init') {
    console.log(JSON.stringify(commission('/data', mounts, process.env, process.argv[3])))
  } else throw Error('unknown_staging_command')
}
