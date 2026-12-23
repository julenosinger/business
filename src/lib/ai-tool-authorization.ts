import { record } from './ai-contract'
import { tools, type ToolInput } from './business-tools'
// An optional, server-owned binding for configured agents. Client configuration can only narrow access.
export function authorizedAgent(q: ToolInput, bindings: string | undefined) {
  if (q.agent === 'general' || q.agent === 'template:' + q.tool) return true
  if (!bindings || bindings.length > 16384 || q.agent.startsWith('template:')) return false
  try {
    const entries: unknown = JSON.parse(bindings)
    return (
      Array.isArray(entries) &&
      entries.length <= 64 &&
      entries.some(
        (v: unknown) =>
          record(v) &&
          v.org === q.org &&
          v.workspace === q.workspace &&
          v.agent === q.agent &&
          v.tool === q.tool &&
          v.enabled === true &&
          Array.isArray(v.capabilities) &&
          tools[q.tool].permissions.every((c) => (v.capabilities as unknown[]).includes(c)),
      )
    )
  } catch {
    return false
  }
}

export function enabledAgents(org: string, workspace: string, bindings?: string) {
  if (!bindings || bindings.length > 16384) return []
  try {
    const list: unknown = JSON.parse(bindings)
    if (!Array.isArray(list) || list.length > 64) return []
    return list.flatMap((row) =>
      record(row) &&
      row.org === org &&
      row.workspace === workspace &&
      typeof row.agent === 'string' &&
      row.enabled === true &&
      typeof row.tool === 'string' &&
      Object.prototype.hasOwnProperty.call(tools, row.tool) &&
      Array.isArray(row.capabilities) &&
      tools[row.tool as keyof typeof tools].permissions.every((c) => (row.capabilities as unknown[]).includes(c))
        ? [row.agent]
        : [],
    )
  } catch {
    return []
  }
}
