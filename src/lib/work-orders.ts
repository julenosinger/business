import { exactAmount, saleTotal } from './sale-pricing'
import type { WorkAttachment, WorkOrder, SaleItemReference, WorkOrderStatus } from './types'

export const orderItemKey = (item: SaleItemReference): string =>
  item.serviceId === undefined
    ? JSON.stringify(['product', item.productId])
    : JSON.stringify(['service', item.serviceId])

const transitions: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  draft: ['approved', 'canceled'],
  approved: ['in_progress', 'canceled'],
  in_progress: ['completed', 'canceled'],
  completed: ['in_progress', 'canceled'],
  canceled: ['draft', 'approved'],
}

export const canMoveWorkOrder = (current: WorkOrderStatus, next: WorkOrderStatus): boolean =>
  transitions[current].includes(next)

/** Never return a previously approved snapshot to an editable state. */
export function reopenStatus(order: WorkOrder) {
  if (order.saleId) return
  if (order.status === 'completed') return 'in_progress'
  if (order.status !== 'canceled') return
  // A legacy cancellation without an approval trail requires a fresh review.
  return order.history?.some((step) => step.status === 'approved') ? 'approved' : 'draft'
}

/** Commercial terms come exclusively from the reviewed snapshot, including after repricing. */
export function finalizedPrices(order: WorkOrder) {
  return (
    order.items.every(
      (i) =>
        Number.isFinite(exactAmount(String(i.price), order.currency)) &&
        (!i.pricing || i.pricing === 'fixed' || i.price > 0),
    ) &&
    order.total > 0 &&
    saleTotal(order.items, order.currency) === order.total
  )
}

export function advanceOrder(order: WorkOrder, next: WorkOrderStatus, at: string, note?: string): WorkOrder | null {
  if (order.saleId || !canMoveWorkOrder(order.status, next)) return null
  if (next === 'approved' && !finalizedPrices(order)) return null
  const reason = note?.trim()
  if (order.status === 'canceled' || (order.status === 'completed' && next !== 'canceled')) {
    if (!reason || reopenStatus(order) !== next) return null
  }
  if ((next === 'canceled' && !reason) || (reason && reason.length > 400)) return null
  return { ...order, status: next, history: [...(order.history ?? []), { status: next, at, reason }] }
}

export const workBytes = 2 * 1024 * 1024
export function validFiles(files: WorkAttachment[]) {
  return (
    files.length <= 5 &&
    new Set(files.map((f) => f.id)).size === files.length &&
    files.every(
      (f) =>
        /^[a-f0-9]{64}$/.test(f.id) &&
        f.name.length <= 128 &&
        /\.(pdf|docx|csv|xlsx|txt)$/i.test(f.name) &&
        Number.isSafeInteger(f.size) &&
        f.size > 0 &&
        f.content.length === Math.ceil(f.size / 3) * 4,
    ) &&
    files.reduce((n, f) => n + f.size, 0) <= workBytes
  )
}
