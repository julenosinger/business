import { businessDate, validTimeZone } from '../src/lib/business-date'
import { activeObligations } from '../src/lib/accounting/obligations'
import { obligationOutstandingMinor, postVerifiedSettlement } from './settle'
// Only submitted server-owned checkout attempts enter this queue. Browser-local Treasury requests are separate.
import { randomUUID } from 'node:crypto'
import { AutomationJobs, AutomationEffects, financialEffectKey } from './automation'
import type { LedgerDb } from './db'
import { formatDecimal } from '../src/lib/accounting/money'
import { readDepositReceipt } from '../src/lib/gateway-operation-proof'
import { verifyDeposit, type DepositEvidence } from '../src/lib/gateway-deposit-proof'
import { gatewayConfigFor } from '../src/lib/gateway-config'

interface Attempt {
  attempt_id: string; intent_id: string; chain_id: number; payer: string; deposit_hash: string; submission_started_at: string
  gateway_wallet: string; depositor: string; token_address: string; usdc_minor: string; intent_created: string
}

export async function monitorCheckouts(db: LedgerDb, organizationId: string, read = readDepositReceipt, zone = process.env.GBOS_ACCOUNTING_TIME_ZONE) {
  const scope = { organizationId, environment: 'mainnet' as const }
  const jobs = new AutomationJobs(db)
  const effects = new AutomationEffects(db)
  const workerId = randomUUID()
  const cfg = gatewayConfigFor('mainnet')
  const operation = 'verify_gateway_deposit'
  const rows = db.db.query(`SELECT a.attempt_id, a.intent_id, i.chain_id, a.payer, a.deposit_hash, a.submission_started_at,
    i.gateway_wallet, i.depositor, i.token_address, i.usdc_minor, i.created_at AS intent_created
    FROM payment_attempts a JOIN payment_intents i ON i.intent_id=a.intent_id AND i.organization_id=a.organization_id
    AND i.environment=a.environment AND (a.chain_id=0 OR i.chain_id=a.chain_id) WHERE a.organization_id=? AND a.environment='mainnet'
    AND a.state='SUBMITTED' AND a.deposit_hash IS NOT NULL`).all(organizationId) as Attempt[]
  jobs.sweepExhausted(scope)
  let claimed = 0
  for (const row of rows) {
    if (claimed >= 8) break
    const job = jobs.enqueue({ scope, sourceId: row.attempt_id, sourceKind: 'checkout_attempt', operation })
    if (!job.ok) continue
    const claim = jobs.claim(scope, job.jobId, workerId)
    if (!claim) continue
    const lease = { jobId: claim.jobId, workerId, leaseVersion: claim.leaseVersion }
    try {
      if (row.chain_id !== cfg.chainId || row.token_address.toLowerCase() !== cfg.usdcToken.toLowerCase() ||
          row.gateway_wallet.toLowerCase() !== cfg.gatewayWallet.toLowerCase() || !row.depositor || !row.submission_started_at || !/^\d+$/.test(row.usdc_minor)) {
        jobs.fail(scope, lease, {kind: 'requires_review', code: 'invalid_checkout_identity'})
        continue
      }
      const reused = db.db.query(`SELECT 1 FROM payment_attempts a JOIN payment_intents i ON i.intent_id=a.intent_id
        WHERE a.attempt_id<>? AND a.environment='mainnet' AND i.chain_id=? AND lower(a.deposit_hash)=lower(?)`).get(row.attempt_id, row.chain_id, row.deposit_hash)
      if (reused) {
        jobs.fail(scope, lease, {kind: 'requires_review', code: 'evidence_reused'})
        continue
      }
      const evidence = await read(row.chain_id, row.deposit_hash)
      const proof = verifyDeposit({ chainId: row.chain_id, recipient: row.gateway_wallet, amount: formatDecimal(BigInt(row.usdc_minor), 'USDC'),
        fromBlock: '0', paymentRail: 'gateway_direct', depositor: row.depositor, createdAt: row.submission_started_at }, row.deposit_hash, evidence)
      if (!proof || proof.sender.toLowerCase() !== row.payer?.toLowerCase()) {
        const final = evidence.chainId === row.chain_id && evidence.receipt.transactionHash.toLowerCase() === row.deposit_hash &&
          evidence.receipt.blockNumber <= evidence.finalizedThrough && evidence.block.hash === evidence.receipt.blockHash && evidence.block.number === evidence.receipt.blockNumber
        jobs.fail(scope, lease, { kind: final ? 'requires_review' : 'retryable', code: final ? 'deposit_not_proven' : 'awaiting_finality' })
        continue
      }
      db.db.transaction(() => {
        if (!jobs.complete(scope, lease)) return
        const record = effects.record(scope, 'checkout_attempt', row.attempt_id, 'finalized_deposit', JSON.stringify(proof))
        if (!record.ok) throw Error('effect_conflict')
        const update = db.db.query("UPDATE payment_attempts SET state='CONFIRMED', updated_at=? WHERE attempt_id=? AND intent_id=? AND organization_id=? AND environment='mainnet' AND deposit_hash=? AND state='SUBMITTED'")
          .run(new Date().toISOString(), row.attempt_id, row.intent_id, organizationId, row.deposit_hash)
        if (update.changes !== 1) throw Error('attempt_changed')
        db.db.query("UPDATE payment_intents SET state='ONCHAIN_CONFIRMED', version=version+1 WHERE intent_id=? AND organization_id=? AND environment='mainnet' AND state NOT IN ('CANCELED','EXPIRED','FAILED','REQUIRES_REVIEW','ONCHAIN_CONFIRMED')")
          .run(row.intent_id, organizationId)
      }).immediate()
    } catch (error) {
      const conflict = error instanceof Error && ['effect_conflict','attempt_changed'].includes(error.message)
      jobs.fail(scope, lease, {kind: conflict ? 'requires_review' : 'retryable', code: conflict ? 'checkout_conflict' : 'verification_unavailable'})
    } finally { claimed++ }
  }
  if (zone && validTimeZone(zone)) postVerifiedCheckouts(db, organizationId, zone)

}

