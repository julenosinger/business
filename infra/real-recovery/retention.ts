// Offline advisory only. No B2 client, credentials, deletion, lock changes or transfer authority.
import { verifyCapacity } from '../erp-certification/receipt'

type Generation = {
  version: string
  size: number
  when: number
  schedule: 'daily' | 'weekly' | 'other'
  independentlyRestored: boolean
}
export type Inventory = {
  bucket: string
  observedAt: number
  private: boolean
  completeIncludingVersions: boolean
  objectLock: boolean
  unfinishedUploads: number
  activeLifecycleRules: number
  confirmedFreeStorage: number
  freeTransfer: number
  confirmedZeroIncrementalCost: boolean
  generations: Generation[]
}
const day = 86400000

export function retentionStatus(state: Inventory, nextCipherBytes: number, now: number) {
  const items = state.generations
  if (
    state.bucket !== 'estockmerge-erp-staging-vault-8fb5301' ||
    state.private !== true ||
    state.objectLock !== false ||
    state.completeIncludingVersions !== true ||
    state.activeLifecycleRules !== 0 ||
    state.unfinishedUploads !== 0 ||
    state.confirmedZeroIncrementalCost !== true ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(state.observedAt) ||
    state.observedAt > now ||
    now - state.observedAt > 300000 ||
    !Array.isArray(items) ||
    new Set(items.map((i) => i.version)).size !== items.length
  )
    throw Error('unverified_inventory')
  const remaining = { daily: 7, weekly: 4 }
  const coverage = { daily: new Set<number>(), weekly: new Set<number>() }
  let total = 0
  for (const item of items) {
    if (
      !item.version ||
      typeof item.version !== 'string' ||
      !Number.isSafeInteger(item.size) ||
      item.size < 0 ||
      item.size > 100000000 ||
      !Number.isSafeInteger(item.when) ||
      item.when > state.observedAt ||
      item.when < 0 ||
      !['daily', 'weekly', 'other'].includes(item.schedule)
    )
      throw Error('unverified_version')
    total += item.size // includes hidden versions and objects with no recovery proof
    if (item.schedule === 'other' || item.independentlyRestored !== true || item.size === 0) continue
    const slot = Math.floor((now - item.when) / (item.schedule === 'daily' ? day : day * 7))
    if (slot < remaining[item.schedule]) coverage[item.schedule].add(slot)
  }
  verifyCapacity(total, items.length, nextCipherBytes, state.confirmedFreeStorage, state.freeTransfer)
  return {
    versions: items.length,
    bytes: total,
    projectedBytes: total + nextCipherBytes,
    missingDaily: 7 - coverage.daily.size,
    missingWeekly: 4 - coverage.weekly.size,
    rotationReview: items.length >= 11 || total + nextCipherBytes > 1100000000,
    transferAuthorized: false,
    deletionAuthorized: false,
  }
}
