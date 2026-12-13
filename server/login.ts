import { actionKeys } from './edge/enterprise'
import { capabilityKeys } from '../src/lib/ai-contract'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface LoginUser {
  id: string
  secret: string
  permissions: string[]
}

const privileges = ['chat:write', 'payments:write']
const digest = (s: string) => createHash('sha256').update(s).digest()

/** One organization's server-side credentials. The browser sends only its existing login field. */
export function loginUsers(ownerSecret?: string, membersJson?: string): LoginUser[] {
  const users: LoginUser[] = ownerSecret ? [{ id: 'owner', secret: ownerSecret, permissions: [...privileges] }] : []
  if (!membersJson) return users
  let members: unknown
  try { members = JSON.parse(membersJson) } catch { throw Error('invalid_login_users') }
  if (!Array.isArray(members)) throw Error('invalid_login_users')
  for (const member of members) {
    if (!member || typeof member.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(member.id) ||
        member.id === 'owner' || typeof member.secret !== 'string' || member.secret.length < 16 ||
        !Array.isArray(member.permissions) || !member.permissions.length ||
        !member.permissions.every((p: unknown) => typeof p === 'string' && (privileges.includes(p) || actionKeys.some(k=>p==='ai:propose:'+k) || ['products','sale','purchase','customer','supplier'].some(k=>p==='ai:approve:'+k) || capabilityKeys.some(cap=>p==='ai:read:'+cap))) ||
        users.some(u => u.id === member.id || u.secret === member.secret)) throw Error('invalid_login_users')
    users.push({ id: member.id, secret: member.secret, permissions: [...new Set<string>(member.permissions)].sort() })
  }
  return users
}

export function authenticate(users: LoginUser[], secret: unknown) {
  if (typeof secret !== 'string' || secret.length > 8192) return undefined
  const presented = digest(secret)
  return users.find(u => timingSafeEqual(digest(u.secret), presented))
}

export function sessionScope(key: string, org: string, deployment: string, users: LoginUser[]) {
  // Credential or privilege rotation invalidates previously issued sessions in this deployment.
  return createHmac('sha256', key).update(JSON.stringify([org, deployment, users])).digest('hex')
}
