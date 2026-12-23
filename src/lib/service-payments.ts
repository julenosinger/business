import { documentedFee, isServiceFee, serviceFees } from './service-fees'
import { can } from './accounting/auth'
import { autoPost } from './accounting/autopost'
import { isDateClosed, type Ctx } from './accounting/engine'
import { fromNumber, toDisplayNumber } from './accounting/money'
import { activeJournal, activeObligations, journalNet, settlementCapacity } from './accounting/obligations'
import { accountOutstandingMinor } from './account-balances'
import { businessDate } from './business-date'
import { isValidIso } from './dates'
import { getNetwork } from './network'
import type { ServiceCost, CostError } from './service-costs'
import type { AppData, Account, WorkOrder, AdminMethod } from './types'

const one = <T>(rows: T[]) => (rows.length === 1 ? rows[0] : undefined)
// Only posted cash legs count as administrative cash. An applied advance has its own earlier cash leg.
export function payments(d: AppData, a: Account) {
  if (!a.currency || a.canceledAt) return null
  const open = accountOutstandingMinor(a)
  if (open === null || open < 0n || (open === 0n) !== (a.status === 'paid')) return null
  let admin = 0n,
    external = 0n
  const ids = new Set<string>()
  const operations = new Set<string>()
  for (const s of a.settlements ?? []) {
    if (ids.has(s.id)) return null
    ids.add(s.id)
    if (a.kind === 'payable' && s.operationId) {
      if (operations.has(s.operationId)) return null
      operations.add(s.operationId)
      if (
        s.administrative &&
        (s.administrative.date !== s.date ||
          !methods.includes(s.administrative.method) ||
          s.administrative.amountMinor !== String(fromNumber(s.amount, a.currency)) ||
          !s.administrative.reference)
      )
        return null
    }
    if (s.advanceId) {
      if (a.kind !== 'receivable') return null
      continue
    }
    const event = one(
      d.ledger.events.filter(
        (e) =>
          e.orgId === d.ledger.orgId &&
          e.payload.accountId === a.id &&
          e.payload.settlementId === s.id &&
          e.environment === a.environment &&
          e.currency === a.currency &&
          e.type === (a.kind === 'payable' ? 'payable.settled' : 'receivable.settled') &&
          activeJournal(d.ledger, e),
      ),
    )
    const j = event && activeJournal(d.ledger, event)
    const v = fromNumber(s.amount, a.currency)
    if (!j || !event || v === null || v <= 0n || event.amountMinor !== String(v) || event.accountingDate !== s.date)
      return null
    if (s.treasuryTx || s.rail || s.verified) {
      if (!s.treasuryTx || !s.verified || event.payload.txRef !== s.treasuryTx || event.payload.settleIn === 'cash')
        return null
      external += v
    } else {
      const cash = one(
        d.entries.filter(
          (x) =>
            x.id === j.links.cashEntryId &&
            x.sourceId === a.id &&
            x.settlementId === s.id &&
            x.environment === a.environment &&
            x.currency === a.currency,
        ),
      )
      if (
        !cash ||
        (a.kind === 'payable' &&
          s.operationId &&
          (cash.date !== s.date ||
            event.payload.settleIn !== 'cash' ||
            event.payload.cashEntryId !== cash.id ||
            cash.sourceKind !== 'account')) ||
        cash.type !== (a.kind === 'payable' ? 'out' : 'in') ||
        fromNumber(cash.amount, a.currency) !== v ||
        journalNet(d.ledger, j, 'cash') !== (a.kind === 'payable' ? -v : v)
      )
        return null
      admin += v
    }
  }
  return { admin, external, open }
}
export function expenseStatus(d: AppData, o: WorkOrder, r: ServiceCost) {
  if (!r.accountId || (o.costing?.orgId && o.costing.orgId !== d.ledger.orgId)) return null
  const bill = one(
    d.accounts.filter(
      (a) =>
        a.id === r.accountId &&
        a.kind === 'payable' &&
        a.source === 'manual' &&
        a.environment === o.environment &&
        a.currency === r.currency &&
        String(fromNumber(a.amount, r.currency)) === r.amountMinor,
    ),
  )
  if (!bill) return null
  const obligation = one(activeObligations(d.ledger, bill.id))
  if (
    !obligation ||
    obligation.event.type !== 'payable.created' ||
    obligation.event.orgId !== d.ledger.orgId ||
    (r.source === 'expense' &&
      (obligation.event.payload.serviceCostId !== r.id ||
        obligation.event.payload.workOrderId !== o.id ||
        obligation.event.payload.reference !== r.reference)) ||
    obligation.event.id !== r.eventId ||
    obligation.entry.id !== r.journalId ||
    obligation.event.currency !== r.currency ||
    obligation.event.environment !== o.environment ||
    String(obligation.amount) !== r.amountMinor
  )
    return null
  if (
    r.source === 'expense' &&
    (r.serviceFee !== undefined ||
      bill.serviceFee !== undefined ||
      obligation.event.payload.serviceFee !== undefined ||
      obligation.entry.links.serviceFee !== undefined)
  ) {
    const k = r.serviceFee
    if (
      !isServiceFee(k) ||
      r.category !== 'fee' ||
      !documentedFee(k, r.reference, r.directTax) ||
      bill.serviceFee !== k ||
      bill.category !== serviceFees[k].category ||
      obligation.event.payload.category !== bill.category ||
      obligation.event.payload.serviceFee !== k ||
      obligation.event.payload.directTax !== r.directTax ||
      obligation.event.payload.costCategory !== 'fee' ||
      obligation.entry.links.serviceFee !== k ||
      journalNet(d.ledger, obligation.entry, serviceFees[k].account) !== obligation.amount
    )
      return null
  }
  const result = payments(d, bill)
  if (!result || settlementCapacity(d.ledger, { ...obligation.event, type: 'payable.settled' }) !== result.open)
    return null
  return result
}

