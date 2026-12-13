import { createHash, randomBytes } from 'node:crypto'
import { LedgerDb } from './db'

export interface SessionRecord {
  id: string
  /** Organização vinculada à sessão (derivada no servidor, nunca do cliente). */
  organizationId: string
  userId: string
  /** Permissões concedidas na sessão (ex.: 'payments:write', 'chat:write'). */
  permissions: string[]
  createdAt: number
  expiresAt: number
}

export const SESSION_COOKIE = 'gbos_session'
/** Cabeçalho exigido em POSTs autenticados (defesa CSRF: não definível em requisições cross-site sem preflight). */
export const CSRF_HEADER = 'x-gbos-csrf'

const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000 // 8 horas

export class SessionStore {
  constructor(
    private readonly ttlMs: number = DEFAULT_TTL_MS,
    private readonly database: LedgerDb = new LedgerDb(':memory:'),
    private readonly scope: string = 'standalone',
  ) {}

  create(organizationId = 'local', permissions = ['chat:write'], userId = 'owner'): SessionRecord {
    const id = randomBytes(32).toString('base64url')
    const createdAt = Date.now()
    const rec = { id, organizationId, userId, permissions, createdAt, expiresAt: createdAt + this.ttlMs }
    this.database.db.transaction(() => {
      this.database.db.query('DELETE FROM web_sessions WHERE expires_at <= ?').run(createdAt)
      this.database.db.query('INSERT INTO web_sessions(token_hash,scope,org_id,user_id,permissions,created_at,expires_at) VALUES (?,?,?,?,?,?,?)')
        .run(this.hash(id), this.scope, organizationId, userId, JSON.stringify(permissions), createdAt, rec.expiresAt)
    }).immediate()
    return rec
  }

  validate(id: string | undefined): SessionRecord | null {
    if (!id || id.length !== 43) return null
    const row = this.database.db.query(`SELECT org_id, user_id, permissions, created_at, expires_at
      FROM web_sessions WHERE scope=? AND token_hash=? AND expires_at>?`).get(this.scope, this.hash(id), Date.now()) as
      { org_id: string; user_id: string; permissions: string; created_at: number; expires_at: number } | null
    if (!row) return null
    return { id, organizationId: row.org_id, userId: row.user_id, permissions: JSON.parse(row.permissions),
      createdAt: row.created_at, expiresAt: row.expires_at }
  }

  // Sliding ERP expiry with an absolute lifetime. Never recreate a deleted row.
  renew(id: string | undefined): SessionRecord | null {
    const current = this.validate(id)
    if (!current) return null
    const now = Date.now()
    const until = Math.min(current.createdAt + 86400000, now + this.ttlMs)
    if (current.expiresAt - now < 300000 && until > current.expiresAt)
      this.database.db.query(`UPDATE web_sessions SET expires_at=?
        WHERE scope=? AND token_hash=? AND expires_at=? AND expires_at>?`)
        .run(until, this.scope, this.hash(current.id), current.expiresAt, now)
    return this.validate(id)
  }

  revoke(id: string): void {
    this.database.db.query('DELETE FROM web_sessions WHERE scope=? AND token_hash=?').run(this.scope, this.hash(id))
  }

  private hash(id: string) {
    return createHash('sha256').update(id).digest('hex')
  }
}

export function sessionCookieHeader(id: string, secure: boolean, maxAgeSeconds: number): string {
  const parts = [`${SESSION_COOKIE}=${id}`, 'Path=/', 'HttpOnly', `Max-Age=${maxAgeSeconds}`, 'SameSite=Lax']
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookieHeader(secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0', 'SameSite=Lax']
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {}
  const out: Record<string, string> = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim()
  }
  return out
}
