import type { SaleItemReference, WorkOrderStatus } from './types'

export const orderItemKey = (item: SaleItemReference): string =>
  item.serviceId === undefined ? JSON.stringify(['product', item.productId]) : JSON.stringify(['service', item.serviceId])

const transitions: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  draft: ['approved', 'canceled'],
  approved: ['in_progress', 'canceled'],
  in_progress: ['completed', 'canceled'],
  completed: [],
  canceled: [],
}

export const canMoveWorkOrder = (current: WorkOrderStatus, next: WorkOrderStatus): boolean =>
  transitions[current].includes(next)
