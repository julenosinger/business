import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'

// Offline packaging only. No Cloudflare credentials or automatic deploy.
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const release = git('rev-parse', 'HEAD')
if (!/^[0-9a-f]{40}$/.test(release) || git('status', '--porcelain')) throw Error('Clean commit required')
git('merge-base', '--is-ancestor', '42a6a054a2f7afb04a12ef3f898ccd4489953e45', release)
const directory = process.argv[2]
if (!directory) throw Error('Use a separate, clean output directory')
const result = await build({
  entryPoints: ['infra/erp-preview/worker.ts'],
  bundle: true, format: 'esm', target: 'es2022', minify: true, write: false,
  define: { __PAGES_RELEASE__: JSON.stringify(release) },
})
await writeFile(join(directory, '_worker.js'), result.outputFiles[0].contents, { flag: 'wx' })
await copyFile('infra/erp-preview/_routes.json', join(directory, '_routes.json'), 1)
