import { test, expect } from 'bun:test'
import type { AiDatabase } from '../server/edge/copilot'
import { stagingApi, previewBunRelease } from '../server/edge/staging'
import { stagingOrigin as origin, stagingOrganization as org, stagingBackend } from '../src/lib/staging-realm'

const pinned = 'fbb420bbd57fa9430c7734ce05f4c56e0ca10fa3'
const build = 'a'.repeat(40)
const env = {
  GBOS_STAGING_KEY: crypto.randomUUID() + crypto.randomUUID(),
  CF_PAGES_BRANCH: 'rc', CF_PAGES_COMMIT_SHA: build,
  GBOS_STAGING_BACKEND_ORIGIN: stagingBackend, AI_ENTERPRISE_ORIGIN: origin,
  AI_ENTERPRISE_DB: {prepare: () => ({bind: () => ({first: async () => ({id: 1})})})} as unknown as AiDatabase,
}
const health = (release = pinned) => Response.json({ release, deployment: 'staging', database: 'file', service: 'gbos-bun' })
const request = (path: string, extra = {}) => new Request(origin + '/api/' + path, extra)
const probe = (release = pinned) => (async (_input: RequestInfo | URL) => health(release)) as typeof fetch

test('Only the reviewed Preview pair can use the live Bun release, keeping ordinary same-release policy', async () => {
  expect(previewBunRelease).toBe(pinned)
  const req = request('health')
  const r = await stagingApi(req, env, probe(), build)
  expect(r.status).toBe(200)
  expect(r.headers.get('x-gbos-pages-release')).toBe(build)
  expect(r.headers.get('x-gbos-backend-release')).toBe(pinned)
  expect((await r.json()).release).toBe(pinned)
  expect((await stagingApi(req, env, probe())).status).toBe(503)
  expect((await stagingApi(req, env, probe(build))).status).toBe(200)
  expect((await stagingApi(req, env, probe(build), build)).status).toBe(503)
  expect((await stagingApi(req, env, probe(), 'b'.repeat(40))).status).toBe(503)
  expect((await stagingApi(req, {...env, CF_PAGES_BRANCH: 'main'}, probe(), build)).status).toBe(404)
  expect((await stagingApi(req, {...env, AI_PILOT_ACCESS: 'continuous-v1'}, probe(), build)).status).toBe(503)
})
test('No credentials sent on release drift, rejection of client attribution before login or metering', async () => {
  let relayed = 0
  for (const [body, status, release] of [
    ['{"secret":"x"}',503,build], ['{"owner":true,"secret":"x"}',400,pinned],
    ['{"secret":3}',400,pinned], ['null',400,pinned], ['{',400,pinned],
  ] as const) {
    const req = request('auth/login', {method:'POST',body,headers:{origin,'x-gbos-csrf':'1','content-type':'application/json'}})
    const r = await stagingApi(req,env,(async (_url,init) => {
      if (new Headers(init?.headers).has('x-gbos-staging-key') || init?.body) relayed++
      return health(release)
    }) as typeof fetch, build)
    expect(r.status).toBe(status)
    expect(r.headers.has('set-cookie')).toBe(false)
  }
  expect(relayed).toBe(0)
})
test('Renewal for #31 uses live principal on same cookie, never browser metadata or another organization', async () => {
  const cookie = 'gbos_session='+'f'.repeat(43)
  async function attempt(ms: number, orgId = org, workspace = org) {
    const sent: string[] = []
    const result = await stagingApi(request('chat/status', {headers:{cookie, authorization:'Bearer invalid'}}),env,
      (async (url, init) => {
        const path = new URL(String(url)).pathname
        if(path === '/api/health') return health()
        const h = new Headers(init?.headers)
        if (h.get('cookie') !== cookie || h.has('authorization') || h.get('x-gbos-release') !== pinned) throw Error('bridge')
        sent.push(path)
        if (path === '/api/chat/status') return Response.json({provider:null,authenticated:true,workspace:{
          organizationId: org, workspaceId: workspace, sessionView:'b'.repeat(24),canChat:true,renewSession:ms>300000,
        }})
        if (path !== '/api/ai/principal') throw Error('unexpected operation')
        return Response.json({deployment:'staging',org:orgId,workspace:orgId,user:'test',capabilities:[],actions:[],expires:Date.now()+ms})
      }) as typeof fetch, build)
    return {result, sent}
  }
  for (const ms of [60000,600000]) {
    const {result,sent} = await attempt(ms)
    expect(sent).toEqual(['/api/chat/status','/api/ai/principal'])
    expect(result.status).toBe(200)
    expect(result.headers.has('set-cookie')).toBe(false)
    expect((await result.json()).workspace.renewSession).toBe(ms<300000)
  }
  expect((await attempt(-1)).result.status).toBe(403)
  expect((await attempt(60000,'other')).result.status).toBe(403)
  expect((await attempt(60000,org,'other')).result.status).toBe(403)
})
