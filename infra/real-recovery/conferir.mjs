// Node 24, offline. No application, network, browser, database, provider or credential imports.
import { createHash } from 'node:crypto'
import {
  openSync,
  closeSync,
  lstatSync,
  fstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
} from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { pathToFileURL } from 'node:url'

const core =
  'products moves contacts entries accounts sales employees treasuryOps requests shipments carriers returns purchases receipts paymentIntents paymentAttempts paymentReservations'.split(
    ' ',
  )
const newer = ['services', 'appointments', 'workOrders', 'supplierCostTables']
const ledgerLists = 'chart events journal audit fees taxRules approvals reviews fxRates periods'.split(' ')
const hash = (v) => createHash('sha256').update(v).digest('hex')
const encode = JSON.stringify
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
function must(condition) {
  if (!condition) throw Error('invalid')
}
function parse(raw, legacy = false) {
  const obj = JSON.parse(raw, (k, v) => {
    must(typeof v !== 'number' || (Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v))))
    return v
  })
  // The official JS serializers emit these exact bytes. Reject duplicate JSON keys or decoder coercion.
  must(object(obj) && (encode(obj) === raw || (legacy && encode(obj, null, 2) === raw)))
  return obj
}
function index(rows, k = 'id') {
  const map = new Map()
  for (const r of rows) {
    must(typeof r[k] === 'string' && r[k].trim() && !map.has(r[k]))
    map.set(r[k], r)
  }
  return map
}
export function auditLedger(l) {
  must(l.version === 1 && typeof l.orgId === 'string' && l.orgId.trim())
  const chart = index(l.chart, 'code')
  const events = index(l.events)
  index(l.events, 'idempotencyKey')
  index(l.journal, 'idempotencyKey')
  index(l.journal, 'eventId')
  index(l.journal)
  const sums = new Map()
  const linked = new Set()
  for (const j of l.journal) {
    const e = events.get(j.eventId)
    must(
      e?.status === 'posted' &&
        e.journalEntryId === j.id &&
        j.idempotencyKey === e.idempotencyKey &&
        j.orgId === l.orgId &&
        e.orgId === l.orgId &&
        j.environment === e.environment &&
        (['mainnet', 'testnet'].includes(j.environment) ||
          (l.orgId === 'estockmerge-staging' && !('environment' in e) && !('environment' in j))) &&
        e.currency === j.currency &&
        ['USDC', 'BRL', 'USD', 'EUR'].includes(j.currency) &&
        e.accountingDate === j.accountingDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(j.accountingDate) &&
        new Date(j.accountingDate).toISOString().slice(0, 10) === j.accountingDate &&
        Array.isArray(j.lines),
    )
    const key = (j.environment ?? 'unassigned') + '/' + j.currency
    const total = sums.get(key) || { debit: 0n, credit: 0n, unallocated: 0n }
    let balance = 0n
    must(j.lines.length >= 2)
    for (const line of j.lines) {
      must(
        chart.has(line.accountCode) &&
          ['debit', 'credit'].includes(line.side) &&
          typeof line.amountMinor === 'string' &&
          /^[1-9]\d{0,49}$/.test(line.amountMinor),
      )
      const n = BigInt(line.amountMinor)
      total[line.side] += n
      const delta = line.side === 'debit' ? n : -n
      balance += delta
      if (chart.get(line.accountCode).subtype === 'unallocated_receipt') total.unallocated -= delta
    }
    must(balance === 0n)
    sums.set(key, total)
    linked.add(j.eventId)
  }
  for (const e of events.values()) must(e.orgId === l.orgId && (e.status !== 'posted' || linked.has(e.id)))
  return { sums, events, linked }
}

