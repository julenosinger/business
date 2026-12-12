import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { transformWithEsbuild, type Connect, type Plugin } from 'vite'
import { isCheckoutPreview, isolatedApi } from './isolation'

export function sandboxBuild(mode: string, env: Record<string, string | undefined>, localBranch: () => string) {
  const refs = [env.CF_PAGES_BRANCH, env.VERCEL_GIT_COMMIT_REF, env.GITHUB_HEAD_REF, env.GITHUB_REF_NAME]
  const sandbox = mode === 'checkoutarc' || refs.some(isCheckoutPreview) ||
    (!refs.some(Boolean) && isCheckoutPreview(localBranch()))
  if (sandbox && (env.VERCEL_ENV === 'production' || refs.includes('main'))) {
    throw new Error('CheckoutArc preview cannot target production')
  }
  return sandbox
}

export function localBranch() {
  try {
    return execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch { return '' }
}

function localApi(server: { middlewares: Connect.Server }) {
  server.middlewares.use('/api', (req, res) => {
    const path = new URL('/api' + req.url, 'http://localhost')
    const response = isolatedApi(new Request(path, { method: req.method }))
    res.writeHead(response.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    void response.text().then(body => res.end(body))
  })
}

export function sandboxPlugin(): Plugin {
  const html = readFileSync('checkoutarc/preview.html', 'utf8')
  return {
    name: 'checkoutarc-isolation',
    configureServer: localApi,
    configurePreviewServer: localApi,
    transformIndexHtml: { order: 'pre', handler: () => html },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "estockmerge.svg", source: readFileSync("public/estockmerge.svg") })
      const source = readFileSync('checkoutarc/isolation.ts', 'utf8')
      const worker = await transformWithEsbuild(source, 'isolation.ts', { target: 'es2022', format: 'esm' })
      this.emitFile({ type: 'asset', fileName: '_worker.js', source: worker.code })
    },
  }
}
