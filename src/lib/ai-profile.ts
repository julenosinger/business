import type { AppData } from './types'
import { aiWorkspaceScope, workspaceKey, notifyWorkspace, records } from './ai-storage'
import { validAgent } from './agent-workspace'
import { validConversation } from './chat'
import { validId } from './ai-contract'

export const currentScope = (data: AppData) =>
  aiWorkspaceScope(data.ledger.orgId, data.settings.company, data.settings.aiWorkspaceId)
const previousScope = (data: AppData) => aiWorkspaceScope(data.ledger.orgId, data.settings.company)
const claimKey = (from: string) => workspaceKey(from) + 'assigned-profile'
export function canAdopt(data: AppData) {
  const from = previousScope(data),
    to = currentScope(data)
  if (from === to || localStorage.getItem(workspaceKey(to) + 'imported:v2')) return false
  const claim = localStorage.getItem(claimKey(from))
  if (claim && claim !== to) return false
  return (
    Object.keys(localStorage).some((k) => k.startsWith(workspaceKey(from)) && k !== claimKey(from)) ||
    localStorage.getItem('gbos:ai:legacy-owner') === from
  )
}
/** Invoked only after ownership confirmation. Retains every original. A claimed partial copy can be retried. */
export async function adoptPrevious(data: AppData, snapshot?: () => Promise<AppData>) {
  const from = previousScope(data),
    to = currentScope(data)
  if (!navigator.locks) throw Error('lock_unavailable')
  await navigator.locks.request('gbos:ai:adopt:' + from, async () => {
    const live = snapshot ? await snapshot() : JSON.parse(localStorage.getItem('gbos:v1') ?? 'null') as AppData | null
    if (!live || currentScope(live) !== to || !canAdopt(data)) throw Error('profile_changed')
    const prefix = workspaceKey(to),
      source = workspaceKey(from),
      writes = new Map<string, string>()
    for (const row of records(from, 'agents', validAgent))
      writes.set('agents:' + row.id, JSON.stringify({ version: 2, org: to, value: row }))
    for (const row of records(from, 'chat', validConversation))
      writes.set('chat:' + row.id, JSON.stringify({ version: 2, org: to, value: row }))
    for (const [key, allowed] of [
      ['routing', ['explicit', 'auto']],
      ['imported:agents', ['1']],
      ['imported:chat', ['1']],
    ] as const) {
      const value = localStorage.getItem(source + key)
      if (value !== null) {
        if (!(allowed as readonly string[]).includes(value)) throw Error('invalid_preference')
        writes.set(key, value)
      }
    }
    for (const [k, v] of writes) {
      const old = localStorage.getItem(prefix + k)
      if (old !== null && old !== v) throw Error('import_conflict')
    }
    localStorage.setItem(claimKey(from), to)
    for (const [k, v] of writes) localStorage.setItem(prefix + k, v)
    const active = sessionStorage.getItem(source + 'active')
    if (validId(active) && writes.has('chat:' + active) && !sessionStorage.getItem(prefix + 'active'))
      sessionStorage.setItem(prefix + 'active', active)
    if (localStorage.getItem('gbos:ai:legacy-owner') === from) localStorage.setItem(prefix + 'legacy-owner', from)
    localStorage.setItem(prefix + 'imported:v2', '1')
    notifyWorkspace()
  })
}
