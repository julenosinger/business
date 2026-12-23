import { record, validId } from './ai-contract'
import { stagingOrganization, stagingOrigin } from './staging-realm'

// An opaque display discriminator, never an authorization token or a Store scope.
export type ErpIdentity = { org: string; view: string; renew: boolean }
export type SessionProblem = 'credentials' | 'denied' | 'limited' | 'unavailable' | 'cookie' | 'signout' | 'changed'
export class SessionError extends Error {
  constructor(readonly code: SessionProblem) { super(code) }
}
export class UnconfiguredBackend extends SessionError {
  constructor() { super('unavailable') }
}
export const erpOrigin = (origin: string) => origin === stagingOrigin || origin === 'https://estockmerge.com'

export function sessionIdentity(origin: string, data: unknown): ErpIdentity | null {
  if (!erpOrigin(origin) || !record(data)) throw new SessionError('unavailable')
  if (data.authenticated === false && data.workspace === undefined) return null
  const w = data.workspace
  if (data.authenticated !== true || !record(w) || !validId(w.organizationId) ||
      w.workspaceId !== w.organizationId || w.organizationId === 'local' ||
      (origin === stagingOrigin && w.organizationId !== stagingOrganization) ||
      typeof w.sessionView !== 'string' || !/^[0-9a-f]{24}$/.test(w.sessionView))
    throw new SessionError('denied')
  return { org: w.organizationId, view: w.sessionView, renew: w.renewSession === true && w.canChat === true }
}

async function request(origin: string, send: typeof fetch, route: 'login' | 'logout' | 'renew' | 'status', password?: string) {
  if (!erpOrigin(origin)) throw new SessionError('denied')
  const read = route === 'status'
  const response = await send(read ? '/api/chat/status?workspace=2' : '/api/auth/' + route, {
    method: read ? 'GET' : 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
    ...(!read && {
      headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1' },
      body: JSON.stringify(route === 'login' ? { secret: password } : {}),
    }),
  })
  if (read && origin === 'https://estockmerge.com' && response.status === 503 &&
      response.headers.get('content-type')?.startsWith('application/json')) {
    const reason: unknown = await response.json().catch(() => null)
    if (record(reason) && reason.service === 'pages-api' && reason.error === 'backend_not_configured')
      throw new UnconfiguredBackend()
  }
  if (response.status === 429) throw new SessionError('limited')
  if (response.status === 403) throw new SessionError('denied')
  if (response.status === 401 && route === 'login') throw new SessionError('credentials')
  if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/json'))
    throw new SessionError('unavailable')
  const data: unknown = await response.json()
  if (!read && (!record(data) || data.ok !== true)) throw new SessionError('unavailable')
  return data
}

export async function readErpSession(origin: string, send: typeof fetch = fetch) {
  const identity = sessionIdentity(origin, await request(origin, send, 'status'))
  if (!identity?.renew || typeof document === 'undefined' || document.visibilityState !== 'visible') return identity
  // Never turn renewal failure into a new login. Check the cookie again.
  await request(origin, send, 'renew').catch(() => undefined)
  return sessionIdentity(origin, await request(origin, send, 'status'))
}

type Intent = { action: 'login'; password: string } | { action: 'logout'; view: string }
export async function changeErpSession(origin: string, intent: Intent, send: typeof fetch = fetch) {
  // The user may be looking at a dialog opened before another tab signed in.
  const before = sessionIdentity(origin, await request(origin, send, 'status'))
  if (intent.action === 'login') {
    if (!intent.password) throw new SessionError('credentials')
    if (before) throw new SessionError('changed')
    await request(origin, send, 'login', intent.password)
  } else {
    if (!before) return null
    if (before.view !== intent.view) throw new SessionError('changed')
    await request(origin, send, 'logout')
  }
  const after = sessionIdentity(origin, await request(origin, send, 'status'))
  if (intent.action === 'logout' && after) throw new SessionError('signout')
  if (intent.action === 'login' && !after) throw new SessionError('cookie')
  return after
}
