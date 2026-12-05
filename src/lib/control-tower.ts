import { delayRisks } from './analytics'
import { ACTIVE_STATUSES, alerts, originalDeadline } from './logistics'
import { isInternational, readiness } from './international'
import type { GoodsReceipt, IncidentReason, Shipment } from './types'

const priority: IncidentReason[] = ['exception', 'damage', 'delay', 'documents', 'stalled', 'no_tracking', 'awaiting_receipt']

export interface ShipmentIncident {
  shipment: Shipment
  reason: IncidentReason
  damage?: number
}

export function shipmentIncidents(ships: Shipment[], receipts: GoodsReceipt[], today: string): ShipmentIncident[] {
  const reasons = new Map<string, Set<IncidentReason>>()
  function add(s: Shipment, reason: IncidentReason) {
    const set = reasons.get(s.id) ?? new Set()
    set.add(reason)
    reasons.set(s.id, set)
  }
  for (const { shipment, reason } of alerts(ships, today)) {
    add(shipment, reason === 'delayed' || reason === 'overdue' ? 'delay' : reason)
  }
  for (const risk of delayRisks(ships, today)) {
    if (risk.reasons.includes('stalled')) add(risk.shipment, 'stalled')
    if (risk.reasons.includes('overdue') || risk.reasons.includes('delayed')) add(risk.shipment, 'delay')
  }
  const damage = new Map<string, number>()
  const byId = new Map(ships.map(s => [s.id, s]))
  for (const receipt of receipts) {
    const shipment = byId.get(receipt.shipmentId)
    if (!shipment || shipment.orgId !== receipt.orgId || shipment.environment !== receipt.environment) continue
    const qty = receipt.lines.reduce((sum, line) => sum + line.damagedQty, 0)
    if (qty > 0) damage.set(receipt.shipmentId, (damage.get(receipt.shipmentId) ?? 0) + qty)
  }
  const rows: ShipmentIncident[] = []
  for (const s of ships) {
    const deadline = originalDeadline(s)
    if (ACTIVE_STATUSES.includes(s.status)) {
      if (deadline && s.estimatedDelivery && s.estimatedDelivery > deadline) add(s, 'delay')
      if (isInternational(s) && readiness(s).some(item => !item.ok && ['commercial_invoice', 'packing_list'].includes(item.key))) add(s, 'documents')
    }
    if (damage.has(s.id)) add(s, 'damage')
    for (const reason of reasons.get(s.id) ?? []) {
      rows.push({ shipment: s, reason, damage: reason === 'damage' ? damage.get(s.id) : undefined })
    }
  }
  return rows.sort((a, b) => priority.indexOf(a.reason) - priority.indexOf(b.reason) ||
    (a.shipment.estimatedDelivery ?? '9999').localeCompare(b.shipment.estimatedDelivery ?? '9999') || a.shipment.id.localeCompare(b.shipment.id))
}
