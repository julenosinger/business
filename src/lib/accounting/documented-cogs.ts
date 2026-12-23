import {physicalLines} from '../order-builder'
import type { AppData, CurrencyCode, SaleItem } from '../types'
import { costInCurrency } from '../inventory-currency'
import { can } from './auth'
import { fromNumber, isCurrency, merchandiseValue, parseRate } from './money'
import { activeJournal, journalNet } from './obligations'
import { isDateClosed, postEvent, withAudit, type Ctx } from './engine'

export interface CostEvidence {
  productId: string
  quantity: number
  unitCost: string
  currency: CurrencyCode
  document: string
}
export interface CostReview {
  saleId: string
  accountingDate: string
  reason: string
  evidence: CostEvidence[]
}
export function documentSaleCosts(
  d: AppData,
  review: CostReview,
  ctx: Ctx,
): { data: AppData; entryId: string } | undefined {
  const sale = d.sales.find((s) => s.id === review.saleId && s.environment === 'mainnet')
  if (
    !sale ||
    !isCurrency(sale.currency) ||
    sale.canceledAt ||
    ctx.actor.kind !== 'user' ||
    !ctx.actor.id.trim() ||
    !can(ctx.actor.role, 'entry.post') ||
    !can(ctx.actor.role, 'reconciliation.review') ||
    review.reason.trim().length < 3 ||
    review.reason.length > 1000 ||
    review.accountingDate !== sale.date
  )
    return
  const key = 'sale:' + sale.id + ':documented-cogs'
  const existing = d.ledger.events.find((e) => e.idempotencyKey === key && e.environment === sale.environment)
  const evidence = JSON.stringify(review.evidence)
  if (sale.cogsZeroReview) {
    const r = sale.cogsZeroReview
    if (
      r.key === key &&
      r.reason === review.reason.trim() &&
      r.evidence === evidence &&
      sale.cogs === 0 &&
      !existing
    )
      return { data: d, entryId: r.key }
    return
  }
  if (existing) {
    const entry = activeJournal(d.ledger, existing)
    if (
      entry &&
      sale.cogsRecoveryId === entry.id &&
      existing.payload.evidence === evidence &&
      existing.payload.reason === review.reason.trim()
    )
      return { data: d, entryId: entry.id }
    return
  }
  const origin = d.ledger.events.filter(
    (e) =>
      e.type === 'sale.recorded' &&
      e.source.recordId === sale.id &&
      e.environment === sale.environment &&
      activeJournal(d.ledger, e),
  )
  const original = origin.length === 1 ? activeJournal(d.ledger, origin[0]) : undefined
  if (
    !original ||
    !origin[0].payload.cogsPending ||
    original.currency !== sale.currency ||
    journalNet(d.ledger, original, 'cogs') !== 0n ||
    journalNet(d.ledger, original, 'inventory') !== 0n ||
    sale.cogsStatus !== 'pending_review' ||
    isDateClosed(d.ledger, sale.date, 'mainnet') ||
    d.returns.some(
      (r) =>
        (r.saleId === sale.id ||
          d.shipments.some(
            (sh) => sh.id === r.shipmentId && sh.orderRef?.kind === 'sale' && sh.orderRef.id === sale.id,
          )) &&
        !['rejected', 'cancelled'].includes(r.status),
    )
  )
    return
  const rows = sale.items.filter(i=>i.costPending)
  const pending = sale.workOrderId && rows.every(i=>i.use && i.productId) ? physicalLines(rows) : rows
  if (
    !pending.length ||
    pending.length !== review.evidence.length ||
    new Set(review.evidence.map((row) => row.productId)).size !== pending.length
  )
    return
  const items: SaleItem[] = []
  for (const item of sale.items) {
    if (!item.costPending) {
      items.push(item)
      continue
    }
    const row = review.evidence.find((e) => e.productId === item.productId && e.quantity === pending.find(r=>r.productId===item.productId)?.qty)
    const product = d.products.find((p) => p.id === item.productId && p.environment === sale.environment)
    if (
      !row ||
      !product ||
      !isCurrency(row.currency) ||
      row.document.trim().length < 3 ||
      row.document.length > 1000 ||
      !/^\d{1,15}(?:\.\d{1,12})?$/.test(row.unitCost)
    )
      return
    const cost = Number(row.unitCost)
    const source = parseRate(row.unitCost),
      represented = parseRate(String(cost))
    if (cost !== 0 && (!source || !represented || source.num * represented.den !== represented.num * source.den))
      return
    const converted = costInCurrency(d, { ...product, cost, costCurrency: row.currency }, sale.currency, sale.date)
    if (!converted) return
    items.push({ ...item, costPending: undefined, cost: converted.unit, costFxId: converted.fxId })
  }
  const cogs = merchandiseValue(
    items.map((i) => ({ quantity: i.qty, unitValue: i.cost })),
    sale.currency,
    true,
  )
  const minor = cogs === null ? null : fromNumber(cogs, sale.currency)
  if (cogs === null || minor === null || minor < 0n) return
  const fxEvidence = JSON.stringify(
    items.flatMap((i) => (i.costFxId ? d.ledger.fxRates.filter((r) => r.id === i.costFxId) : [])),
  )
  if (minor === 0n) {
    const proof = {
      key,
      reason: review.reason.trim(),
      evidence,
      originalEntry: original.id,
      reviewer: ctx.actor.id,
      at: ctx.now,
      fxEvidence,
    }
    const ledger = withAudit(d.ledger, ctx, 'record.classified', key + ' · ' + proof.reason, {
      entryId: original.id,
    })
    return {
      entryId: key,
      data: {
        ...d,
        ledger,
        sales: d.sales.map((s) =>
          s.id === sale.id ? { ...s, items, cogs, cogsZeroReview: proof, cogsStatus: undefined } : s,
        ),
      },
    }
  }
  const posted = postEvent(
    d.ledger,
    {
      orgId: d.ledger.orgId,
      environment: 'mainnet',
      currency: sale.currency,
      type: 'adjustment',
      confirmation: 'confirmed',
      accountingDate: sale.date,
      occurredAt: ctx.now,
      idempotencyKey: key,
      source: { module: 'adjustment', recordId: sale.id },
      amountMinor: minor.toString(),
      payload: {
        debit: 'cogs',
        credit: 'inventory',
        reason: review.reason.trim(),
        evidence,
        originalEntry: original.id,
        saleId: sale.id,
        reviewer: ctx.actor.id,
        fxEvidence,
      },
    },
    ctx,
  )
  if (!posted.ok || posted.duplicate || posted.status !== 'posted' || !posted.entryId) return
  const recovered = { ...sale, items, cogs, cogsRecoveryId: posted.entryId, cogsStatus: undefined }
  return {
    entryId: posted.entryId,
    data: { ...d, ledger: posted.ledger, sales: d.sales.map((s) => (s.id === sale.id ? recovered : s)) },
  }
}