export const methods: AdminMethod[] = ['pix', 'dinheiro', 'cartao', 'transfer']
export interface ExpenseInstruction {
  operationId: string
  expectedOpen: string
  date: string
  method?: AdminMethod
  reference?: string
}
export type CashLeg = (d: AppData, id: string, amount: number, date: string) => AppData

// Build the two legs on an isolated next state. Callers commit only the fully reconciled state.
export function payExpense(
  d: AppData,
  row: ServiceCost,
  ctx: Ctx,
  amount: number,
  leg: CashLeg,
  instruction?: ExpenseInstruction,
): AppData | CostError {
  const o = one(d.workOrders.filter((w) => w.id === row.orderId && w.environment === getNetwork()))
  if (
    !o ||
    !row.accountId ||
    row.state !== 'posted' ||
    !['bill', 'expense'].includes(row.source) ||
    ctx.actor.kind !== 'user' ||
    !ctx.actor.id.trim() ||
    !can(ctx.actor.role, 'account.settle') ||
    !can(ctx.actor.role, 'entry.post')
  )
    return 'access'
  const account = one(d.accounts.filter((a) => a.id === row.accountId))
  const proof = expenseStatus(d, o, row)
  if (!account || !proof || account.treasuryTx || account.supplierCredit) return 'ledger'
  const value = fromNumber(amount, row.currency)
  if (value === null || value <= 0n || toDisplayNumber(value, row.currency) !== amount) return 'payment'
  const day = businessDate(ctx.now, d.settings.accountingTimeZone)
  const history = account.settlements ?? []
  const {
    date = day,
    method,
    operationId = 'expense-' + row.id + '-' + (history.length + 1),
    expectedOpen = String(proof.open),
  } = instruction ?? {}
  const reference = instruction?.reference?.trim() || operationId
  if (
    !/^[a-zA-Z0-9_-]{6,128}$/.test(operationId) ||
    reference.length > 160 ||
    (method !== undefined && !methods.includes(method))
  )
    return 'payment'
  const exists = history.find((s) => s.operationId === operationId)
  if (exists)
    return exists.amount === amount &&
      exists.date === date &&
      exists.administrative?.method === method &&
      (!method || exists.administrative?.reference === reference)
      ? d
      : 'duplicate'
  if (
    d.accounts.some((a) => a.settlements?.some((s) => s.operationId === operationId)) ||
    d.workOrders.some((w) => w.advances?.some((a) => a.operationId === operationId))
  )
    return 'duplicate'
  if (expectedOpen !== String(proof.open)) return 'stale'
  if (value > proof.open) return 'payment'
  if (!isValidIso(date) || date < row.date || date > day || history.some((s) => s.date > date)) return 'dates'
  if (isDateClosed(d.ledger, date, o.environment)) return 'period'
  const candidate = leg(d, account.id, amount, date)
  const updated = one(candidate.accounts.filter((a) => a.id === account.id))
  const settlement = updated?.settlements?.[history.length]
  const cash = candidate.entries[0]
  if (
    !settlement ||
    !updated ||
    candidate === d ||
    updated.settlements!.length !== history.length + 1 ||
    cash?.settlementId !== settlement.id ||
    cash.sourceId !== account.id ||
    cash.amount !== amount ||
    cash.date !== date ||
    settlement.verified ||
    settlement.treasuryTx ||
    settlement.rail
  )
    return 'ledger'
  const marked = {
    ...settlement,
    operationId,
    recordedAt: ctx.now,
    ...(method ? { administrative: { date, method, amountMinor: String(value), reference } } : {}),
  }
  const next = autoPost(
    d,
    {
      ...candidate,
      accounts: candidate.accounts.map((a) => (a !== updated ? a : { ...a, settlements: [...history, marked] })),
    },
    { today: day, actorId: ctx.actor.id, now: ctx.now },
  )
  const check = expenseStatus(next, o, row)
  if (
    !check ||
    check.admin !== proof.admin + value ||
    check.open !== proof.open - value ||
    check.external !== proof.external
  )
    return 'ledger'
  return next
}