function audit(data) {
  const l = data.ledger
  const { sums, events, linked } = auditLedger(l)
  const keys = { paymentIntents: 'intentId', paymentAttempts: 'attemptId', paymentReservations: 'reservationId' }
  for (const name of core) index(data[name], keys[name] ?? 'id')
  for (const name of ['enterpriseReceipts', 'workOrders', 'appointments', 'services']) if (data[name]) index(data[name])
  for (const receipt of data.enterpriseReceipts ?? [])
    must(
      receipt.scope ===
        (data.settings.aiWorkspaceId ? '~' + data.settings.aiWorkspaceId : encode(['local', data.settings.company])),
    )
  const accounts = index(data.accounts)
  const settlements = []
  for (const a of accounts.values()) {
    if (a.settlements !== undefined) must(Array.isArray(a.settlements))
    if (Array.isArray(a.settlements)) settlements.push(...a.settlements)
  }
  index(settlements)
  let supplierOverlap = 0,
    confirmedUnsettled = 0,
    tagged364 = 0
  for (const op of data.treasuryOps) {
    if (op.kind !== 'spend' || op.status !== 'confirmed') continue
    const account = accounts.get(op.accountId)
    if (op.accountingStatus !== 'settled') confirmedUnsettled++
    if (
      account?.source === 'purchase' &&
      (op.reviewReason === 'already_settled' ||
        (account.status === 'paid' &&
          op.accountingStatus !== 'settled' &&
          account.settlements?.some((s) => !s.rail && !s.treasuryTx)))
    )
      supplierOverlap++
  }
  for (const r of data.requests) {
    if (
      r.paymentRail === 'gateway_direct' &&
      r.paymentTag?.origin === 'erp_amount_identifier' &&
      r.paymentTag.tagMinor === '364' &&
      /^\d+$/.test(r.quotedUsdcMinor) &&
      typeof r.amount === 'string' &&
      /^\d+(\.\d{1,6})?$/.test(r.amount)
    ) {
      const [whole, frac = ''] = r.amount.split('.')
      const value = BigInt(whole + frac.padEnd(6, '0'))
      if (
        value > 364n &&
        value === BigInt(r.quotedUsdcMinor) + 364n &&
        String(value) === r.paymentTag.requestedMinor &&
        r.depositEvidence?.receivedMinor === String(value)
      )
        tagged364++
    }
  }
  // Only pre-defined names and counts are printable. No wallet, record IDs, amounts or free text.
  return {
    balancedEntries: l.journal.length,
    separateCurrencyEnvironments: sums.size,
    supplierOverlap,
    confirmedUnsettled,
    tagged364,
    groupsWithUnallocatedBalance: [...sums.values()].filter((v) => v.unallocated !== 0n).length,
    unresolvedEvents: events.size - linked.size,
    stockWithoutCostCurrency: data.products.filter(
      (p) => p.stock !== 0 && !['USDC', 'EUR', 'BRL', 'USD'].includes(p.costCurrency),
    ).length,
    legacyCostsPending: data.sales.filter((s) => s.cogsStatus === 'pending_review').length,
    missingSettlementDetail: data.accounts.filter((a) => a.status === 'paid' && !a.settlements?.length).length,
  }
}
export function verify(raw, pin) {
  must(/^[0-9a-f]{64}$/i.test(pin) && raw.length > 0 && raw.length <= 100000000 && hash(raw) === pin.toLowerCase())
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
  const file = parse(text, true)
  const legacy = file.app === 'global-business-os'
  must(file.version === 1 && (legacy || file.format === 'estockmerge-preservation'))
  const m = legacy ? file : file.manifest
  const { data, pending } = legacy ? file : parse(file.body)
  const l = data.ledger
  must(
    object(data.settings) &&
      typeof data.settings.company === 'string' &&
      object(l.flags) &&
      object(l.categoryMap) &&
      l.orgId === 'local' &&
      (l.paymentTagPolicy === undefined || l.paymentTagPolicy.orgId === l.orgId) &&
      l.version === 1 &&
      new Date(m.exportedAt).toISOString() === m.exportedAt,
  )
  const rows = []
  function add(path, value, required = true) {
    if (value === undefined && !required) {
      rows.push({ path, count: null, sha256: null })
      return
    }
    must(
      Array.isArray(value) &&
        value.every(
          (r) =>
            object(r) &&
            (!('orgId' in r) || r.orgId === l.orgId) &&
            (!('organizationId' in r) || r.organizationId === l.orgId),
        ),
    )
    rows.push({ path, count: value.length, sha256: hash(encode(value)) })
  }
  for (const k of newer) add(k, data[k], !legacy)
  for (const k of core) add(k, data[k])
  add('enterpriseReceipts', data.enterpriseReceipts, false)
  for (const k of ledgerLists) add('ledger.' + k, l[k])
  add('ledger.purchaseOrders', l.purchaseOrders, false)
  add('pending', pending, !legacy)
  for (const path of ['settings', 'ledger']) rows.push({ path, count: 1, sha256: hash(encode(data[path])) })
  if (!legacy) {
    const id = data.settings.aiWorkspaceId
    must(
      id === undefined ||
        (typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)),
    )
    const scope = id ? '~' + id : encode(['local', data.settings.company])
    must(
      m.application === 'eStockMerge' &&
        m.release === '2.3E.2.4' &&
        m.storage === 'gbos:erp:v2' &&
        m.databaseVersion === 1 &&
        m.ledgerVersion === l.version &&
        m.orgId === l.orgId &&
        m.scope === scope &&
        typeof m.origin === 'string' &&
        new URL(m.origin).origin === m.origin &&
        Number.isSafeInteger(m.generation) &&
        Number.isSafeInteger(m.revision) &&
        m.revision >= m.generation &&
        m.generation >= 1 &&
        (m.legacySHA256 === null || /^[0-9a-f]{64}$/.test(m.legacySHA256)) &&
        m.bodySHA256 === hash(file.body) &&
        encode(m.rows) === encode(rows),
    )
    index(pending, 'key')
    for (const r of pending)
      must(
        r.workspace === scope &&
          r.network === 'mainnet' &&
          object(r.op) &&
          r.key.startsWith('gbos:submitted:v1:' + encodeURIComponent(scope) + ':mainnet:'),
      )
  }
  const checks = audit(data)
  return {
    data,
    pending,
    rows,
    // Internal comparison only. Do not emit tenant names or identifiers.
    head: legacy ? null : { origin: m.origin, scope: m.scope, generation: m.generation, revision: m.revision },
    sourceSHA256: hash(raw),
    summaryChecks: checks,
    exportedAt: m.exportedAt,
    summary: {
      status: legacy ? 'LEGACY_PARTIAL' : 'VERIFIED_LOCAL_STRUCTURE',
      ...checks,
      unknownCollections: rows.filter((r) => r.count === null).map((r) => r.path),
      pendingReceipts: legacy ? null : pending.length,
      rowsSHA256: hash(encode(rows)),
    },
  }
}

