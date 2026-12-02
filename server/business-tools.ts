import { record } from '../src/lib/ai-contract'
import { postedCashFlow } from '../src/lib/accounting/posted-cash-flow'
import { businessDate } from '../src/lib/business-date'
import type { LedgerDb } from './db'
import { ForbiddenError } from './api'
import type { SessionRecord } from './session'
import { ledgerFindings } from '../src/lib/business-ledger'
import { report, setFinding, tools, validReport, type ToolInput, type ToolReport } from '../src/lib/business-tools'
import type { LedgerState } from '../src/lib/accounting/types'

// An optional, server-owned binding for configured agents. Client configuration can only narrow access.
function authorizedAgent(q: ToolInput, bindings: string | undefined) {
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

export function runStoredTool(
  db: LedgerDb,
  s: SessionRecord,
  q: ToolInput,
  configuredOrg: string,
  localBinding?: string,
  bindings?: string,
) {
  const expectedScope = configuredOrg === 'local' ? localBinding : configuredOrg
  if (
    !expectedScope ||
    s.organizationId !== configuredOrg ||
    q.org !== configuredOrg ||
    q.workspace !== expectedScope ||
    !authorizedAgent(q, bindings) ||
    !s.permissions.includes('chat:write') ||
    !tools[q.tool].permissions.every((k) => s.userId === 'owner' || s.permissions.includes('ai:read:' + k))
  )
    throw new ForbiddenError()
  const fingerprint = JSON.stringify([q.version, q.workspace, q.agent, q.tool, q.currency, q.from, q.to])
  return db.db
    .transaction(() => {
      const old = db.db
        .query('SELECT fingerprint,result FROM ai_tool_receipts WHERE org=? AND user_id=? AND run_id=?')
        .get(q.org, s.userId, q.id) as { fingerprint: string; result: string } | null
      if (old) {
        if (old.fingerprint !== fingerprint) throw Error('receipt_conflict')
        const found: unknown = JSON.parse(old.result)
        if (!validReport(found, q, 'server_verified')) throw Error('invalid_receipt')
        return found
      }
      const at = new Date().toISOString(),
        start = performance.now()
      const r = report(q, 'server_verified', at, null)
      if (['accounting', 'finance', 'executive', 'intelligence', 'tax', 'procurement'].includes(q.tool)) {
        const row = db.db
          .query(
            'SELECT updated_at, CASE WHEN length(cast(ledger_json AS blob))<=2097152 THEN ledger_json END AS data FROM orgs WHERE org_id=?',
          )
          .get(s.organizationId) as { updated_at: string; data: string | null } | null
        if (row) {
          if (!row.data) throw Error('scope_limit')
          const ledger = JSON.parse(row.data) as LedgerState
          ledgerFindings(r, ledger)
          if (r.rows.some((v) => v.key === 'inflow')) {
            const flow = postedCashFlow(ledger, { from: q.from, to: q.to, label: q.from }).get(q.currency)
            const refs = ledger.journal
              .filter(
                (j) =>
                  j.orgId === q.org &&
                  j.environment === 'mainnet' &&
                  j.currency === q.currency &&
                  j.accountingDate >= q.from &&
                  j.accountingDate <= q.to,
              )
              .slice(0, 8)
              .map((j) => j.id)
            setFinding(r, 'inflow', flow?.inflow ?? 0n, refs)
            setFinding(r, 'outflow', flow?.outflow ?? 0n, refs)
          }
          r.observedAt = row.updated_at
        }
      }
      if (q.tool === 'treasury') {
        const rows = db.db
          .query(
            "SELECT reservation_id,amount_minor FROM payment_reservations WHERE organization_id=? AND environment='mainnet' AND currency=? AND state IN ('HELD','REQUIRES_REVIEW') LIMIT 1001",
          )
          .all(s.organizationId, q.currency) as { reservation_id: string; amount_minor: string }[]
        if (rows.length > 1000) throw Error('scope_limit')
        setFinding(
          r,
          'reserved',
          rows.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n),
          rows.slice(0, 8).map((row) => row.reservation_id),
        )
        // Arc-only allocations are explicitly scoped to the primary chain via the persisted evidence.
        const startDay = new Date(Date.parse(q.from) - 86400000).toISOString(),
          endDay = new Date(Date.parse(q.to) + 2 * 86400000).toISOString()
        const allocations = db.db
          .query(
            'SELECT settlement_id,created_at FROM settlements WHERE org_id=? AND chain_id=5042 AND currency=? AND created_at>=? AND created_at<? LIMIT 1001',
          )
          .all(s.organizationId, q.currency, startDay, endDay) as { settlement_id: string; created_at: string }[]
        if (allocations.length > 1000) throw Error('scope_limit')
        const selected = allocations.filter((row) => {
          const d = businessDate(row.created_at, process.env.GBOS_ACCOUNTING_TIME_ZONE)
          return d >= q.from && d <= q.to
        })
        setFinding(
          r,
          'settled',
          selected.length,
          selected.slice(0, 8).map((v) => v.settlement_id),
        )
        r.observedAt = at
      }
      if (performance.now() - start > 1500) throw Error('scope_limit')
      if (!validReport(r, q, 'server_verified')) throw Error('invalid_receipt')
      db.db
        .query('INSERT INTO ai_tool_receipts(org,user_id,run_id,fingerprint,result) VALUES(?,?,?,?,?)')
        .run(q.org, s.userId, q.id, fingerprint, JSON.stringify(r))
      return r as ToolReport
    })
    .immediate()
}
