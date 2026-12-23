import { isValidIso } from './dates'
import { fromNumber } from './accounting/money'
import { saleBreakdown } from './sale-pricing'
import type { AppData, CurrencyCode, MaterialRole, PartUse, SaleItem, WorkOrder, WorkOrderLine } from './types'

const safe = (v: string, length = 400) => typeof v === 'string' && v.length <= length
const id = (v: string) => safe(v, 100) && !!v.trim()
const positive = (v: number) => Number.isSafeInteger(v) && v > 0

export function validRoles(roles: MaterialRole[]) {
  return (
    Array.isArray(roles) &&
    roles.every(
      (r) =>
        r &&
        id(r.id) &&
        safe(r.label, 120) &&
        r.label.trim() &&
        positive(r.qty) &&
        typeof r.required === 'boolean' &&
        safe(r.compatibility, 300),
    ) &&
    new Set(roles.map((r) => r.id)).size === roles.length
  )
}

export const allocationIdentity = (u?: PartUse) =>
  u && [
    u.id,
    u.unit,
    u.mode,
    u.mode === 'extra' ? null : u.forService,
    u.mode === 'extra' ? null : u.roleId,
    ...(u.mode === 'extra' && u.gift ? ['gift'] : []),
  ]

export function roleUnits(lines: WorkOrderLine[], service: WorkOrderLine, role: MaterialRole) {
  const matches = lines.filter(
    (i) => i.use && i.use.mode !== 'extra' && i.use.forService === service.serviceId && i.use.roleId === role.id,
  )
  const provided = service.task?.provided.filter((i) => i.roleId === role.id) ?? []
  return [...matches, ...provided].reduce((n, i) => n + i.qty, 0)
}

// The same SKU can cover distinct jobs or extra retail units. Each allocation is
// commercial evidence. Only one physical total per SKU reaches the stock engine.
export function physicalLines<T extends { productId?: string; qty: number }>(items: readonly T[]) {
  const byProduct = new Map<string, T>()
  for (const i of items) {
    if (!i.productId) continue
    const old = byProduct.get(i.productId)
    byProduct.set(i.productId, old ? { ...old, qty: old.qty + i.qty } : i)
  }
  return [...byProduct.values()] as (T & { productId: string })[]
}

export function validPurposes(items: WorkOrderLine[], approval: boolean, currency?: CurrencyCode) {
  if (!Array.isArray(items) || items.some((i) => !i)) return false
  if (!items.some((i) => i.task !== undefined || i.use !== undefined)) return true
  const keys = new Set<string>(),
    ids = new Set<string>()
  const add = (v: string) => id(v) && !ids.has(v) && !!ids.add(v)
  for (const i of items) {
    if (!!i.productId === !!i.serviceId || !positive(i.qty)) return false
    if (i.serviceId) {
      if (i.use !== undefined || keys.has('s:' + i.serviceId)) return false
      keys.add('s:' + i.serviceId)
      const t = i.task
      if (t === undefined) continue
      if (
        !t ||
        !validRoles(t.roles) ||
        !Array.isArray(t.provided) ||
        (t.employeeId !== undefined && !id(t.employeeId)) ||
        (t.finish !== undefined && !isValidIso(t.finish)) ||
        (t.minutes !== undefined && !positive(t.minutes)) ||
        [t.notes, t.work, t.requirements].some((s) => s !== undefined && !safe(s, 1000)) ||
        t.provided.some(
          (p) =>
            !p ||
            !add(p.id) ||
            !safe(p.name, 200) ||
            !p.name.trim() ||
            !positive(p.qty) ||
            (p.roleId !== undefined && !t.roles.some((r) => r.id === p.roleId)),
        )
      )
        return false
    } else {
      if (i.task !== undefined) return false
      const u = i.use
      if (u !== undefined) {
        if (!u || !add(u.id) || !safe(u.unit, 100) || !['included', 'billed', 'free', 'extra'].includes(u.mode))
          return false
        if (
          'gift' in u &&
          (u.mode !== 'extra' || u.gift !== true || (currency && saleBreakdown([i], currency)?.total !== 0))
        )
          return false
        if (u.mode !== 'extra') {
          const parent = items.find((v) => v.serviceId && v.serviceId === u.forService)
          if (!parent || (u.roleId !== undefined && !parent.task?.roles.some((r) => r.id === u.roleId)))
            return false
          if (u.mode !== 'billed' && (i.price !== 0 || !!i.discount)) return false
          if (u.mode === 'billed' && !(i.price > 0)) return false
        } else if ('forService' in u || 'roleId' in u) return false
      }
      const key = JSON.stringify([
        i.productId,
        u && u.mode !== 'extra' ? u.forService : null,
        u && u.mode !== 'extra' ? u.roleId : null,
      ])
      if (keys.has(key)) return false
      keys.add(key)
    }
  }
  for (const s of items)
    if (s.task && approval && s.task.roles.some((r) => r.required && roleUnits(items, s, r) < r.qty)) return false
  return physicalLines(items).every(
    (l) =>
      positive(l.qty) &&
      (items.filter((i) => i.productId === l.productId).length === 1 ||
        items.filter((i) => i.productId === l.productId).every((i) => !!i.use && i.use.unit === l.use?.unit)),
  )
}