function local(path) {
  must(typeof path === 'string' && path.length > 0 && !/^[\\/]{2}/.test(path))
  const full = resolve(path)
  must(!/^[\\/]{2}/.test(full) && !full.slice(2).includes(':'))
  return full
}
export function read(path) {
  const file = local(path)
  const initial = lstatSync(file)
  must(initial.isFile() && initial.size <= 100000000 && realpathSync(file) === file)
  const fd = openSync(file, 'r')
  try {
    const start = fstatSync(fd)
    must(start.dev === initial.dev && start.ino === initial.ino && start.size === initial.size)
    const raw = readFileSync(fd)
    const end = fstatSync(fd)
    must(start.mtimeMs === end.mtimeMs && raw.length === end.size && end.size === start.size)
    return raw
  } finally {
    closeSync(fd)
  }
}
function drill(v, path) {
  const dir = local(path)
  must(
    v.summary.status === 'VERIFIED_LOCAL_STRUCTURE' &&
      realpathSync(dirname(dir)) === dirname(dir) &&
      /^[A-Za-z0-9_-]{1,64}$/.test(basename(dir)),
  )
  mkdirSync(dir, { mode: 0o700 }) // existing, even empty, is always an error
  const emit = (name, item) => {
    const target = join(dir, name)
    const content = encode(item)
    writeFileSync(target, content, { flag: 'wx', mode: 0o600, flush: true })
    must(read(target).equals(Buffer.from(content)))
    return parse(read(target).toString('utf8'))
  }
  const copy = emit('records.json', { data: v.data })
  must(encode(copy.data) === encode(v.data) && encode(audit(copy.data)) === encode(v.summaryChecks))
  emit('pending-evidence.json', { replay: false, pending: v.pending })
  emit('verified.json', {
    exportedAt: v.exportedAt,
    rows: v.rows,
    format: 'offline-review-only',
    sourceSHA256: v.sourceSHA256,
    recordsSHA256: hash(read(join(dir, 'records.json'))),
    pendingSHA256: hash(read(join(dir, 'pending-evidence.json'))),
  })
}

