import { useCallback, useSyncExternalStore } from 'react'
import {
  record,
  scopes,
  specialties,
  validId,
  type Capability,
  type Specialty,
  type ProviderPreference,
} from './ai-contract'
import {
  records,
  putRecord,
  deleteRecord,
  notifyWorkspace,
  subscribeWorkspace,
  workspaceKey,
  importLegacy,
} from './ai-storage'
import type { AiStatus } from './ai-runtime'

export interface AgentConfig {
  id: string
  name: string
  description: string
  specialty: Specialty
  status: 'active' | 'paused'
  createdAt: string
  instructions: string
  capabilities: Capability[]
  provider: ProviderPreference
  model: string
}
export function validAgent(v: unknown): v is AgentConfig {
  if (
    !record(v) ||
    !validId(v.id) ||
    !specialties.includes(v.specialty as Specialty) ||
    !['active', 'paused'].includes(String(v.status))
  )
    return false
  const scope: readonly Capability[] = scopes[v.specialty as Specialty]
  return (
    typeof v.name === 'string' &&
    !!v.name.trim() &&
    v.name.length <= 150 &&
    typeof v.description === 'string' &&
    v.description.length <= 2000 &&
    typeof v.instructions === 'string' &&
    v.instructions.length <= 1000 &&
    typeof v.createdAt === 'string' &&
    ['default', 'openai', 'anthropic','june'].includes(String(v.provider)) &&
    typeof v.model === 'string' &&
    v.model.length <= 128 &&
    Array.isArray(v.capabilities) &&
    new Set(v.capabilities).size === v.capabilities.length &&
    v.capabilities.every((c: unknown) => typeof c === 'string' && scope.includes(c as Capability))
  )
}
export function draftAgent(specialty: Specialty, name = '', description = ''): AgentConfig {
  return {
    id: crypto.randomUUID(),
    name,
    description,
    specialty,
    createdAt: new Date().toISOString(),
    status: 'paused',
    instructions: '',
    capabilities: [...scopes[specialty]],
    provider: 'default',
    model: '',
  }
}
export const readAgents = (org: string) =>
  records(org, 'agents', validAgent).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
export function saveAgent(org: string, value: AgentConfig, previous?: AgentConfig) {
  if (!validAgent(value)) throw Error('invalid_agent')
  const existing = readAgents(org).find((a) => a.id === value.id)
  if (JSON.stringify(existing) !== JSON.stringify(previous)) throw Error('stale_configuration')
  putRecord(org, 'agents', value)
  notifyWorkspace()
}
export function duplicateAgent(org: string, v: AgentConfig, name: string) {
  const next = {
    ...v,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    name: name.slice(0, 150),
    status: 'paused' as const,
  }
  saveAgent(org, next)
  return next
}
export function deleteAgent(org: string, value: AgentConfig) {
  if (JSON.stringify(readAgents(org).find((a) => a.id === value.id)) !== JSON.stringify(value))
    throw Error('stale_configuration')
  deleteRecord(org, 'agents', value.id)
  notifyWorkspace()
}
export function migrateAgents(org: string) {
  importLegacy(
    org,
    'agents',
    (v) => {
      if (!record(v) || !specialties.includes(v.specialty as Specialty)) return null
      const next = { ...draftAgent(v.specialty as Specialty), ...v }
      return validAgent(next) ? next : null
    },
    validAgent,
  )
}
export function useAgentWorkspace(org: string) {
  const snapshot = useCallback(() => {
    try {
      return JSON.stringify(readAgents(org))
    } catch {
      return 'unreadable'
    }
  }, [org])
  const raw = useSyncExternalStore(subscribeWorkspace, snapshot)
  return { agents: raw === 'unreadable' ? [] : (JSON.parse(raw) as AgentConfig[]), error: raw === 'unreadable' }
}
export function canAnalyze(
  status: AiStatus,
  org: string,
  config?: Pick<AgentConfig, 'status' | 'provider' | 'model' | 'capabilities'> & {id?:string},
  workspace?: string,
) {
  return (
    status.kind === 'ready' &&
    org === status.org &&
    (org !== 'local' || !workspace || workspace === status.workspaceId) &&
    (!config ||
      (config.status === 'active' &&
        (!status.june || !config.id || config.id.startsWith('template:') || !!status.june.agents?.includes(config.id)) &&
        (config.provider === 'default' || status.provider === config.provider) &&
        (!config.model || config.model === status.model || !!status.june?.models?.some(m=>m.id===config.model&&m.eligible)) &&
        config.capabilities.every((c) => status.capabilities.includes(c))))
  )
}
export function useRoutingPreference(org: string) {
  const key = workspaceKey(org) + 'routing'
  const auto = useSyncExternalStore(subscribeWorkspace, () => localStorage.getItem(key) === 'auto')
  return [
    auto,
    (on: boolean) => {
      localStorage.setItem(key, on ? 'auto' : 'explicit')
      notifyWorkspace()
    },
  ] as const
}
