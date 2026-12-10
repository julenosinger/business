import { record, validId } from './ai-contract'

export const validProfileId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
type Kind = 'agents' | 'chat' | 'tools'
/** Historical ERP backups can share the generic ledger ID "local". Keep named profiles apart. */
export function aiWorkspaceScope(organizationId: string, company: string, profile?: unknown): string {
  if (organizationId === 'local' && validProfileId(profile)) return '~' + profile
  return organizationId === 'local' ? JSON.stringify(['local', company]) : organizationId
}
export const workspaceKey = (org: string) => 'gbos:ai:v2:' + encodeURIComponent(org) + ':'
const listeners = new Set<() => void>()
export function notifyWorkspace() {
  for (const listener of listeners) listener()
}
export function subscribeWorkspace(fn: () => void) {
  listeners.add(fn)
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith('gbos:ai:')) fn()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}
export function records<T extends { id: string }>(org: string, kind: Kind, valid: (v: unknown) => v is T): T[] {
  const prefix = workspaceKey(org) + kind + ':'
  const result: T[] = []
  for (let n = 0; n < localStorage.length; n++) {
    const key = localStorage.key(n)
    if (!key?.startsWith(prefix)) continue
    const envelope: unknown = JSON.parse(localStorage.getItem(key)!)
    if (
      !record(envelope) ||
      envelope.version !== 2 ||
      envelope.org !== org ||
      !valid(envelope.value) ||
      key !== prefix + envelope.value.id
    )
      throw Error('invalid_workspace')
    result.push(envelope.value)
  }
  return result
}
export function putRecord<T extends { id: string }>(org: string, kind: Kind, value: T) {
  if (!org || !validId(value.id)) throw Error('invalid_workspace')
  localStorage.setItem(workspaceKey(org) + kind + ':' + value.id, JSON.stringify({ version: 2, org, value }))
}
export function deleteRecord(org: string, kind: Kind, id: string) {
  localStorage.removeItem(workspaceKey(org) + kind + ':' + id)
}

// Capture the original workspace before a browser import can replace the active ERP.
// An unscoped history has no trustworthy owner by itself. Copy only after explicit confirmation.
const ownerKey = 'gbos:ai:legacy-owner'
export function captureLegacyOwner() {
  try {
    if (
      localStorage.getItem(ownerKey) !== null ||
      !(['agents', 'chat'] as const).some((k) => localStorage.getItem('gbos:' + k))
    )
      return
    const erp: unknown = JSON.parse(localStorage.getItem('gbos:v1') ?? 'null')
    localStorage.setItem(
      ownerKey,
      record(erp) &&
        record(erp.ledger) &&
        validId(erp.ledger.orgId) &&
        record(erp.settings) &&
        typeof erp.settings.company === 'string'
        ? aiWorkspaceScope(erp.ledger.orgId, erp.settings.company, erp.settings.aiWorkspaceId)
        : '',
    )
  } catch {
    /* An unreadable original is never overwritten. */
  }
}
captureLegacyOwner()
export function unattributedHistory() {
  return localStorage.getItem(ownerKey) === ''
}
export function legacyAvailable(org: string, kind: Kind) {
  return (
    (localStorage.getItem(ownerKey) === org ||
      (!!localStorage.getItem(workspaceKey(org) + 'legacy-owner') &&
        localStorage.getItem(ownerKey) === localStorage.getItem(workspaceKey(org) + 'legacy-owner'))) &&
    !!org &&
    localStorage.getItem('gbos:' + kind) !== null &&
    !localStorage.getItem(workspaceKey(org) + 'imported:' + kind)
  )
}
export function importLegacy<T extends { id: string }>(
  org: string,
  kind: Kind,
  convert: (v: unknown) => T | null,
  valid: (v: unknown) => v is T,
) {
  if (!legacyAvailable(org, kind)) return
  const original: unknown = JSON.parse(localStorage.getItem('gbos:' + kind)!)
  if (!Array.isArray(original)) throw Error('invalid_legacy')
  const incoming = original.map(convert)
  if (incoming.some((v) => !v) || new Set(incoming.map((v) => v?.id)).size !== incoming.length) throw Error('invalid_legacy')
  const existing = new Map(records(org, kind, valid).map((v) => [v.id, v]))
  for (const v of incoming)
    if (v && existing.has(v.id) && JSON.stringify(existing.get(v.id)) !== JSON.stringify(v)) throw Error('import_conflict')
  for (const v of incoming) if (v && !existing.has(v.id)) putRecord(org, kind, v)
  localStorage.setItem(workspaceKey(org) + 'imported:' + kind, '1')
  notifyWorkspace()
}
