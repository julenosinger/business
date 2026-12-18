// Anonymous, read-only acceptance checks. No arbitrary host, redirects, secrets or AI dispatch.
import assert from 'node:assert/strict'
import { stagingOrigin } from '../../src/lib/staging-realm.ts'

export async function verifyRoutes(release: string, read: (path: string) => Promise<Response>, previewPair = false) {
  assert.match(release, /^[a-f0-9]{40}$/)
  const expectedBun = previewPair ? 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3' : release
  const evidence: Record<string, number> = {}
  for (const [path, code] of Object.entries({
    health: 200, 'chat/status': 200, ledger: 401, 'operations/status': 401, 'copilot/status': 200,
  })) {
    const res = await read(path)
    assert.equal(res.status, code, path)
    assert.ok(res.headers.get('content-type')?.startsWith('application/json'))
    assert.ok(res.headers.get('cache-control')?.includes('no-store'))
    assert.ok(res.headers.get('x-gbos-pages-release') === release)
    if (previewPair) assert.equal(res.headers.get('x-gbos-backend-release'), expectedBun)
    assert.ok(!res.headers.has('set-cookie'))
    const data = await res.json() as Record<string, unknown>
    if (path === 'health')
      assert.ok(data.release === expectedBun && data.database === 'file' && data.deployment === 'staging' && data.service === 'gbos-bun')
    else if (path === 'copilot/status')
      assert.ok(data.enterprise === true && data.authenticated === false && data.runtime === 'june-edge' && data.state === 'authentication_required')
    else if (path === 'chat/status') assert.ok(data.provider === null && data.authenticated === false)
    else assert.ok(data.error === 'unauthorized' && !('ledger' in data) && !('jobs' in data))
    evidence[path] = res.status
  }
  return { origin: stagingOrigin, release, evidence }
}

if (import.meta.main) {
  const result = await verifyRoutes(process.argv[2], path => fetch(stagingOrigin + '/api/' + path, {
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000),
  }), process.argv[3] === '--preview-pair')
  console.log(JSON.stringify(result))
}