// Browser-projected accounts keep their existing Store as owner. Only server-owned USDC receivables can post here.
function postVerifiedCheckouts(db: LedgerDb, organizationId: string, zone: string) {
  const scope = {organizationId, environment: 'mainnet' as const}
  const jobs = new AutomationJobs(db)
  const effects = new AutomationEffects(db)
  const rows = db.db.query(`SELECT a.attempt_id, a.intent_id, a.deposit_hash, i.account_id, i.amount_minor, i.depositor, i.gateway_wallet
    FROM payment_attempts a JOIN payment_intents i ON i.intent_id=a.intent_id AND i.organization_id=a.organization_id AND i.environment=a.environment
    JOIN payment_reservations r ON r.intent_id=i.intent_id AND r.organization_id=i.organization_id AND r.environment=i.environment
    WHERE a.organization_id=? AND a.environment='mainnet' AND a.state='CONFIRMED' AND i.state='ONCHAIN_CONFIRMED'
    AND i.currency='USDC' AND i.amount_minor=i.usdc_minor AND r.state='HELD' AND r.amount_minor=i.amount_minor AND r.account_id=i.account_id
    AND NOT EXISTS (SELECT 1 FROM payment_obligations o WHERE o.organization_id=i.organization_id AND o.environment=i.environment AND o.obligation_id=i.account_id)`)
    .all(organizationId) as {attempt_id:string; intent_id:string; deposit_hash:string; account_id:string; amount_minor:string; depositor:string; gateway_wallet:string}[]
  for (const row of rows) {
    const job = jobs.enqueue({scope, sourceKind:'checkout_attempt', sourceId:row.attempt_id, operation:'post_verified_receipt'})
    if (!job.ok) continue
    const workerId = randomUUID()
    const claim = jobs.claim(scope,job.jobId,workerId)
    if (!claim) continue
    const lease = {jobId:claim.jobId, workerId, leaseVersion:claim.leaseVersion}
    try {
      db.db.transaction(() => {
        if (!jobs.complete(scope,lease)) return
        const proofKey = financialEffectKey(scope,'checkout_attempt',row.attempt_id,'finalized_deposit')
        const evidence = db.db.query('SELECT result_reference FROM automation_effects WHERE organization_id=? AND environment=? AND effect_key=?')
          .get(organizationId,'mainnet',proofKey) as {result_reference:string} | null
        const proof: DepositEvidence | null = evidence && JSON.parse(evidence.result_reference)
        const ledger = db.loadLedger(organizationId)
        const origins = ledger && activeObligations(ledger,row.account_id)
        if (!proof || proof.chainId !== 5042 || proof.txHash !== row.deposit_hash || proof.receivedMinor !== row.amount_minor ||
            proof.depositor.toLowerCase() !== row.depositor.toLowerCase() || proof.contract.toLowerCase() !== row.gateway_wallet.toLowerCase() ||
            !ledger || !origins?.length || origins.some(o => o.subtype !== 'receivable' || o.event.currency !== 'USDC' || o.event.environment !== 'mainnet') ||
            obligationOutstandingMinor(ledger,row.account_id) < BigInt(row.amount_minor)) throw Error('obligation_mismatch')
        const result = postVerifiedSettlement(db,organizationId,{opId:'checkout:'+row.attempt_id, accountId:row.account_id,
          txHash:proof.txHash, chainKey:'Arc', recipient:proof.contract, amount:formatDecimal(BigInt(row.amount_minor),'USDC'),
          fxDate:businessDate(proof.creditedAt,zone)},5042,{to:proof.contract,amountMinor:BigInt(row.amount_minor)})
        if (!result.ok) throw Error(result.error)
        if (!result.entryId || result.allocatedMinor !== row.amount_minor || result.excessMinor !== '0') throw Error('allocation_mismatch')
        if (!effects.record(scope,'checkout_attempt',row.attempt_id,'ledger_settlement',result.entryId).ok) throw Error('effect_conflict')
        const consumed = db.db.query("UPDATE payment_reservations SET state='CONSUMED' WHERE intent_id=? AND organization_id=? AND environment='mainnet' AND state='HELD'").run(row.intent_id,organizationId)
        if (consumed.changes !== 1) throw Error('reservation_changed')
      }).immediate()
    } catch (error) {
      const retryable = error instanceof Error && 'code' in error && /^SQLITE_(BUSY|LOCKED|IOERR)/.test(String(error.code))
      jobs.fail(scope, lease, {
        kind: retryable ? 'retryable' : 'requires_review',
        code: retryable ? 'storage_unavailable' : error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'posting_failed',
      })
    }
  }
}

export function startCheckoutMonitor(db: LedgerDb, organizationId: string) {
  let running = false
  const poll = async () => {
    if (running) return
    running = true
    let outcome = 'ok'
    try { await monitorCheckouts(db, organizationId) }
    catch {
      outcome = 'unavailable'
      console.error(JSON.stringify({ event: 'checkout_poll_failed', at: new Date().toISOString() }))
    } finally {
      try {
        db.db.query(`INSERT INTO checkout_monitor_status(org_id,checked_at,outcome) VALUES (?,?,?)
          ON CONFLICT(org_id) DO UPDATE SET checked_at=excluded.checked_at,outcome=excluded.outcome`)
          .run(organizationId, new Date().toISOString(), outcome)
      } catch {
        console.error(JSON.stringify({ event: 'checkout_heartbeat_failed', at: new Date().toISOString() }))
      }
      running = false
    }
  }
  void poll()
  return setInterval(() => void poll(), 30000)
}
