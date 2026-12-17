// The head and the business document are one IndexedDB record. A readwrite transaction
// serializes the revision check and replacement across tabs, including without Web Locks.
import type { AppData } from './types'

export interface CommittedState {
  revision: number
  generation: number
  data: AppData
  legacy: string | null
}
export class RevisionConflict extends Error {}
const dbName = 'gbos:erp:v2'
export const legacyKey = 'gbos:v1'
let connection: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  if (connection) return connection
  connection = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('state')
    }
    req.onerror = () => reject(req.error ?? Error('storage_open_failed'))
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        connection = undefined
      }
      db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  }).catch((error) => {
    connection = undefined
    throw error
  })
  return connection
}

async function transaction(
  mode: IDBTransactionMode,
  mutate?: (head?: CommittedState) => CommittedState,
  archive = false,
) {
  const db = await open()
  return new Promise<CommittedState>((resolve, reject) => {
    const tx = db.transaction('state', mode, { durability: 'strict' })
    const store = tx.objectStore('state')
    const req = store.get('head')
    let result: CommittedState, failure: unknown
    req.onsuccess = () => {
      try {
        const current = req.result as CommittedState | undefined
        const next = mutate ? mutate(current) : current
        if (!next) throw Error('missing_erp_state')
        if (archive && current && next !== current) store.put(current, 'before-restore')
        if (next !== current) store.put(next, 'head')
        result = next
      } catch (err) {
        failure = err
        tx.abort()
      }
    }
    tx.onabort = () => reject(failure instanceof Error ? failure : (tx.error ?? Error('storage_aborted')))
    tx.oncomplete = () => resolve(result)
  })
}

export const openState = (hydrate: (raw: string | null) => AppData) =>
  transaction('readwrite', (current) => {
    if (current) {
      if (localStorage.getItem(legacyKey) !== current.legacy) throw Error('legacy_writer_conflict')
      return current
    }
    const legacy = localStorage.getItem(legacyKey)
    const data = hydrate(legacy)
    if (legacy !== null) {
      const old = JSON.parse(legacy) as AppData
      verifyCollections(old, data)
      if (old.ledger !== undefined) verifyCollections(old.ledger, data.ledger)
    }
    return { revision: 1, generation: 1, data, legacy }
  })
export const readState = async () => {
  const head = await transaction('readonly')
  if (localStorage.getItem(legacyKey) !== head.legacy) throw Error('legacy_writer_conflict')
  return head
}
// A preservation request can only use the open ERP. Never bootstrap an absent database.
export function readPreservationHead() {
  if (!connection) throw Error('erp_not_open')
  return readState()
}
export const commitState = (base: CommittedState, data: AppData, archive = false) =>
  transaction(
    'readwrite',
    (current) => {
      if (!current || current.revision !== base.revision) throw new RevisionConflict('stale_state')
      if (localStorage.getItem(legacyKey) !== current.legacy) throw Error('legacy_writer_conflict')
      return {
        ...current,
        revision: current.revision + 1,
        generation: archive ? current.revision + 1 : current.generation,
        data,
      }
    },
    archive,
  )

/** Reject destructive hydration (including a malformed ledger silently defaulting to empty). */
function verifyCollections(original: object, hydrated: object) {
  if (!original || typeof original !== 'object' || Array.isArray(original)) throw Error('invalid_legacy_data')
  for (const [key, value] of Object.entries(hydrated) as [string, unknown][]) {
    if (!Array.isArray(value) || !Object.prototype.hasOwnProperty.call(original, key)) continue
    const source: unknown = Reflect.get(original, key)
    if (!Array.isArray(source) || source.length > value.length) throw Error('incomplete_migration')
    const identity = (item: unknown) =>
      item && typeof item === 'object'
        ? 'id' in item
          ? item.id
          : 'code' in item
            ? item.code
            : undefined
        : undefined
    const byId = new Map(value.map((item) => [identity(item), item as unknown]))
    for (const record of source as unknown[]) {
      const id = identity(record)
      if (!byId.has(id)) throw Error('incomplete_migration')
      const copy = byId.get(id)
      if (id === undefined || !record || typeof record !== 'object' || !copy || typeof copy !== 'object') continue
      for (const field of [
        'amount',
        'amountMinor',
        'total',
        'cogs',
        'stock',
        'cost',
        'qty',
        'lines',
        'txHash',
        'sourceId',
        'accountId',
      ]) {
        if (
          Object.prototype.hasOwnProperty.call(record, field) &&
          JSON.stringify(Reflect.get(record, field)) !== JSON.stringify(Reflect.get(copy, field))
        )
          throw Error('migration_value_mismatch')
      }
    }
  }
}

/** Serialize a synchronous browser-side workspace action when Web Locks are unavailable. */
export async function serializeLocalAction(change: () => void) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('state', 'readwrite')
    const request = tx.objectStore('state').getKey('head')
    let failure: unknown
    request.onsuccess = () => {
      try {
        change()
      } catch (err) {
        failure = err
        tx.abort()
      }
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(failure instanceof Error ? failure : (tx.error ?? Error('workspace_write_failed')))
  })
}

/** Read-only recovery access even when an older open application has changed its own copy. */
export const committedRecoveryCopy = () => transaction('readonly')
