import type { CommittedState } from './erp-persistence'
import type { AppData } from './types'
import type { Submission } from './gateway-submission'
import { aiWorkspaceScope, validProfileId } from './ai-storage'

type Arrays<T> = { [K in keyof T]-?: NonNullable<T[K]> extends unknown[] ? K : never }[keyof T]
// Missing module support is a compile error when the application adds a collection.
const business = {
  services: true,
  appointments: true,
  workOrders: true,
  supplierCostTables: true,
  products: true,
  moves: true,
  contacts: true,
  entries: true,
  accounts: true,
  sales: true,
  employees: true,
  treasuryOps: true,
  requests: true,
  shipments: true,
  carriers: true,
  returns: true,
  purchases: true,
  receipts: true,
  paymentIntents: true,
  paymentAttempts: true,
  paymentReservations: true,
  enterpriseReceipts: false,
} satisfies Record<Arrays<AppData>, boolean>
const ledger = {
  chart: true,
  events: true,
  journal: true,
  audit: true,
  fees: true,
  taxRules: true,
  approvals: true,
  reviews: true,
  fxRates: true,
  periods: true,
  purchaseOrders: false,
} satisfies Record<Arrays<AppData['ledger']>, boolean>
type Row = { path: string; count: number | null; sha256: string | null }
type Source = {
  read: () => Promise<CommittedState>
  pending: (data: AppData) => Submission[]
  origin: string
}
const size = 100_000_000
const bytes = new TextEncoder()

function record(item: unknown): item is Record<string, unknown> {
  return item !== null && typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype
}
function encode(item: unknown) {
  // IDB can store values that JSON would silently change, including NaN and sparse arrays.
  return JSON.stringify(item, function (this: object, key: string, v: unknown) {
    if (typeof v === 'number' && (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v))))
      throw Error('number')
    if (
      (Array.isArray(this) && v === undefined) ||
      (typeof v === 'object' && v !== null && !record(v) && !Array.isArray(v)) ||
      typeof v === 'function' ||
      typeof v === 'symbol' ||
      Reflect.get(this, key) instanceof Date
    )
      throw Error('unsupported')
    return v
  })
}
export async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', bytes.encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
const scope = (data: AppData) => aiWorkspaceScope(data.ledger.orgId, data.settings.company, data.settings.aiWorkspaceId)

function collections(parent: object, specification: Record<string, boolean>, prefix = '') {
  return Object.entries(specification).map(async ([key, required]): Promise<Row> => {
    const path = prefix + key
    const list: unknown = Reflect.get(parent, key)
    if (list === undefined && !required) return { path, count: null, sha256: null }
    if (
      !Array.isArray(list) ||
      !list.every(
        (row) =>
          record(row) &&
          (!('orgId' in row) || row.orgId === 'local') &&
          (!('organizationId' in row) || row.organizationId === 'local'),
      )
    )
      throw Error('collection')
    return { path, count: list.length, sha256: await sha256(encode(list)) }
  })
}

// No ERP commands, migrations, synchronization or network access. The Store is local-only.
// Never use a browser label to authorize a server-side export.
async function sample(visible: AppData, source: Source) {
  const h = await source.read()
  const d = h.data
  if (
    !Number.isSafeInteger(h.revision) ||
    !Number.isSafeInteger(h.generation) ||
    h.generation < 1 ||
    h.generation > h.revision ||
    !(h.legacy === null || typeof h.legacy === 'string') ||
    !record(d) ||
    !record(d.settings) ||
    !record(d.ledger) ||
    !record(d.ledger.flags) ||
    !record(d.ledger.categoryMap) ||
    (d.ledger.paymentTagPolicy !== undefined && d.ledger.paymentTagPolicy.orgId !== 'local') ||
    d.ledger.version !== 1 ||
    d.ledger.orgId !== 'local' ||
    typeof d.settings.company !== 'string' ||
    (d.settings.aiWorkspaceId !== undefined && !validProfileId(d.settings.aiWorkspaceId)) ||
    scope(d) !== scope(visible) ||
    encode(d) !== encode(visible)
  )
    throw Error('view_changed')
  if (d.enterpriseReceipts?.some((r) => r.scope !== scope(d))) throw Error('receipt_scope')
  const pending = source.pending(d)
  if (
    pending.some(
      (p) =>
        p.workspace !== scope(d) ||
        p.network !== 'mainnet' ||
        !p.key.startsWith('gbos:submitted:v1:' + encodeURIComponent(scope(d)) + ':mainnet:'),
    )
  )
    throw Error('receipt_scope')
  const body = encode({ data: d, pending })
  if (bytes.encode(body).length > size) throw Error('size')
  return { h, body }
}

export async function preparePreservation(visible: AppData, source: Source) {
  const { h, body } = await sample(visible, source)
  const { data, pending } = JSON.parse(body) as { data: AppData; pending: Submission[] }
  const rows = await Promise.all([
    ...collections(data, business),
    ...collections(data.ledger, ledger, 'ledger.'),
    ...collections({ pending }, { pending: true }),
  ])
  for (const [path, value] of [
    ['settings', data.settings],
    ['ledger', data.ledger],
  ] as const) {
    rows.push({ path, count: 1, sha256: await sha256(encode(value)) })
  }
  const manifest = {
    application: 'eStockMerge',
    release: '2.3E.2.4',
    storage: 'gbos:erp:v2',
    databaseVersion: 1,
    ledgerVersion: data.ledger.version,
    revision: h.revision,
    generation: h.generation,
    origin: source.origin,
    orgId: data.ledger.orgId,
    scope: scope(data),
    exportedAt: new Date().toISOString(),
    legacySHA256: h.legacy === null ? null : await sha256(h.legacy),
    bodySHA256: await sha256(body),
    rows,
  }
  // Deliberately distinct from the destructive restore format. Pending evidence is never replayed.
  const file = encode({ format: 'estockmerge-preservation', version: 1, manifest, body })
  if (bytes.encode(file).length > size) throw Error('size')
  const digest = await sha256(file)
  const verifyHead = async () => {
    const now = await sample(visible, source)
    if (
      h.revision !== now.h.revision ||
      h.generation !== now.h.generation ||
      h.legacy !== now.h.legacy ||
      body !== now.body
    )
      throw Error('changed')
  }
  await verifyHead()
  return { manifest, file, digest, verifyHead }
}
