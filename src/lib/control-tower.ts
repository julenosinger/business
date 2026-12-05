import { delayRisks } from './analytics'
import { ACTIVE_STATUSES, alerts, originalDeadline } from './logistics'
import { isInternational, readiness } from './international'
import type { AppData, GoodsReceipt, IncidentFollowUp, IncidentReason, Shipment } from './types'

const priority: IncidentReason[] = ['exception', 'damage', 'delay', 'documents', 'stalled', 'no_tracking', 'awaiting_receipt']

export interface ShipmentIncident {
  shipment: Shipment
  reason: IncidentReason
  followUp: IncidentFollowUp
  damage?: number
}

// Receipts are immutable. Match their full scope and use each receipt only once.
function damagedReceipts(s: Shipment, receipts: GoodsReceipt[]): Map<string, number> {
  const quantities = new Map<string, number>()
  for (const receipt of receipts) {
    if (receipt.shipmentId !== s.id || receipt.environment !== s.environment || receipt.orgId !== s.orgId) continue
    const qty = receipt.lines.reduce((sum, line) => sum + line.damagedQty, 0)
    if (qty > 0) quantities.set(receipt.id, qty)
  }
  return quantities
}

function evidenceIds(s: Shipment, reason: IncidentReason, damage: Map<string, number>): string[] {
  if (reason === 'damage') return [...damage.keys()]
  if (reason === 'exception' || reason === 'delay') {
    const status = reason === 'delay' ? 'delayed' : 'exception'
    return s.events.filter(e => e.kind === 'status' && e.toStatus === status).map(e => e.id)
  }
  if (reason === 'stalled') {
    const latest = s.events.reduce<Shipment['events'][number] | undefined>((last, event) =>
      !last || event.at > last.at || (event.at === last.at && event.id > last.id) ? event : last, undefined)
    return latest ? [latest.id] : []
  }
  return []
}

function currentIncident(s: Shipment, reason: IncidentReason, damage: Map<string, number>) {
  const saved = s.incidentFollowUp?.[reason] ?? { status: 'open' }
  const archived = new Set(saved.history?.flatMap(record => record.evidenceIds))
  for (const id of saved.reopenedEvidenceIds ?? []) archived.delete(id)
  let ids = evidenceIds(s, reason, damage).filter(id => !archived.has(id))
  let followUp = saved
  if (saved.status === 'resolved' && saved.resolution) {
    const treated = new Set(saved.resolution.evidenceIds)
    const fresh = ids.filter(id => !treated.has(id))
    if (fresh.length) {
      followUp = { status: 'open', history: [...(saved.history ?? []), saved.resolution] }
      ids = fresh
    }
  }
  return { followUp, ids }
}

export function updateIncidentFollowUp(s: Shipment, reason: IncidentReason, receipts: GoodsReceipt[],
  patch: Partial<Pick<IncidentFollowUp, 'assignee' | 'status'>>, now: string): IncidentFollowUp {
  const { followUp, ids } = currentIncident(s, reason, damagedReceipts(s, receipts))
  const updated = { ...followUp, ...patch }
  if (updated.status === 'resolved') {
    updated.resolution ??= { evidenceIds: ids, at: now, assignee: updated.assignee }
  } else if (followUp.status === 'resolved' && followUp.resolution) {
    updated.history = [...(followUp.history ?? []), followUp.resolution]
    updated.reopenedEvidenceIds = followUp.resolution.evidenceIds
    delete updated.resolution
  }
  return updated
}

// Bind a legacy resolution to the evidence present in that saved snapshot, before new operations.
export function migrateIncidentResolutions(data: AppData): AppData {
  let changed = false
  const shipments = data.shipments.map(s => {
    if (!s.incidentFollowUp) return s
    let next = s
    for (const reason of priority) {
      const followUp = s.incidentFollowUp?.[reason]
      if (followUp?.status !== 'resolved' || followUp.resolution) continue
      const ids = evidenceIds(s, reason, damagedReceipts(s, data.receipts))
      const resolution = { evidenceIds: ids, assignee: followUp.assignee }
      next = { ...next, incidentFollowUp: { ...next.incidentFollowUp, [reason]: { ...followUp, resolution } } }
      changed = true
    }
    return next
  })
  return changed ? { ...data, shipments } : data
}

export function shipmentIncidents(ships: Shipment[], receipts: GoodsReceipt[], today: string): ShipmentIncident[] {
  const reasons = new Map<Shipment, Set<IncidentReason>>()
  function add(s: Shipment, reason: IncidentReason) {
    const set = reasons.get(s) ?? new Set()
    set.add(reason)
    reasons.set(s, set)
  }
  for (const { shipment, reason } of alerts(ships, today)) {
    add(shipment, reason === 'delayed' || reason === 'overdue' ? 'delay' : reason)
  }
  for (const risk of delayRisks(ships, today)) {
    if (risk.reasons.includes('stalled')) add(risk.shipment, 'stalled')
    if (risk.reasons.includes('overdue') || risk.reasons.includes('delayed')) add(risk.shipment, 'delay')
  }
  const byShipment = new Map<string, GoodsReceipt[]>()
  for (const receipt of receipts) {
    const list = byShipment.get(receipt.shipmentId)
    if (list) list.push(receipt)
    else byShipment.set(receipt.shipmentId, [receipt])
  }
  const rows: ShipmentIncident[] = []
  for (const s of ships) {
    const damage = damagedReceipts(s, byShipment.get(s.id) ?? [])
    const deadline = originalDeadline(s)
    if (ACTIVE_STATUSES.includes(s.status)) {
      if (deadline && s.estimatedDelivery && s.estimatedDelivery > deadline) add(s, 'delay')
      if (isInternational(s) && readiness(s).some(item => !item.ok && ['commercial_invoice', 'packing_list'].includes(item.key))) add(s, 'documents')
    }
    if (damage.size) add(s, 'damage')
    for (const reason of reasons.get(s) ?? []) {
      const { followUp, ids } = currentIncident(s, reason, damage)
      const quantity = reason === 'damage' ? ids.reduce((sum, id) => sum + (damage.get(id) ?? 0), 0) : undefined
      rows.push({ shipment: s, reason, followUp, damage: quantity })
    }
  }
  return rows.sort((a, b) => priority.indexOf(a.reason) - priority.indexOf(b.reason) ||
    (a.shipment.estimatedDelivery ?? '9999').localeCompare(b.shipment.estimatedDelivery ?? '9999') || a.shipment.id.localeCompare(b.shipment.id))
}
