// Dedicated Render entrypoint. No migrations, file creation or automatic recovery
// on normal starts. Keep the commissioning probe separate from ERP health.
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { checkHost, volume, initializeStaging, verifyVolume } from './staging'

if (import.meta.main) {
  checkHost(process.env, readFileSync('/proc/self/mountinfo', 'utf8'))
  if (realpathSync('/data') !== '/data') throw Error('unexpected_mount')
  const mode = process.argv[2] ?? 'serve'
  if (mode === 'serve') {
    await import('./index')
  } else if (mode === 'commission') {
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
  } else if (mode === 'init') {
    if (readdirSync('/data').some((name) => name !== 'lost+found')) throw Error('nonempty_staging_disk')
    initializeStaging(volume)
    verifyVolume(volume)
    console.log('Staging schema verified')
  } else throw Error('unknown_staging_command')
}
