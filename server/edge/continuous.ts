// Opt-in only. The original AI_PILOT_WINDOW remains the accounting epoch.
// A session is never spending authority, and a new cookie never changes the epoch.
import type { CopilotEnv, AiDatabase } from './copilot'
import type { PilotIssue } from '../../src/lib/june-contract'
import { record } from '../../src/lib/ai-contract'

export const managed = (env:CopilotEnv) =>
  env.AI_PILOT_ACCESS !== undefined || env.AI_PILOT_SPEND !== undefined

type Checkpoint = {
  anchor:number
  asOf:number
  requests:number
  reservedMicroUsd:number
  until:number | 'until_revoked'
}
type Decision = {approved:Checkpoint, issue?:never} | {approved?:never, issue:PilotIssue}
export function spendingDecision(env:CopilotEnv, epoch:number, now:number):Decision {
  if (env.AI_PILOT_ACCESS !== 'continuous-v1') return {issue:'access_revoked'}
  if (!env.AI_PILOT_SPEND || env.AI_PILOT_SPEND==='revoked') return {issue:'spending_closed'}
  try {
    const v = JSON.parse(env.AI_PILOT_SPEND)
    if (!record(v) || Object.keys(v).length!==5 ||
        v.anchor!==epoch || typeof v.asOf!=='number' || !Number.isSafeInteger(v.asOf) || v.asOf<epoch || v.asOf>now ||
        typeof v.requests!=='number' || !Number.isSafeInteger(v.requests) || v.requests<0 || v.requests>50 ||
        typeof v.reservedMicroUsd!=='number' || !Number.isSafeInteger(v.reservedMicroUsd) || v.reservedMicroUsd<0 || v.reservedMicroUsd>500000 ||
        (v.until!=='until_revoked' && (typeof v.until!=='number' || !Number.isSafeInteger(v.until) || v.until<=v.asOf)))
      return {issue:'spending_invalid'}
    if (v.until!=='until_revoked' && v.until<=now) return {issue:'spending_expired'}
    return {approved:v as Checkpoint}
  } catch { return {issue:'spending_invalid'} }
}

// Include ALL outcomes and tenants, including incomplete and uncertain requests.
// Check both snapshots on read and again in the reservation INSERT.
export type Epoch = { opens:number; previousRequests:number; previousMicroUsd:number }
export function snapshotArgs(epoch:Epoch, grant:Checkpoint) {
  return [epoch.opens,epoch.previousRequests,epoch.previousMicroUsd,grant.asOf,grant.requests,grant.reservedMicroUsd]
}
export function snapshotSql(offset:number) {
  const snapshot=(i:number)=>`
    (SELECT COUNT(*) FROM ai_runs WHERE created<?${i})=?${i+1}
    AND (SELECT COALESCE(SUM(reserved),0) FROM ai_runs WHERE created<?${i})=?${i+2}`
  return snapshot(offset)+' AND '+snapshot(offset+3)
}
export async function verifyHistory(db:AiDatabase,epoch:Epoch,grant:Checkpoint) {
  const row=await db.prepare('SELECT 1 AS ok WHERE '+snapshotSql(1))
    .bind(...snapshotArgs(epoch,grant)).first<{ok:number}>()
  return row?.ok===1
}
