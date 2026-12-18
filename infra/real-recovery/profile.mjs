// Offline, Node 24. Output is for the private receipt only. Never echo a source record.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { auditLedger, verify } from './conferir.mjs'

function check(ok) {
  if (!ok) throw Error('evidence')
}
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function ledgerProof(ledger, org) {
  check(ledger.orgId === org)
  for (const group of Object.values(ledger).filter(Array.isArray))
    check(
      group.every(
        (row) =>
          row &&
          typeof row === 'object' &&
          (!('orgId' in row) || row.orgId === org) &&
          (!('organizationId' in row) || row.organizationId === org),
      ),
    )
  const { sums, events, linked } = auditLedger(ledger)
  const totals = Array.from(sums, ([scope, v]) => [scope, String(v.debit), String(v.credit)])
  return {
    entries: ledger.journal.length,
    unassigned: ledger.journal.filter((j) => !('environment' in j)).length,
    events: events.size,
    pendingEvents: events.size - linked.size,
    ledgerSHA256: digest(ledger),
    totalsByCurrencySHA256: digest(totals),
    eventOrderSHA256: digest(Array.from(events.values(), (e) => [e.id, e.idempotencyKey, e.source, e.accountingDate])),
  }
}

// Exact decimal products, grouped by explicit currency and environment only. No FX,
// rounding or assumption that a historical product inherited the current currency.
function decimal(value) {
  check(Number.isFinite(value) && value >= 0)
  const [m, exponent = '0'] = String(value).split('e')
  const [whole, frac = ''] = m.split('.')
  const scale = frac.length - Number(exponent)
  return [BigInt(whole + frac) * 10n ** BigInt(Math.max(-scale, 0)), Math.max(0, scale)]
}
export function inventoryEvidence(products) {
  let unknown = 0
  const values = products.map((p) => {
    if (p.stock === 0) return [p.id, 0]
    if (!(
      Number.isFinite(p.stock) &&
      p.stock > 0 &&
      Number.isFinite(p.cost) &&
      p.cost >= 0 &&
      ['USDC', 'BRL', 'USD', 'EUR'].includes(p.costCurrency) &&
      ['mainnet', 'testnet'].includes(p.environment)
    )) {
      unknown++
      return [p.id, null]
    }
    const [q, s] = decimal(p.stock)
    const [u, t] = decimal(p.cost)
    return [p.id, p.environment, p.costCurrency, String(q * u), s + t]
  })
  return { unknown, valuesSHA256: digest(values) }
}

export function browserEvidence(raw, pin) {
  const v = verify(raw, pin)
  check(v.summary.status === 'VERIFIED_LOCAL_STRUCTURE' && v.rows.length === 36)
  const { manifest: m } = JSON.parse(raw.toString('utf8'))
  check(new URL(m.origin).protocol === 'https:' && v.data.settings.company.trim())
  const stock = inventoryEvidence(v.data.products)
  for (const { op, key, workspace, at } of v.pending) {
    const id = op.transferId ?? op.txHash
    check(
      ['spend', 'deposit'].includes(op.kind) &&
        typeof op.chain === 'string' &&
        op.chain &&
        typeof id === 'string' &&
        id.trim() &&
        new Date(at).toISOString() === at &&
        typeof op.amount === 'string' &&
        /^\d+(\.\d{1,6})?$/.test(op.amount) &&
        /[1-9]/.test(op.amount) &&
        key ===
          'gbos:submitted:v1:' +
            encodeURIComponent(workspace) +
            ':mainnet:' +
            encodeURIComponent(JSON.stringify([op.kind, op.chain, id, op.accountId])),
    )
  }
  const flags = Object.entries(v.summaryChecks)
    .filter(([k, count]) => count > 0 && !['balancedEntries', 'separateCurrencyEnvironments'].includes(k))
    .map(([k]) => k)
  return {
    schema: m.databaseVersion,
    scopeSHA256: digest([m.origin, m.orgId, m.scope]),
    revision: m.revision,
    generation: m.generation,
    rowsSHA256: v.summary.rowsSHA256,
    counts: Object.fromEntries(v.rows.map(({ path, count }) => [path, count])),
    missing: v.summary.unknownCollections,
    stock,
    flags,
    ...ledgerProof(v.data.ledger, 'local'),
    review: Boolean(flags.length || stock.unknown || v.pending.length || v.summary.unknownCollections.length),
  }
}

// A v1 Settings download has no proof of the browser origin or of pending
// receipts. Only preserve the original bytes, never normalize it into v2.
export function legacyEvidence(raw, pin) {
  const v = verify(raw, pin)
  const item = JSON.parse(raw.toString('utf8'))
  check(v.summary.status === 'LEGACY_PARTIAL' && item.app === 'global-business-os' &&
    Object.keys(item).sort().join(',') === 'app,data,exportedAt,version' && v.rows.length === 36)
  const { company, aiWorkspaceId } = v.data.settings
  check(company.trim() && (aiWorkspaceId === undefined ||
    (typeof aiWorkspaceId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(aiWorkspaceId))))
  check(v.summary.pendingReceipts === null && v.summary.unknownCollections.includes('pending'))
  return {
    status: 'LEGACY_PARTIAL',
    origin: null, revision: null, generation: null, exportedAt: v.exportedAt,
    scopeSHA256: digest(['legacy-browser', 'local', company, aiWorkspaceId ?? null]),
    rowsSHA256: v.summary.rowsSHA256,
    counts: Object.fromEntries(v.rows.map(({ path, count }) => [path, count])),
    missing: v.summary.unknownCollections,
    stock: inventoryEvidence(v.data.products),
    ...ledgerProof(v.data.ledger, 'local'),
    review: true,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const raw = readFileSync(0)
    const mode = process.argv[2]
    check(raw.length > 0 && raw.length <= 100000000 && ['browser', 'ledger', 'legacy-browser'].includes(mode))
    const proof = mode === 'ledger'
      ? ledgerProof(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)), 'estockmerge-staging')
      : (mode === 'browser' ? browserEvidence : legacyEvidence)(raw, process.argv[3])
    process.stdout.write(JSON.stringify(proof))
  } catch {
    process.exitCode = 1
  }
}
