import { record, specialties, validId, type Specialty } from './ai-contract'
import { records, putRecord, notifyWorkspace } from './ai-storage'
import { validReport, type ToolReport } from './business-tools'
export interface RunSummary {
  id: string
  agent: string
  tool: Specialty
  at: string
  source: ToolReport['source']
  outcome: 'completed' | 'review' | 'unavailable'
}
export function readRuns(org: string) {
  return records(
    org,
    'tools',
    (v): v is RunSummary =>
      record(v) &&
      validId(v.id) &&
      validId(v.agent) &&
      specialties.includes(v.tool as Specialty) &&
      typeof v.at === 'string' &&
      Number.isFinite(Date.parse(v.at)) &&
      ['browser_snapshot', 'server_verified'].includes(String(v.source)) &&
      ['completed', 'review', 'unavailable'].includes(String(v.outcome)),
  ).sort((a, b) => b.at.localeCompare(a.at))
}
export function recordRun(scope: string, r: ToolReport) {
  if (r.input.workspace !== scope || !validReport(r, r.input, r.source)) throw Error('invalid_receipt')
  const outcome = r.rows.every((x) => x.value === null)
    ? 'unavailable'
    : r.rows.some((x) => x.quality !== 'available')
      ? 'review'
      : 'completed'
  const v: RunSummary = {
    id: r.input.id,
    tool: r.input.tool,
    agent: r.input.agent,
    at: r.generatedAt,
    source: r.source,
    outcome,
  }
  const old = readRuns(scope).find((x) => x.id === v.id)
  if (old) {
    if (JSON.stringify(old) !== JSON.stringify(v)) throw Error('receipt_conflict')
    return
  }
  putRecord(scope, 'tools', v)
  notifyWorkspace()
}