// Compare only after the owner separately verified that both exports belong to one business.
// An equal display label is insufficient. Require overlapping journal and payment evidence.
export function compare(previous, current) {
  must(Date.parse(previous.exportedAt) < Date.parse(current.exportedAt))
  if (previous.head) {
    must(current.head && previous.head.origin === current.head.origin && previous.head.scope === current.head.scope)
    must(current.head.generation >= previous.head.generation && current.head.revision >= previous.head.revision)
  }
  // Check all 36 components including non-list state and ordering. Absent
  // evidence is unknown even when the later collection happens to be empty.
  const components = {}
  const priorRows = index(previous.rows, 'path')
  const nextRows = index(current.rows, 'path')
  must(priorRows.size === 36 && nextRows.size === 36)
  for (const [name, before] of priorRows) {
    const after = nextRows.get(name)
    must(after)
    components[name] = {
      before: before.count,
      after: after.count,
      changed: before.count === null || after.count === null ? null :
        before.count !== after.count || before.sha256 !== after.sha256,
    }
  }
  const a = previous.data,
    b = current.data
  const left = a.settings.aiWorkspaceId,
    right = b.settings.aiWorkspaceId
  must(a.settings.company === b.settings.company && a.ledger.orgId === b.ledger.orgId && (!left || left === right))
  const oldOps = a.treasuryOps.filter(
    (o) =>
      o.kind === 'spend' &&
      o.status === 'confirmed' &&
      o.receiptEvidence?.txHash &&
      /^0x[\da-f]{64}$/i.test(o.receiptEvidence.txHash),
  )
  const latest = index(b.treasuryOps)
  const matches = oldOps.filter((o) => latest.get(o.id)?.receiptEvidence?.txHash === o.receiptEvidence.txHash)
  const journal = index(b.ledger.journal)
  must(matches.length && a.ledger.journal.some((j) => journal.get(j.id)?.idempotencyKey === j.idempotencyKey))
  const delta = {}
  for (const name of [
    ...core,
    ...newer,
    'enterpriseReceipts',
    'ledger.journal',
    'ledger.events',
    'ledger.periods',
    'ledger.fxRates',
  ]) {
    const collection = (d) => (name.startsWith('ledger.') ? d.ledger[name.slice(7)] : d[name])
    const before = collection(a),
      after = collection(b)
    if (!before || !after) {
      delta[name] = null
      continue
    }
    const key =
      { paymentIntents: 'intentId', paymentAttempts: 'attemptId', paymentReservations: 'reservationId' }[name] ?? 'id'
    if (name === 'supplierCostTables' || name === 'ledger.periods' || name === 'ledger.fxRates') {
      delta[name] = { changed: encode(before) !== encode(after) }
      continue
    }
    const old = index(before, key),
      recent = index(after, key)
    const missing = before.filter((r) => !recent.has(r[key])).length
    const changed = before.filter((r) => recent.has(r[key]) && encode(recent.get(r[key])) !== encode(r)).length
    const originalSequence = before.filter((r) => recent.has(r[key])).map((r) => r[key])
    const currentSequence = after.filter((r) => old.has(r[key])).map((r) => r[key])
    delta[name] = {
      missing,
      changed,
      added: after.length - before.length + missing,
      reordered: encode(originalSequence) !== encode(currentSequence),
    }
  }
  return {
    status: 'COMPARE_REVIEW_ONLY',
    prior: previous.summary,
    current: current.summary,
    trackedPayments: oldOps.length,
    alignedPaymentReferences: matches.length,
    components,
    delta,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [, , action, file, pin, dir] = process.argv
    if (action === 'compare') {
      must(process.argv.length === 8 && process.argv[7] === '--same-company-reviewed')
      const summary = compare(verify(read(file), pin), verify(read(dir), process.argv[6]))
      console.log(encode(summary))
      process.exitCode = 2 // every comparison requires review, never automatically authorize a migration
    } else {
      must((action === 'verify' && process.argv.length === 5) || (action === 'drill' && process.argv.length === 6))
      const v = verify(read(file), pin)
      if (action === 'drill') drill(v, dir)
      console.log(
        encode({
          ...v.summary,
          counts: Object.fromEntries(v.rows.map((r) => [r.path, r.count])),
          drill: action === 'drill',
        }),
      )
      if (v.summary.status === 'LEGACY_PARTIAL') process.exitCode = 2
    }
  } catch {
    console.error(
      'PARE. Verifique arquivo, hash independente, estrutura, lançamentos e destino novo. Isole qualquer saída parcial.',
    )
    process.exitCode = 1
  }
}