export function validBuilder(d: AppData, o: WorkOrder) {
  if (!validPurposes(o.items, o.status !== 'draft' && o.status !== 'canceled', o.currency)) return false
  if (o.costing && !Array.isArray(o.costing.rows)) return false
  for (const r of o.costing?.rows ?? []) {
    if (
      r?.jobServiceId !== undefined &&
      r.state !== 'discarded' &&
      !o.items.some((i) => i.serviceId && i.serviceId === r.jobServiceId)
    )
      return false
    if (
      r?.warrantyLine !== undefined &&
      (!positive(Number(r.quantity)) ||
        !o.noCharge ||
        r.source !== 'stock' ||
        !r.actual ||
        !o.items.some((i) => i.use?.id === r.warrantyLine && i.productId === r.productId))
    )
      return false
  }
  if (o.noCharge && o.items.some((i) => i.productId && pendingWarranty(o, i) < 0)) return false
  if (
    o.noCharge !== undefined &&
    (!safe(o.noCharge) ||
      !o.noCharge.trim() ||
      o.total !== 0 ||
      o.saleId ||
      o.advances?.length ||
      !o.items.some((i) => i.serviceId) ||
      o.items.some((i) => i.productId && (!i.use || i.use.mode === 'extra' || i.use.mode === 'billed')))
  )
    return false
  if (
    o.progressLog !== undefined &&
    (!Array.isArray(o.progressLog) ||
      o.progressLog.some(
        (a) =>
          !a ||
          !a.actor ||
          !Number.isFinite(Date.parse(a.at)) ||
          !positive(a.completed) ||
          !o.items.some((i) => i.serviceId === a.serviceId && a.completed <= i.qty),
      ))
  )
    return false
  if (
    o.amendments !== undefined &&
    (!Array.isArray(o.amendments) ||
      o.amendments.some(
        (a) =>
          !a ||
          !a.actor ||
          !a.reason ||
          !Number.isFinite(Date.parse(a.at)) ||
          !a.prior ||
          a.prior.currency !== o.currency ||
          a.prior.customerId !== o.customerId ||
          !validPurposes(a.prior.items, true, a.prior.currency) ||
          saleBreakdown(a.prior.items, o.currency)?.total !== a.prior.total ||
          (a.estimate &&
            (a.estimate.orgId !== d.ledger.orgId ||
              a.estimate.orderId !== o.id ||
              a.estimate.environment !== o.environment)),
      ))
  )
    return false
  return true
}

export function canAmend(o: WorkOrder) {
  return ['approved', 'in_progress', 'completed'].includes(o.status) && !o.saleId && !o.noCharge && !o.delivered
}
export function progressOf(o: WorkOrder, serviceId: string) {
  return (
    o.progressLog
      ?.slice()
      .reverse()
      .find((x) => x.serviceId === serviceId)?.completed ?? 0
  )
}
export function pendingWarranty(o: WorkOrder, item: WorkOrderLine) {
  return (
    item.qty -
    (o.costing?.rows ?? [])
      .filter((r) => r.warrantyLine === item.use?.id && r.state === 'posted')
      .reduce((s, r) => s + Number(r.quantity), 0)
  )
}

// Do not infer a relationship on an older quote. All categories are net of
// their own line discount, regardless of whether the customer has paid.
export function commercialTotals(items: WorkOrderLine[], currency: CurrencyCode) {
  const breakdown = saleBreakdown(items, currency)
  if (!breakdown) return null
  const sums = { services: 0n, materials: 0n, extras: 0n, legacy: 0n, discount: 0n }
  for (const [index, line] of items.entries()) {
    const k = line.serviceId
      ? 'services'
      : !line.use
        ? 'legacy'
        : line.use.mode === 'extra'
          ? 'extras'
          : 'materials'
    sums[k] += breakdown.subtotals[index]
    sums.discount += fromNumber(line.discount ?? 0, currency)!
  }
  return sums
}
export function sameUse(a: SaleItem | WorkOrderLine, b: SaleItem | WorkOrderLine) {
  return JSON.stringify(allocationIdentity(a.use)) === JSON.stringify(allocationIdentity(b.use))
}

// Prorate only inside a SKU using cumulative minor units so the shares always
// reconcile to the single posted cost. This never prices a missing source.
export function allocationCosts(
  items: WorkOrderLine[],
  basis: { productId: string; qty: number; amount: bigint | null }[],
) {
  const out = new Map<WorkOrderLine, bigint>()
  for (const entry of basis) {
    const group = items.filter((i) => i.productId === entry.productId)
    if (
      entry.amount === null ||
      !positive(entry.qty) ||
      group.some((i) => !positive(i.qty)) ||
      group.reduce((s, l) => s + l.qty, 0) !== entry.qty
    )
      continue
    const q = BigInt(entry.qty)
    let n = 0n,
      used = 0n
    for (const item of group) {
      n += BigInt(item.qty)
      const cumulative = (n * entry.amount + q / 2n) / q
      out.set(item, cumulative - used)
      used = cumulative
    }
  }
  return out
}
