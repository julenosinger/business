import { parseMinor, formatDecimal } from './accounting/money'
import type { CostDraft, ServiceCost, Source } from './service-costs'
import type { WorkOrder } from './types'

// Quantities use the existing six-place quantity scale. Labor uses whole minutes.
function units(value: string) {
  if (typeof value !== 'string' || !/^\d{1,12}([.,]\d{1,6})?$/.test(value)) return 0n
  return parseMinor(value.replace(',', '.'), 'USDC') ?? 0n
}
export const quantityLabel = (q: bigint) => formatDecimal(q, 'USDC').replace(/\.?0+$/, '')
export const wholeAllocation = (plan: Source, actual: Source) =>
  actual === 'bill' || (plan === 'labor') !== (actual === 'labor')

export function approvedEstimate(o: WorkOrder, id?: string) {
  const f = o.costing
  if (!id || !f?.approved?.estimates.includes(id)) return
  return f.rows.find(
    (r) => r.id === id && r.orderId === o.id && !r.actual && r.state === 'approved' && r.currency === o.currency,
  )
}

function linked(o: WorkOrder, id: string) {
  return o.costing?.rows.filter((r) => r.estimateId === id) ?? []
}

// Only posted portions consume the plan. Reversals release their original
// allocation, without deleting the link or reusing that operation's sequence.
export function realization(o: WorkOrder, plan: ServiceCost) {
  const history = linked(o, plan.id)
  const active = history.filter((r) => r.state === 'posted')
  const draft = history.find((r) => r.state === 'draft')
  const capacity = units(plan.quantity)
  const used = active.reduce((sum, r) => sum + units(r.plannedQuantity ?? ''), 0n)
  const left = capacity - used
  const corrected = history.some((r) => r.state === 'reversed')
  const status = !used ? (corrected ? 'reversed' : 'pending') : left ? 'partial' : 'full'
  const valid = capacity > 0n && left >= 0n && /^\d{1,16}$/.test(plan.amountMinor)
  const estimated = valid ? BigInt(plan.amountMinor) : null
  // Round the cumulative share once. The final portion absorbs the remainder.
  const allocated = estimated === null ? null : (estimated * used + capacity / 2n) / capacity
  const amounts = new Map<ServiceCost['currency'], bigint>()
  for (const r of active) {
    if (!/^\d{1,16}$/.test(r.amountMinor)) continue
    amounts.set(r.currency, (amounts.get(r.currency) ?? 0n) + BigInt(r.amountMinor))
  }
  const actual =
    amounts.size === 1 && active.every((r) => r.currency === plan.currency && /^\d{1,16}$/.test(r.amountMinor))
      ? (amounts.get(plan.currency) ?? null)
      : null
  const variance = allocated !== null && actual !== null ? actual - allocated : null
  return {
    active,
    draft,
    capacity,
    used,
    left,
    estimated,
    allocated,
    actual,
    amounts,
    variance,
    status,
    corrected,
    sequence: history.length + 1,
  }
}

export function startRealization(o: WorkOrder, estimateId: string, date: string): CostDraft | undefined {
  const plan = approvedEstimate(o, estimateId)
  if (!plan || o.status === 'canceled' || o.status === 'draft') return
  const s = realization(o, plan)
  if (s.draft) return s.draft
  if (s.left <= 0n || s.estimated === null) return
  // A reference can archive an intent without consuming a planned quantity.
  // Never reuse its ID if the merchant later documents an independent expense.
  const links = o.costing?.audit.filter(h=>h.consumption?.estimateId===plan.id).length ?? 0
  const key = 'actual-' + plan.id + '-' + s.sequence + (links ? '-ref-' + links : '')
  const id = key.length <= 80 ? key : crypto.randomUUID()
  return {
    id,
    actual: true,
    estimateId,
    allocation: s.sequence,
    date,
    due: date,
    category: plan.category,
    serviceFee: plan.serviceFee,
    source: plan.source,
    description: plan.description,
    // The quoted reference remains on the estimate. A later installment
    // must not silently reuse an earlier document as evidence of another cost.
    reference: s.used === 0n ? plan.reference : '',
    currency: plan.currency,
    quantity: quantityLabel(s.left),
    unit: plan.unit,
    productId: plan.productId,
    inboundId: plan.inboundId,
    ...(plan.jobServiceId?{jobServiceId:plan.jobServiceId}:{}),
    employeeId: plan.employeeId,
    supplierId: plan.supplierId,
  }
}

// Called for draft, edit and posting. The client never chooses free capacity.
// An existing bill (one indivisible expense), or a change of time vs material
// units, consumes the remaining planned portion explicitly shown in the form.
export function assignEstimate(o: WorkOrder, input: CostDraft, row: ServiceCost) {
  const old = o.costing?.rows.find((r) => r.id === row.id)
  if (old && (old.estimateId !== input.estimateId || old.allocation !== input.allocation)) return false
  if (input.estimateId === undefined) return input.allocation === undefined
  const plan = approvedEstimate(o, input.estimateId)
  if (
    !plan ||
    !row.actual ||
    row.id === plan.id ||
    row.orderId !== plan.orderId ||
    !Number.isSafeInteger(input.allocation)
  )
    return false
  // Retry a committed intent against its frozen share, even while a later
  // portion is being drafted. The caller still compares every original term.
  if (old?.state === 'posted') {
    if (
      !old.plannedQuantity ||
      !units(old.plannedQuantity) ||
      old.source !== row.source ||
      old.quantity !== row.quantity
    )
      return false
    row.estimateId = plan.id
    row.allocation = old.allocation
    row.plannedQuantity = old.plannedQuantity
    return true
  }
  const others = linked(o, plan.id).filter((r) => r.id !== row.id)
  if (others.some((r) => r.state === 'draft') || (!old && input.allocation !== others.length + 1)) return false
  const available =
    units(plan.quantity) -
    others.reduce((total, r) => total + (r.state === 'posted' ? units(r.plannedQuantity ?? '') : 0n), 0n)
  const used = wholeAllocation(plan.source, row.source) ? available : units(row.quantity)
  if (used <= 0n || used > available) return false
  row.estimateId = plan.id
  row.allocation = input.allocation
  row.plannedQuantity = quantityLabel(used)
  return true
}

export function validAllocations(o: WorkOrder) {
  const used = new Map<string, bigint>()
  const slots = new Map<string, number>()
  const drafts = new Set<string>()
  for (const r of o.costing?.rows ?? []) {
    if (r.estimateId === undefined) {
      if (r.allocation !== undefined || r.plannedQuantity !== undefined) return false
      continue
    }
    const plan = approvedEstimate(o, r.estimateId)
    if (!r.actual || !plan || !r.plannedQuantity || !units(r.plannedQuantity) || !units(r.quantity)) return false
    const index = (slots.get(plan.id) ?? 0) + 1
    if (
      r.allocation !== index ||
      (!wholeAllocation(plan.source, r.source) && units(r.quantity) !== units(r.plannedQuantity))
    )
      return false
    slots.set(plan.id, index)
    if (r.state === 'discarded' || r.state === 'reversed') continue
    if (drafts.has(plan.id)) return false
    if (r.state === 'draft') drafts.add(plan.id)
    const allocated = (used.get(plan.id) ?? 0n) + units(r.plannedQuantity)
    if (allocated > units(plan.quantity)) return false
    used.set(plan.id, allocated)
  }
  return true
}
