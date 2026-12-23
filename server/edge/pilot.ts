// A temporary synthetic tenant is never an ERP membership. D1, not a client
// identifier, selects the namespace. No production or custom-domain fallback.
import { managed } from './continuous'
import type { PilotIssue } from '../../src/lib/june-contract'
import { capabilityKeys, record } from '../../src/lib/ai-contract'
import { activationBranch } from '../../src/lib/enterprise/june-proposal'
import { approvedModels, EdgeError, sha } from './june'
import type { AiDatabase, CopilotEnv } from './copilot'

export const previewOrigin = 'https://work-ai-intelligence-2-3d-ju.estockmerge-ai-preview.pages.dev'
export const pilotModel = 'openai/gpt-6-luna'
export const localProfile = /^~[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

export function activationEnabled(env: CopilotEnv) {
  return env.CF_PAGES_BRANCH === activationBranch ||
    env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.3d.2-live-copilot' ||
    env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.3d.2.1-open-copilot' ||
    env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.3d.3-enterprise-integration' ||
    env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.3d.3.1-preview-recovery' ||
    env.CF_PAGES_BRANCH === 'work/ai-intelligence-2.3d.3.1-continuous-copilot'
}

// Explicit, expiring, server-only opt-in. A reviewed spend snapshot bounds the
// trial even if an administrator configured a larger account-wide limit.
interface WindowPolicy {
  continuous?: true
  opens:number; expires:number; previousRequests:number; previousMicroUsd:number; requests:number; perNetwork:number
}
export function diagnosePilot(env: CopilotEnv, origin:string):
  {policy:null; issue:PilotIssue} | {policy:WindowPolicy; issue?:undefined} {
  if (env.AI_PREVIEW_ORIGIN !== previewOrigin || origin !== previewOrigin)
    return {policy:null,issue:'origin_mismatch'}
  if (!activationEnabled(env) || !env.CF_PAGES_COMMIT_SHA) return {policy:null,issue:'runtime_missing'}
  const continuous=managed(env)
  if (continuous && env.AI_PILOT_ACCESS!=='continuous-v1') return {policy:null,issue:'access_revoked'}
  if (!env.AI_PILOT_WINDOW) return {policy:null,issue:'window_missing'}
  try {
    const w = JSON.parse(env.AI_PILOT_WINDOW) as Record<string, number>
    const now = Date.now()
    if (!record(w) || !['opens','expires','previousRequests','previousMicroUsd','requests','perNetwork'].every(
      k => Number.isSafeInteger(w[k]) && w[k] >= 0) || w.expires <= w.opens ||
      w.expires - w.opens > 7*86400000 || !w.requests || w.requests > 50 ||
      !w.perNetwork || w.perNetwork > w.requests || w.previousMicroUsd > 500000 ||
      w.previousRequests + w.requests > 50) return {policy:null,issue:'window_invalid'}
    if (w.opens > now) return {policy:null,issue:'window_pending'}
    if (!continuous && w.expires <= now) return {policy:null,issue:'window_expired'}
    if (env.AI_CATALOGUE_FREE !== '1') return {policy:null,issue:'catalogue_not_authorized'}
    if (env.JUNE_DEFAULT_MODEL !== pilotModel) return {policy:null,issue:'model_mismatch'}
    if (Number(env.AI_PILOT_MAX_REQUESTS) > 50 || approvedModels(env).get(pilotModel) !== 10000)
      return {policy:null,issue:'reservation_mismatch'}
    // Validate and copy only known fields. JSON supplied in the old window
    // must never opt into continuous access.
    return {policy:{ ...(continuous?{continuous:true}:{}), opens:w.opens, expires:w.expires, previousRequests:w.previousRequests,
      previousMicroUsd:w.previousMicroUsd, requests:w.requests, perNetwork:w.perNetwork }}
  } catch (error) {
    return {policy:null,issue:error instanceof EdgeError ? 'reservation_mismatch' : 'window_invalid'}
  }
}
export function windowPolicy(env: CopilotEnv, origin: string) {
  return diagnosePilot(env,origin).policy
}
export async function pilotNetwork(req: Request, w: WindowPolicy) {
  const ip = req.headers.get('cf-connecting-ip')
  if (!ip || !/^[a-f0-9:.]{3,45}$/i.test(ip)) throw new EdgeError(403,'preview_unavailable')
  return 'pilot:' + (await sha(w.opens+'|'+ip)).slice(0,32) + ':'
}
export function sessionAge(w:WindowPolicy,now:number) {
  return w.continuous ? 3600 : Math.min(3600,Math.floor((w.expires-now)/1000))
}
export function trialPrefix(w:WindowPolicy) {
  return 'trial:'+w.opens+':'+(w.continuous?'v1:':'')
}
export async function startPilot(db: AiDatabase, req: Request, w: WindowPolicy, scope: unknown, amount: number) {
  if (typeof scope !== 'string' || !localProfile.test(scope)) throw new EdgeError(403,'forbidden')
  const network = await pilotNetwork(req,w)
  const now = Date.now()
  const minute = Math.floor(now/60000)
  const hit = await db.prepare(`INSERT INTO ai_login_limits(bucket,minute,hits) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET minute=excluded.minute,hits=CASE WHEN minute=excluded.minute THEN hits+1 ELSE 1 END
    WHERE minute<>excluded.minute OR hits<4`).bind(network,minute).run()
  if (!hit.meta.changes) throw new EdgeError(429,'rate_limited')
  // Any use predating this window must match the reconciliation. No resets.
  const before = await db.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(reserved),0) AS cost FROM ai_runs WHERE created<?')
    .bind(w.opens).first<{n:number;cost:number}>()
  if (before?.n !== w.previousRequests || before.cost !== w.previousMicroUsd)
    throw new EdgeError(409,'policy_required')
  const tenant = '~'+crypto.randomUUID()
  const token = crypto.randomUUID()+crypto.randomUUID()
  const prefix = trialPrefix(w)
  // Preserve all memberships. In continuous mode rate-limit issuance over the
  // last day, independently of the permanent usage counters in ai_runs.
  const cutoff = w.continuous ? prefix+(now-86400000)+':' : prefix
  const digest = prefix+(w.continuous?now+':':'')+crypto.randomUUID() // never a SHA-256 password digest
  const age = sessionAge(w,now)
  if (age<=0) throw new EdgeError(403,'preview_unavailable')
  const actor = network+scope.slice(1)
  // The first INSERT is capped. A refused INSERT makes the FK on ai_sessions
  // fail, rolling back every statement, including the tenant's policy.
  await db.batch([
    db.prepare(`INSERT INTO ai_members(login_digest,tenant,org,user_id,capabilities,admin)
      SELECT ?,?,'local',?,?,0 WHERE (SELECT COUNT(*) FROM ai_members WHERE user_id LIKE ? AND login_digest>=?)<32
      AND (SELECT COUNT(*) FROM ai_members WHERE login_digest LIKE ? AND login_digest>=?)<64
      AND (SELECT COUNT(*) FROM ai_sessions WHERE expires>? AND login_digest LIKE 'trial:%')<32`)
      .bind(digest,tenant,actor,JSON.stringify(capabilityKeys),network+'%',cutoff,prefix+'%',cutoff,now),
    db.prepare('INSERT INTO ai_sessions VALUES(?,?,?,?)').bind(await sha(token),digest,previewOrigin,now+age*1000),
    db.prepare("INSERT INTO ai_policy VALUES(?,?,'default',?,?)").bind(tenant,pilotModel,amount,amount),
    ...['customer','supplier','sale','purchase','map_sheet'].map(k=>
      db.prepare('INSERT INTO ai_action_grants VALUES(?,?)').bind(digest,k)),
  ])
  return { token, age }
}

// Evaluated in the SAME INSERT as the cumulative reservation. No pre-check
// followed by an unguarded charge, including simultaneous tabs and new cookies.
export const trialConstraint = `
 AND ?9>=?16 AND (?17 IS NULL OR ?9<?17)
 AND NOT EXISTS(SELECT 1 FROM ai_runs WHERE request_id=?3 AND user_id LIKE 'pilot:%')
 AND (SELECT COUNT(*) FROM ai_runs WHERE created>=?16)<?18
 AND (SELECT COUNT(*) FROM ai_runs WHERE user_id LIKE ?19 AND created>=?16)<?20
 AND (SELECT COUNT(*) FROM ai_runs WHERE user_id LIKE ?19 AND created>?9-60000)<6
 AND (SELECT COUNT(*) FROM ai_runs WHERE user_id LIKE ?19 AND state='running' AND created>?9-120000)<2`
