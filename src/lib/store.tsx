import { payExpense, type ExpenseInstruction, type CashLeg } from './service-payments'
import { applyCost, linkedCost, planPatch, usedAccount, validDates, type CostRequest, type CostError } from './service-costs'
import { documentSaleCosts, type CostReview } from './accounting/documented-cogs'
import { reverseDocumentedCogs } from './accounting/engine'
import { accountHasSupplierCredit, applySupplierCredit, registerSupplierCredit, reverseAppliedSupplierCredit, updateSupplierRefund, type SupplierRefundAction } from './supplier-credit'
import { decidePurchaseDiscrepancy, type PurchaseDiscrepancyStatus } from './purchase-discrepancy'
import { purchaseMoneyLine, unpackPurchase, type PurchasePackaging } from './purchase-packaging'
import { adjustWeightStock, weightInGrams } from './quantity'
import { supplierPaymentPending, evidenceUsedElsewhere, supplierRecipients } from './supplier-payment'
import { recoverSupplierFunding, documentSeparatePayment } from './accounting/supplier-funding'
import { checkoutTerms, postApplications, reviewStandalone, type ReceiptRequest, type ReviewRequest } from './service-billing'
import { applyReceipt, type ReceiptIntent, type ReceiptResult } from './admin-receipts'
import type { OrderTerms } from './types'
import { activeJournal as billingJournal } from './accounting/obligations'
import { pendingPayroll, salaryPosting, type PayrollReview } from './payroll-review'
import { isValidIso } from './dates'
import { recoverPayroll, type PayrollAction } from './accounting/payroll-recovery'
import { sameAddress, salaryAuthorization, gatewaySalary, payrollMonth, attributable } from './payroll-payment'
import { bookBurnFee, readFeeReceipts, type FeeReceipts } from './accounting/gateway-burn-fee'
import { bookArcGas, type GasSource } from './accounting/arc-fee'
import { ownDestination } from './treasury-selectors'
import { validProfileId } from './ai-storage'
import { finishSpendLedger } from './accounting/verified-spend'
import { treasuryEvent as verifiedTreasuryEvent } from './accounting/adapters'
import { postEvent as postVerifiedEvent } from './accounting/engine'
import { applyTagPolicy, recoverOperation, type RecoveryAction } from './accounting/operational-recovery'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  CAT_PAYROLL,
  CAT_PURCHASE,
  CAT_SALES,
  type Account,
  type AccountEnvironment,
  type AppData,
  type Contact,
  type Employee,
  type Entry,
  type Environment,
  type PayMethod,
  type PaymentRequest,
  type PaymentIntent,
  type PaymentIntentState,
  type PaymentAttempt,
  type PaymentReservation,
  type Product,
  type SupplierCostTable,
  type Sale,
  type SaleItem,
  type SaleItemReference,
  type CatalogService,
  type Appointment,
  type AppointmentInput,
  type WorkOrder,
  type WorkOrderInput,
  type WorkOrderStatus,
  type Settings,
  type IncidentFollowUp,
  type IncidentReason,
  type ShipmentDocumentType,
  type ShipmentStatus,
  type TreasuryOp,
  type CurrencyCode,
} from './types'
import { businessDate, deviceTimeZone, setBusinessZone } from './business-date'
import { addDays, setCurrency, today } from './format'
import { advanceOrder, finalizedPrices, orderItemKey, validFiles } from './work-orders'
import { appointmentTime } from './appointments'
import { addAcquisition, costInCurrency } from './inventory-currency'
import { tierValidationError } from './supplier-costs'
import { validateProduct, IMMUTABLE_PRODUCT_FIELDS, type ProductErrorCode } from './product'
import { accountOutstanding, accountOutstandingMinor, accountPaidAmount } from './account-balances'
import { migrateIncidentResolutions, updateIncidentFollowUp } from './control-tower'
import * as logistics from './logistics'
import * as fulfillment from './fulfillment'
import * as receiving from './receiving'
import * as carriers from './carriers'
import * as freight from './freight'
import {addExact,capital,exact,freightBill,invoiceFreight,issueLanded,prepareFreight,type FreightInput} from './trade-freight'
import {postTrade,payFreight} from './freight-posting'
import * as international from './international'
import * as returns from './returns'
import { buildDemoData } from './demo'
import { emptyLedger, normalizeLedger, setAdapterFlag, closePeriod, reopenPeriod, setPeriodReview, isDateClosed, withAudit, type AdapterFlagName, type Ctx, type OpResult } from './accounting/engine'
import { repairSale } from './accounting/sale-repair'
import { autoPost } from './accounting/autopost'
import * as chartOps from './accounting/chart-ops'
import * as reviewOps from './accounting/reviews'
import { confirmFee, registerFee, type FeeInput } from './accounting/engine'
import { planPurchaseReconciliation, applyPurchaseReconciliation } from './accounting/purchase-reconcile'
import { planReconciliation, applyReconciliation } from './accounting/reconcile-missing'
import { reconcileTreasuryOp, allocationMinor, planAllocationMinor } from './settlement-service'
import {canAmend, physicalLines, validBuilder, validRoles, validPurposes} from './order-builder'
import { captureStockQuote } from './service-stock'
import {can as hasPermission} from './accounting/auth'
import {advanceTotal, billing as orderBalance} from './service-billing'
import { quoteRevisions, snapshot } from './quotation'
import { exactAmount, saleTotal } from './sale-pricing'
import { merchandiseValue, fromNumber, toDisplayNumber, EXPONENT, parseRate, parseMinor } from './accounting/money'
import { canCancel, canClassifyEnvironment, inFlightIntentEnv } from './treasury-selectors'
import { addContactTransition, addEmployeeTransition, updateContactTransition, updateEmployeeTransition, type SaveCode } from './save-transitions'
import { gatewayChainEnv, gatewayChainIdOf, getNetwork, type NetworkId } from './network'
import { categoryById, isUnsupportedCategory } from './financial-categories'
import { gatewayConfigFor, treasuryRecipientFor, validateBeneficiary, resolveInstitutionalGatewayContext, settingsIdentityRepository } from './gateway-config'
import {
  authorizeIntentTransition,
  parseMinorUnits,
  parseExactDecimal,
  convertToUsdcMinor,
  scopedIdempotencyKey,
  intentFingerprint,
  normalizeTxHash,
  matchesIntentScope,
  availableForReservation,
  attemptBlocksRetry,
  canReleaseReservation,
  TERMINAL_INTENT_STATES,
  type IntentTransitionContext,
} from './payment-intent'
import type { AccountingStatus, TreasuryOpStatus } from './accounting/settlement'
import type { LedgerState, PostErrorCode } from './accounting/types'
import { syncAdded, syncRemoved, syncUpdated, type SyncCtx } from './accounting/cashbook-sync'
import { verifyDeposit, type DepositReceipt } from './gateway-deposit-proof'
import { recoverOpening } from './accounting/opening-stock'
import { finishReceiptLedger, referencesHash } from './accounting/direct-receipt'
import { requiresGatewayVerification } from './gateway-charge'
import { gatewayDirectDepositor, GATEWAY_DIRECT_IMMUTABLE_FIELDS, verifyGatewayDirectRequest, type GatewayDirectSettleResult } from './gateway-direct'
import { t } from './i18n'

const STORAGE_KEY = 'gbos:v1'

/** Single-flight de verificação de liquidação (por id de operação), para evitar baixas concorrentes. */
const inflight = new Set<string>()

export const uid = (): string => crypto.randomUUID().slice(0, 12)

export const emptySettings = (): Settings => ({
  company: t('Minha Empresa', 'My Company'),
  branch: t('Matriz', 'Headquarters'),
  owner: t('Empreendedor', 'Entrepreneur'),
  // Instalações novas começam em USDC. Quem já escolheu outra moeda mantém a sua (o que está salvo prevalece).
  currency: 'USDC',
  accountingTimeZone: deviceTimeZone(),
  usdcRate: null,
  approvalLimit: null,
})

/** Ator e contexto de lançamento no razão: o proprietário cadastrado nas Configurações (usuário humano). */
function ledgerCtx(d: AppData): SyncCtx {
  return { now: new Date().toISOString(), actor: { id: d.settings.owner.trim() || 'local-user', kind: 'user' }, currency: d.settings.currency }
}

/** Executa a sincronização com o razão sem nunca propagar exceção: o Livro-Caixa tem prioridade. */
export function guardLedger(d: AppData, run: (ctx: SyncCtx) => AppData['ledger']): AppData['ledger'] {
  try {
    return run(ledgerCtx(d))
  } catch {
    return d.ledger
  }
}

export function emptyData(): AppData {
  return {
    services: [],
    appointments: [],
    workOrders: [],
    supplierCostTables: [],
    products: [],
    moves: [],
    contacts: [],
    entries: [],
    accounts: [],
    sales: [],
    employees: [],
    treasuryOps: [],
    requests: [],
    shipments: [],
  carriers: [],
  returns: [],
  purchases: [],
  receipts: [],
  paymentIntents: [],
  paymentAttempts: [],
  paymentReservations: [],
    ledger: emptyLedger(),
    settings: emptySettings(),
  }
}

/**
 * Migração auditável: para contas legadas sem `currency`, infere a moeda a partir do evento de obrigação
 * correspondente no razão (`payable.created`/`receivable.created`), que registrou a moeda na criação.
 * Sem evento, permanece desconhecida (nunca adivinhada); exige resolução do dono na alocação.
 */
function migrateAccountCurrencies(data: AppData): AppData {
  const obligationCurrency = new Map<string, CurrencyCode>()
  for (const e of data.ledger.events) {
    if ((e.type === 'payable.created' || e.type === 'receivable.created') && typeof e.payload.accountId === 'string') {
      obligationCurrency.set(e.payload.accountId, e.currency)
    }
  }
  let changed = false
  const accounts = data.accounts.map((a) => {
    if (a.currency) return a
    const cur = obligationCurrency.get(a.id)
    if (!cur) return a
    changed = true
    return { ...a, currency: cur }
  })
  return changed ? { ...data, accounts } : data
}

/**
 * Migração versionada/idempotente do ambiente financeiro de origem (fase 3.2.4).
 * - Usa `paymentNetwork` (se já preparado) ou a rede de uma operação vinculada; senão `unassigned`.
 * - Nunca atribui Mainnet/Testnet pela rede atualmente selecionada; nunca duplica obrigações.
 * Exportada para testes de migração (pura e idempotente).
 */
export function migrateAccountEnvironments(data: AppData): AppData {
  const opEnv = new Map<string, NetworkId>()
  for (const o of data.treasuryOps) {
    if (!o.accountId) continue
    const env = gatewayChainEnv(o.chain)
    if (env) opEnv.set(o.accountId, env === 'live' ? 'mainnet' : 'testnet')
  }
  let changed = false
  const accounts = data.accounts.map((a) => {
    if (a.environment) return a
    const env: AccountEnvironment = a.paymentNetwork ?? opEnv.get(a.id) ?? 'unassigned'
    changed = true
    return { ...a, environment: env }
  })
  return changed ? { ...data, accounts } : data
}

/**
 * Migração versionada/idempotente do ambiente OPERACIONAL (fase 3.3): produtos, movimentações, vendas,
 * compras, contatos, funcionários, remessas, transportadoras, devoluções e recebimentos.
 * - Vendas herdam o ambiente da obrigação (conta a receber) quando esta foi classificada; senão `unassigned`.
 * - Demais entidades sem evidência confiável ficam `unassigned` (nunca pela rede selecionada).
 * Exportada para testes (pura e idempotente).
 */
export function migrateErpEnvironments(data: AppData): AppData {
  const accountEnv = new Map<string, Environment | undefined>(data.accounts.map((a) => [a.id, a.environment]))
  let changed = false
  const withEnv = <T extends { environment?: Environment }>(rec: T, env: Environment): T => {
    changed = true
    return { ...rec, environment: env }
  }
  const sales = data.sales.map((s) => (s.environment ? s : withEnv(s, (s.accountId ? accountEnv.get(s.accountId) : undefined) ?? 'unassigned')))
  const products = data.products.map((p) => (p.environment ? p : withEnv(p, 'unassigned')))
  const moves = data.moves.map((m) => (m.environment ? m : withEnv(m, 'unassigned')))
  const contacts = data.contacts.map((c) => (c.environment ? c : withEnv(c, 'unassigned')))
  const employees = data.employees.map((e) => (e.environment ? e : withEnv(e, 'unassigned')))
  const purchases = data.purchases.map((p) => (p.environment ? p : withEnv(p, 'unassigned')))
  const shipments = data.shipments.map((s) => (s.environment ? s : withEnv(s, 'unassigned')))
  const carriers = data.carriers.map((c) => (c.environment ? c : withEnv(c, 'unassigned')))
  const returns = data.returns.map((r) => (r.environment ? r : withEnv(r, 'unassigned')))
  const receipts = data.receipts.map((r) => (r.environment ? r : withEnv(r, 'unassigned')))
  const entries = data.entries.map((e) => (e.environment ? e : withEnv(e, 'unassigned')))
  return changed ? { ...data, sales, products, moves, contacts, employees, purchases, shipments, carriers, returns, receipts, entries } : data
}

/**
 * Recuperação do ambiente de lançamentos legados (fase FIN-01.1): usa o vínculo inequívoco
 * `sourceKind`/`sourceId` para herdar o ambiente da operação de origem (venda/conta/compra).
 * Sem vínculo confiável ou com origem sem ambiente definido, permanece sem ambiente (será marcado
 * `unassigned` na migração ERP seguinte). Idempotente e não destrutiva.
 */
export function migrateEntryEnvironments(data: AppData): AppData {
  const saleEnv = new Map(data.sales.map((s) => [s.id, s.environment]))
  const accountEnv = new Map(data.accounts.map((a) => [a.id, a.environment]))
  const purchaseEnv = new Map(data.purchases.map((p) => [p.id, p.environment]))
  let changed = false
  const entries = data.entries.map((e) => {
    // Preserva registros corretamente classificados (Mainnet/Testnet); reavalia `unassigned` e ausentes.
    if (e.environment && e.environment !== 'unassigned') return e
    const id = e.sourceId ?? ''
    const env = e.sourceKind === 'sale' ? saleEnv.get(id) : e.sourceKind === 'account' ? accountEnv.get(id) : e.sourceKind === 'purchase' ? purchaseEnv.get(id) : undefined
    if (!env || env === 'unassigned') return e
    changed = true
    return { ...e, environment: env }
  })
  return changed ? { ...data, entries } : data
}

/**
 * Migração do ambiente contábil (fase FIN-02): classifica eventos e partidas legados (sem `environment`)
 * a partir de evidências inequívocas — `accountId`/`saleId`/`purchaseId`/`cashEntryId` no payload e
 * `chain` comprovada (`Arc` → Mainnet, `Arc_Testnet` → Testnet). Nunca infere por valor/descrição/data.
 * Idempotente e não destrutiva: eventos ambíguos permanecem sem ambiente (revisão).
 */
export function migrateLedgerEnvironments(data: AppData): AppData {
  const accountEnv = new Map(data.accounts.map((a) => [a.id, a.environment]))
  const saleEnv = new Map(data.sales.map((s) => [s.id, s.environment]))
  const purchaseEnv = new Map(data.purchases.map((p) => [p.id, p.environment]))
  const entryEnv = new Map(data.entries.map((e) => [e.id, e.environment]))

  const infer = (payload: Record<string, unknown> | undefined): Environment | undefined => {
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
    const pick = (env: Environment | undefined): Environment | undefined => (env && env !== 'unassigned' ? env : undefined)
    const byAccount = pick(accountEnv.get(str(payload?.accountId) ?? ''))
    if (byAccount) return byAccount
    const bySale = pick(saleEnv.get(str(payload?.saleId) ?? ''))
    if (bySale) return bySale
    const byPurchase = pick(purchaseEnv.get(str(payload?.purchaseId) ?? ''))
    if (byPurchase) return byPurchase
    const byCash = pick(entryEnv.get(str(payload?.cashEntryId) ?? ''))
    if (byCash) return byCash
    const chain = str(payload?.chain)
    if (chain === 'Arc') return 'mainnet'
    if (chain === 'Arc_Testnet') return 'testnet'
    return undefined
  }

  let changed = false
  const events = data.ledger.events.map((e) => {
    if (e.environment) return e
    const env = infer(e.payload)
    if (!env) return e
    changed = true
    return { ...e, environment: env }
  })
  const journal = data.ledger.journal.map((j) => {
    if (j.environment) return j
    const env = events.find((e) => e.id === j.eventId)?.environment
    if (!env) return j
    changed = true
    return { ...j, environment: env }
  })
  return changed ? { ...data, ledger: { ...data.ledger, events, journal } } : data
}

function cancelReasonText(reason: string): string {
  switch (reason) {
    case 'not_manual':
      return t('Esta obrigação vem de outro módulo e não pode ser cancelada aqui.', 'This obligation comes from another module and cannot be canceled here.')
    case 'settled':
      return t('Obrigação já liquidada: use estorno formal em vez de cancelar.', 'Obligation already settled: use a formal reversal instead of canceling.')
    case 'active_intent':
      return t('Há um pagamento em processamento para esta obrigação.', 'There is a payment in progress for this obligation.')
    default:
      return t('Não foi possível cancelar a obrigação.', 'Could not cancel the obligation.')
  }
}

function classifyReasonText(reason: string): string {
  switch (reason) {
    case 'already_classified':
      return t('Esta obrigação já tem ambiente definido e não pode ser reclassificada aqui.', 'This obligation already has an environment and cannot be reclassified here.')
    case 'settled':
      return t('Obrigação já liquidada não pode ser reclassificada.', 'A settled obligation cannot be reclassified.')
    case 'active_intent':
      return t('Há um pagamento em processamento para esta obrigação.', 'There is a payment in progress for this obligation.')
    case 'conflicting_evidence':
      return t('Há evidência on-chain de outro ambiente para esta obrigação.', 'There is on-chain evidence of another environment for this obligation.')
    default:
      return t('Não foi possível classificar a obrigação.', 'Could not classify the obligation.')
  }
}

/** Mapeia o código de rejeição de gravação para uma mensagem localizada (contatos). */
function contactSaveMessage(code: SaveCode): string {
  switch (code) {
    case 'invalid_document':
      return t('Revise o identificador cadastral.', 'Review the registration identifier.')
    case 'duplicate':
      return t('Já existe um cadastro com este documento/código neste ambiente.', 'A record with this document/code already exists in this environment.')
    case 'not_found':
      return t('Cadastro não encontrado.', 'Record not found.')
    default:
      return t('Este cadastro pertence a outro ambiente.', 'This record belongs to another environment.')
  }
}

/** Mapeia o código de rejeição de gravação para uma mensagem localizada (funcionários). */
function employeeSaveMessage(code: SaveCode): string {
  switch (code) {
    case 'invalid_salary':
      return t('Revise o salário e as casas decimais da moeda.', 'Check the salary and currency precision.')
    case 'invalid_document':
      return t('Revise o identificador cadastral.', 'Review the registration identifier.')
    case 'duplicate':
      return t('Já existe um funcionário com esta matrícula neste ambiente.', 'An employee with this ID already exists in this environment.')
    case 'not_found':
      return t('Funcionário não encontrado.', 'Employee not found.')
    default:
      return t('Este funcionário pertence a outro ambiente.', 'This employee belongs to another environment.')
  }
}

/** Mapeia o código de erro de produto para uma mensagem localizada. */
function productErrorMessage(code: ProductErrorCode): string {
  switch (code) {
    case 'name_required':
      return t('Informe o nome do produto.', 'Enter the product name.')
    case 'cost_invalid':
      return t('Custo médio inválido: informe um valor finito e não negativo.', 'Invalid average cost: enter a finite, non-negative value.')
    case 'price_invalid':
      return t('Preço de venda inválido.', 'Invalid sale price.')
    case 'stock_invalid':
      return t('Quantidade em estoque inválida.', 'Invalid stock quantity.')
    case 'minstock_invalid':
      return t('Estoque mínimo inválido.', 'Invalid minimum stock.')
    case 'maxstock_invalid':
      return t('Estoque máximo inválido.', 'Invalid maximum stock.')
    case 'reorder_invalid':
      return t('Ponto de reposição inválido.', 'Invalid reorder point.')
    case 'wholesale_invalid':
      return t('Preço de atacado inválido.', 'Invalid wholesale price.')
    case 'reference_cost_invalid':
      return t('Custo de referência inválido.', 'Invalid reference cost.')
    case 'purchase_price_invalid':
      return t('Preço de aquisição inválido.', 'Invalid purchase price.')
    case 'non_finite':
      return t('Valor inválido: use um número finito e não negativo.', 'Invalid value: use a finite, non-negative number.')
    case 'barcode_invalid':
      return t('Código de barras inválido: use GTIN/EAN/UPC com 8, 12, 13 ou 14 dígitos.', 'Invalid barcode: use a GTIN/EAN/UPC with 8, 12, 13 or 14 digits.')
    case 'barcode_check':
      return t('Código de barras com dígito verificador inválido.', 'Barcode with an invalid check digit.')
    case 'sku_duplicate':
      return t('Já existe um produto com este SKU neste ambiente.', 'A product with this SKU already exists in this environment.')
    default:
      return t('Produto inválido.', 'Invalid product.')
  }
}

/** Busca um registro operacional (com campo `environment`) por tipo e id. */
function entityRecord(d: AppData, kind: EntityKind, id: string): { environment?: Environment } | undefined {
  switch (kind) {
    case 'product':
      return d.products.find((x) => x.id === id)
    case 'sale':
      return d.sales.find((x) => x.id === id)
    case 'purchase':
      return d.purchases.find((x) => x.id === id)
    case 'contact':
      return d.contacts.find((x) => x.id === id)
    case 'employee':
      return d.employees.find((x) => x.id === id)
    case 'shipment':
      return d.shipments.find((x) => x.id === id)
    case 'carrier':
      return d.carriers.find((x) => x.id === id)
    case 'return':
      return d.returns.find((x) => x.id === id)
    case 'receipt':
      return d.receipts.find((x) => x.id === id)
  }
}

/** Aplica o ambiente a um registro operacional (retorna um novo AppData). */
function setEntityRecord(d: AppData, kind: EntityKind, id: string, environment: NetworkId): AppData {
  switch (kind) {
    case 'product':
      return { ...d, products: d.products.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'sale':
      return { ...d, sales: d.sales.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'purchase':
      return { ...d, purchases: d.purchases.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'contact':
      return { ...d, contacts: d.contacts.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'employee':
      return { ...d, employees: d.employees.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'shipment':
      return { ...d, shipments: d.shipments.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'carrier':
      return { ...d, carriers: d.carriers.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'return':
      return { ...d, returns: d.returns.map((x) => (x.id === id ? { ...x, environment } : x)) }
    case 'receipt':
      return { ...d, receipts: d.receipts.map((x) => (x.id === id ? { ...x, environment } : x)) }
  }
}

// An archive without a profile ID starts a distinct AI history, even for an identically named company.
function withAiProfile(data:AppData):AppData {
  if(data.ledger.orgId!=='local'||validProfileId(data.settings.aiWorkspaceId))return data
  // An unavailable secure RNG must never prevent loading existing ERP data.
  try {return {...data,settings:{...data.settings,aiWorkspaceId:crypto.randomUUID()}}}catch{return data}
}
export function hydrateStore(raw: string | null): AppData {
  if (raw === null) return withAiProfile(emptyData())
  const parsed = JSON.parse(raw) as Partial<AppData>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid_erp_snapshot')
  const base = emptyData()
  const ledger = normalizeLedger(parsed.ledger)
  // Hydration must distinguish omitted history from a recorded empty list. Only
  // drop the synthetic default on this fresh copy. Explicit v1 restores keep it.
  if (parsed.ledger?.purchaseOrders === undefined) delete ledger.purchaseOrders
  const data: AppData = { ...base, ...parsed, ledger, settings: { ...base.settings, ...parsed.settings } }
  return withAiProfile(migrateIncidentResolutions(migrateLedgerEnvironments(migrateErpEnvironments(migrateEntryEnvironments(migrateAccountEnvironments(migrateAccountCurrencies(data)))))))
}
function load(): AppData { return hydrateStore(localStorage.getItem(STORAGE_KEY)) }

export type LedgerResult<T> = { ok: true; value: T } | { ok: false; errors: PostErrorCode[] }

export type VerifyOutcome = { ok: true; status: TreasuryOpStatus } | { ok: false; error: 'not_found' }

export type AccountingOutcome = { ok: true; status: AccountingStatus } | { ok: false; error: 'not_found' | 'not_confirmed' }

export type CancelResult = { ok: true } | { ok: false; reason: string }
export type BatchCancelResult = { canceled: string[]; refused: { id: string; reason: string }[] }
export type ClassifyResult = { ok: true } | { ok: false; reason: string }
/** Resultado explícito de operações sobre lançamentos (criação/edição/exclusão). */
export type EntryResult = { ok: true } | { ok: false; reason: string }
/** Resultado de operações do Sandbox (carregar demonstração / limpar Testnet). */
export type SandboxResult = { ok: true } | { ok: false; reason: 'wrong_environment' }

/** Resultado explícito de gravação de cadastro (fase UI 2.1.1). */
export type SaveResult = { ok: true; id: string } | { ok: false; code: SaveCode; message: string }

export type EntityKind = 'product' | 'sale' | 'purchase' | 'contact' | 'employee' | 'shipment' | 'carrier' | 'return' | 'receipt'

export interface SaleInput {
  delivery?:FreightInput
  terms?: OrderTerms
  workOrderId?: string
  appointmentId?: string
  customerId?: string
  method: PayMethod
  dueDate?: string
  items: (SaleItemReference & { qty: number; price: number })[]
  /** Intenção estável da operação (idempotência). Reenvios com a mesma chave não duplicam. */
  intentId?: string
}

/** Resultado explícito do registro de venda. `accountId` presente quando a venda gera uma obrigação a receber. */
export function saleIntent(input: SaleInput) {
  return JSON.stringify([input.method,input.customerId,input.workOrderId,input.appointmentId,input.dueDate,
    input.items.map(i => [i.productId,i.serviceId,i.qty,i.price]), ...(input.terms ? [input.terms] : []), ...(input.delivery?[{...input.delivery,files:input.delivery.files?.map(a=>a.id)}]:[])])
}

export type SaleResult = { ok: true; saleId: string; accountId?: string } | { ok: false }

export interface PaymentIntentInput {
  saleId?: string
  accountId: string
  customerId?: string
  /** Valor na moeda do negócio (legado, apenas apresentação). Nunca fonte de cálculo on-chain. */
  amount: number
  /** Decimal textual autoritativo na moeda do negócio (ex.: "15.00"). Fonte exata, sem float. */
  amountDecimal?: string
  /** Unidades mínimas USDC (6 casas) para a transação on-chain. */
  usdcMinor: string
  currency: CurrencyCode
  /** Cotação: unidades da moeda original por 1 USDC (decimal textual). */
  rate?: string
  expiresAt: string
  /** Chave de idempotência (opcional, recomendada): mesma chave retorna a intenção existente. */
  idempotencyKey?: string
  /** Referência pública opaca do checkout (ou seu hash). */
  checkoutToken?: string
}

export type IntentResult =
  | { ok: true; intentId: string }
  | { ok: false; reason: 'not_found' | 'invalid_amount' | 'not_configured' | 'invalid_expiration' | 'conflict' }

/** Entrada da cobrança Gateway (Gate D): cria obrigação avulsa + intenção + reserva atomicamente. */
export interface GatewayChargeInput {
  accountId?: string
  description?: string
  amount: number
  amountDecimal: string
  usdcMinor: string
  currency: CurrencyCode
  rate?: string
  expiresAt: string
  idempotencyKey?: string
  checkoutToken?: string
}

export type GatewayChargeResult =
  | { ok: true; intentId: string; configPending: boolean }
  | { ok: false; reason: 'not_found' | 'invalid_amount' | 'not_configured' | 'invalid_expiration' | 'conflict' }

export interface PurchaseInput {
  freight?:FreightInput
  supplierId?: string
  paidNow: boolean
  dueDate: string
  items: { productId: string; qty: number; cost: number; packaging?: PurchasePackaging }[]
  /** Registra a compra sem somar o estoque: ele só entra no recebimento de mercadorias (aba Logística). */
  awaitReceipt?: boolean
  /** Intenção estável da operação (idempotência). Reenvios com a mesma chave não duplicam. */
  intentId?: string
}

/** Resultado de uma operação de logística para a interface (sem o estado interno). */
export type LogisticsResult<T> = { ok: true; value: T } | { ok: false; errors: logistics.ErrorCode[] }

export interface Store {
  data: AppData
  snapshot: () => AppData
  addProduct: (p: Omit<Product, 'id'>, classifyOpening?: boolean, document?: string, documentedCurrency?: CurrencyCode | null) => string
  updateProduct: (id: string, patch: Partial<Product>) => boolean
  removeProduct: (id: string) => void
  moveStock: (productId: string, kind: 'in' | 'out' | 'adjust', qty: number, note: string, opening?: {unitCost:string; document:string}) => void
  addContact: (c: Omit<Contact, 'id'>) => SaveResult
  updateContact: (id: string, patch: Partial<Contact>) => SaveResult
  removeContact: (id: string) => void
  addEntry: (e: Omit<Entry, 'id'>) => EntryResult
  /** Classifica manualmente um lançamento sem ambiente (`unassigned`), com auditoria. */
  setEntryEnvironment: (id: string, environment: NetworkId) => ClassifyResult
  /** Liga/desliga um adaptador do razão contábil. Cada um só trata registros criados DEPOIS de ligado. */
  setLedgerAdapter: (name: AdapterFlagName, on: boolean) => void
  createLedgerAccount: (input: chartOps.AccountInput) => LedgerResult<{ code: string }>
  updateLedgerAccount: (code: string, patch: chartOps.AccountPatch) => LedgerResult<{ code: string }>
  setLedgerAccountActive: (code: string, active: boolean) => LedgerResult<{ code: string }>
  deleteLedgerAccount: (code: string) => LedgerResult<{ code: string }>
  /** Decisão humana na conciliação (confirmar/falhar uma liquidação pendente com evidência, ou dispensar um item). */
  reviewLedgerItem: (input: reviewOps.ReviewInput) => LedgerResult<{ reviewId: string; entryId: string | null }>
  recordLedgerFxRate: (input: reviewOps.FxInput) => LedgerResult<{ id: string }>
  registerLedgerFee: (input: FeeInput) => LedgerResult<{ feeId: string; duplicate: boolean; entryId: string | null }>
  confirmLedgerFee: (dedupeKey: string, patch: { amountMinor?: string; relatedRef?: string; accountingDate: string }) => LedgerResult<{ entryId: string | null }>
  /** Fechamento de período contábil (bloqueia lançamentos no mês, com auditoria). */
  closeAccountingPeriod: (key: string) => LedgerResult<{ key: string }>
  reopenAccountingPeriod: (key: string, reason: string) => LedgerResult<{ key: string }>
  setAccountingPeriodReview: (key: string) => LedgerResult<{ key: string }>
  /** Reconciliação histórica de compras: aplica os lançamentos propostos (dry-run), com aprovação humana. */
  reconcilePurchases: (ids: string[]) => LedgerResult<{ posted: number; duplicates: number; rejected: number }>
  /** Reconciliação unificada (compras + vendas + liquidações): aplica apenas itens seguros selecionados. */
  correctSaleRecognition: (entryId: string) => boolean
  recoverSaleCosts: (review: CostReview) => string | undefined
  recoverOpeningStock: (id: string, cost: string, currency: CurrencyCode, document: string) => boolean
  checkBurnFee: (id:string, reads?:FeeReceipts) => Promise<boolean>
  bookVerifiedGas: (source:GasSource, read:DepositReceipt, document:string) => Promise<boolean>
  noteSeparateSupplierPayment: (id:string, document:string) => Promise<boolean>
  correctSupplierFunding: (id:string, read:DepositReceipt, single:boolean, document:string) => Promise<boolean>
  chooseSupplierRecipient: (id:string, contactId:string | undefined) => Promise<boolean>
  recordPurchaseCash: (id:string, amount?:number) => Promise<boolean>
  recoverSalary: (action:PayrollAction) => Promise<boolean>
  recoverOperationalItem: (action: RecoveryAction) => Promise<boolean>
  syncReceivedShipment: (id: string) => boolean
  reconcileMissing: (keys: string[]) => LedgerResult<{ posted: number; duplicates: number; rejected: number }>
  updateEntry: (id: string, patch: Partial<Entry>) => EntryResult
  removeEntry: (id: string) => EntryResult
  addAccount: (a: Omit<Account, 'id' | 'status' | 'source'> & { source?: Account['source'] }) => string
  updateAccount: (id: string, patch: Partial<Account>) => boolean
  reverseSupplierCredit: (id: string, eventId: string, reason: string) => Promise<boolean>
  recordSupplierRefund: (id: string, action: SupplierRefundAction) => Promise<boolean>
  confirmSupplierCredit: (id: string, amount: string, reference: string) => Promise<boolean>
  applyCreditToPurchase: (id: string, targetId: string, amount: string, operation: string) => Promise<boolean>
  resolvePurchaseDiscrepancy: (id: string, input: { status: PurchaseDiscrepancyStatus; reference: string; discount?: string }) => Promise<boolean>
  /** Reclassifica manualmente o ambiente de uma obrigação legada (`unassigned`), com auditoria. */
  setAccountEnvironment: (id: string, environment: NetworkId) => ClassifyResult
  /** Reclassifica manualmente o ambiente de um registro operacional legado (`unassigned`), com auditoria. */
  setRecordEnvironment: (kind: EntityKind, id: string, environment: NetworkId) => ClassifyResult
  settleAccount: (id: string, treasuryTx?: string) => void | false
  /** Liquidação parcial: reduz o saldo em aberto sem fechar a conta. Recusa valor acima do saldo. */
  settleAccountPartial: (id: string, amount: number, treasuryTx?: string, instruction?: ExpenseInstruction) => void | false
  removeAccount: (id: string) => void
  /** Associa EXPLICITAMENTE uma obrigação a um ambiente de pagamento (preparação). */
  preparePayment: (id: string, network: NetworkId) => void
  /** Cancela logicamente (auditável) uma obrigação manual sem pagamentos/vínculos. Retorna resultado. */
  cancelAccount: (id: string) => CancelResult
  /** Cancelamento em lote com resultado por item. */
  cancelAccounts: (ids: string[]) => BatchCancelResult
  recordOrderAdvance: (input:ReceiptRequest)=>boolean
  submitReceipt: (input:ReceiptIntent)=>ReceiptResult
  receiveAdministrative: (input:ReceiptRequest)=>boolean
  reconcileWorkOrder: (input:ReviewRequest)=>boolean
  saveWorkOrder: (input: WorkOrderInput & {amendment?: string; estimates?: import('./service-costs').CostDraft[]}, id?: string) => boolean
  manageOrder: (request: CostRequest) => CostError | null
  moveWorkOrder: (id: string, status: WorkOrderStatus, reason?: string) => boolean
  saveAppointment: (input: AppointmentInput, id?: string) => 'ok' | 'invalid' | 'conflict'
  closeAppointment: (id: string, status: 'completed' | 'canceled') => boolean
  saveService: (input: Omit<CatalogService, 'id' | 'environment'>, id?: string) => boolean
  recordSale: (input: SaleInput) => SaleResult
  cancelSale: (id: string) => void
  saveSupplierCostTable: (table: SupplierCostTable) => boolean
  confirmInbound: (id:string,input:FreightInput)=>boolean
  recordPurchase: (input: PurchaseInput) => boolean
  addEmployee: (e: Omit<Employee, 'id'>) => SaveResult
  updateEmployee: (id: string, patch: Partial<Employee>) => SaveResult
  removeEmployee: (id: string) => void
  runPayroll: (month: string, dueDate: string, selected?: PayrollReview[]) => number
  addRequest: (r: Omit<PaymentRequest, 'id' | 'status' | 'createdAt'>) => string
  updateRequest: (id: string, patch: Partial<PaymentRequest>) => void
  receiveRequest: (id: string, txHash: string, payer: string, explorerUrl: string) => void
  /** Baixa uma cobrança de depósito direto Circle Gateway (`gateway_direct`) ao encontrar a Transfer on-chain. */
  recoverGatewayCredit: (id: string, hash: string, url: string, read: DepositReceipt) => Promise<GatewayDirectSettleResult>
  receiveGatewayDirect: (id: string, txHash: string, payer: string, explorerUrl: string, read?: DepositReceipt) => GatewayDirectSettleResult
  reserveSalary: (op: Omit<TreasuryOp,'date'|'id'>) => Promise<string | undefined>
  salaryApprovalIsCurrent: (op: Omit<TreasuryOp,'date'|'id'>, reservation?: string) => Promise<boolean>
  submitSalary: (id:string, result:Pick<TreasuryOp,'txHash'|'explorerUrl'|'transferId'|'reportedFees'>) => Promise<boolean>
  addTreasuryOp: (op: Omit<TreasuryOp, 'id' | 'date'>, submittedAt?: string) => void
  /** Verifica a liquidação de uma operação de tesouraria e, se confirmada, baixa a conta uma única vez. */
  verifyAndSettle: (opId: string, recheck?: boolean) => Promise<VerifyOutcome>
  /** Reconcilia APENAS a contabilidade de uma operação já confirmada on-chain (sem re-verificar nem reenviar). */
  reconcileAccounting: (opId: string) => AccountingOutcome
  createShipment: (input: logistics.ShipmentInput) => LogisticsResult<{ id: string }>
  trackIncident: (id: string, reason: IncidentReason, patch: Partial<Pick<IncidentFollowUp, 'assignee' | 'status'>>) => boolean
  updateShipment: (id: string, input: logistics.ShipmentInput) => LogisticsResult<{ changed: string[] }>
  transitionShipment: (id: string, to: ShipmentStatus, opts?: logistics.TransitionOptions) => LogisticsResult<{ status: ShipmentStatus }>
  addShipmentEvent: (id: string, input: logistics.TrackingInput) => LogisticsResult<{ eventId: string }>
  addShipmentDocument: (id: string, input: { type: ShipmentDocumentType; reference: string }) => LogisticsResult<{ documentId: string }>
  removeShipmentDraft: (id: string) => LogisticsResult<{ id: string }>
  pickShipmentItem: (id: string, itemId: string, qty: number) => LogisticsResult<{ picked: number }>
  packShipment: (id: string) => LogisticsResult<{ mode: 'sale_deducted' | 'on_hand' }>
  recordShipmentPod: (id: string, input: fulfillment.PodInput) => LogisticsResult<{ id: string }>
  closeShipmentFulfillment: (id: string) => LogisticsResult<{ id: string }>
  receiveShipmentGoods: (id: string, input: receiving.ReceiptInput) => LogisticsResult<receiving.ReceiptResult>
  createCarrier: (input: carriers.CarrierInput) => LogisticsResult<{ id: string }>
  updateCarrier: (id: string, input: carriers.CarrierInput) => LogisticsResult<{ id: string }>
  setCarrierActive: (id: string, active: boolean) => LogisticsResult<{ id: string }>
  removeCarrier: (id: string) => LogisticsResult<{ id: string }>
  setShipmentFreight: (id: string, input: freight.FreightInput) => LogisticsResult<{ total: number }>
  postShipmentFreight: (id: string, dueDate: string) => LogisticsResult<{ accountId: string; amount: number }>
  setShipmentInternational: (id: string, input: international.InternationalInput) => LogisticsResult<{ id: string }>
  requestReturn: (input: returns.ReturnRequestInput) => LogisticsResult<{ id: string }>
  authorizeReturn: (id: string, note?: string) => LogisticsResult<{ id: string }>
  rejectReturn: (id: string, note: string) => LogisticsResult<{ id: string }>
  cancelReturn: (id: string, note?: string) => LogisticsResult<{ id: string }>
  createReturnShipment: (id: string) => LogisticsResult<{ shipmentId: string }>
  inspectReturn: (id: string, input: returns.InspectionInput) => LogisticsResult<{ restocked: { productId: string; qty: number }[] }>
  resolveReturn: (id: string, input: returns.ResolutionInput) => LogisticsResult<{ id: string }>
  updateSettings: (patch: Partial<Settings>) => void
  importData: (next: AppData) => void
  resetAll: () => void
  /** Limpa apenas os dados da Testnet (Sandbox), preservando Mainnet, unassigned, configurações e o Ledger. */
  clearSandboxData: () => void
  /** Adiciona dados demonstrativos SOMENTE à Testnet, preservando Mainnet, unassigned, configurações e o Ledger. */
  loadSandboxDemo: () => SandboxResult
  /** Cria uma intenção de pagamento USDC (checkout nativo), vinculada a uma obrigação e, opcionalmente, a uma venda. */
  createPaymentIntent: (input: PaymentIntentInput) => IntentResult
  /** Cria cobrança Gateway (obrigação avulsa opcional + intenção + reserva) atomicamente. */
  createGatewayCharge: (input: GatewayChargeInput) => GatewayChargeResult
  /** Transiciona o estado de uma intenção (campos financeiros imutáveis) com encerramento atômico de reserva. */
  transitionPaymentIntent: (intentId: string, state: PaymentIntentState, note?: string) => boolean
  /** Cria uma tentativa de pagamento para uma intenção (com validação de ciclo de vida). */
  createPaymentAttempt: (intentId: string, payer?: string) => { ok: true; attemptId: string } | { ok: false; reason: string }
  /** Inicia a submissão (persiste AWAITING_SIGNATURE + pagador) ANTES da chamada à carteira. */
  beginPaymentSubmission: (attemptId: string, payer: string) => { ok: true } | { ok: false; reason: string }
  /** Registra a submissão do depósito (hash) em uma tentativa (hash imutável, replay idempotente). */
  registerDepositSubmission: (attemptId: string, txHash: string) => boolean
  /** Marca uma tentativa como ambígua (submissão sem resultado comprovado). */
  markAttemptAmbiguous: (attemptId: string, reason?: string) => boolean
}

export const StoreContext = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(load)
  // Snapshot autoritativo sincronizado: toda mutação o atualiza sincronicamente (fase UI 2.1.3).
  const dataRef = useRef(data)
  const saved = useRef<string | null>(null)
  const persisted = useRef<AppData | null>(null)

  setCurrency(data.settings.currency)
  setBusinessZone(data.settings.accountingTimeZone)

  useEffect(() => {
    try {
      if (data !== dataRef.current || data === persisted.current) return
      const raw = localStorage.getItem(STORAGE_KEY)
      if (persisted.current && raw !== saved.current) {
        toast.error(t('Outra aba salvou alterações simultâneas. Exporte as alterações desta aba antes de recarregar.', 'Another tab saved concurrent edits. Export this tab’s changes before reloading.'))
        return
      }
      const encoded = JSON.stringify(data)
      localStorage.setItem(STORAGE_KEY, encoded)
      saved.current = encoded
      persisted.current = data
    } catch {
      toast.error(t('Não foi possível salvar os dados neste navegador. Exporte um backup agora.', 'Could not save data in this browser. Export a backup now.'))
    }
  }, [data])

  // Pede ao navegador para não apagar os dados automaticamente quando faltar espaço.
  useEffect(() => {
    void navigator.storage?.persist?.()
    const refresh = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue || event.newValue === saved.current || dataRef.current !== persisted.current) return
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw !== event.newValue) return
      const authoritative = load()
      saved.current = raw
      persisted.current = dataRef.current = authoritative
      setData(authoritative)
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])

  const store = useMemo<Store>(() => {
    const replace = (next: AppData) => {
      if (persisted.current && localStorage.getItem(STORAGE_KEY) !== saved.current) throw Error('stale_state')
      const raw = JSON.stringify(next)
      localStorage.setItem(STORAGE_KEY, raw)
      saved.current = raw
      persisted.current = dataRef.current = next
      setData(next)
    }
    const recover: RecoveryWriter = async (org, update) => {
      const commit = () => {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return undefined
        const current = raw === saved.current ? dataRef.current : hydrateStore(raw)
        if (current.ledger.orgId !== org) return undefined
        saved.current = raw
        const result = update(current)
        if (result.next !== current) replace(result.next)
        return result.value
      }
      try { return navigator.locks ? await navigator.locks.request(STORAGE_KEY, commit) : commit() }
      catch { return undefined }
    }
    const commands = () => storeCommands(data, dataRef, replace, recover, (before, after, message) => {
      toast(message, {duration:8000, action:{label:t('Desfazer','Undo'),onClick:() => {
        if (dataRef.current === after) replace(before)
        else toast.info(t('Houve alterações posteriores.', 'Subsequent changes exist.'))
      }}})
    })
    return new Proxy({data} as Store, {
      get(target, key: keyof Store) {
        if (key === 'data') return target.data
        return (...args: unknown[]) => {
          const raw = localStorage.getItem(STORAGE_KEY)
          if (raw && raw !== saved.current) {
            saved.current = raw
            persisted.current = dataRef.current = hydrateStore(raw)
            setData(dataRef.current)
          }
          const domain = commands()
          return Reflect.apply(domain[key], domain, args) as unknown
        }
      },
    })
  }, [data])
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

type RecoveryWriter = <T,>(org: string, update: (d: AppData) => { next: AppData; value: T }) => Promise<T | undefined>

/** Synchronous domain transitions. The persistence boundary owns their snapshot and acknowledgement. */
export function storeCommands(data: AppData, dataRef: {current: AppData}, replace: (next: AppData) => void,
  persistRecovery: RecoveryWriter, offerUndo: (before: AppData, after: AppData, message: string) => void): Store {
    const apply = (fn: (d: AppData) => AppData, auto = true) => {
      const current = dataRef.current
      const next = fn(current)
      if (current !== next) replace(auto ? autoPost(current, next, {today: today(), actorId: next.settings.owner.trim() || 'local-user', now:new Date().toISOString()}) : next)
    }
    const set = (fn: (d: AppData) => AppData) => apply(fn)
    /** Operações do razão (plano de contas, revisões, câmbio, taxas): valida e aplica sobre o snapshot sincronizado. */
    const runLedger = <T,>(op: (l: LedgerState, ctx: Ctx) => OpResult<T>): LedgerResult<T> => {
      const mk = (d: AppData): Ctx => ({ now: new Date().toISOString(), actor: { id: d.settings.owner.trim() || 'local-user', kind: 'user' } })
      const d0 = dataRef.current
      const out = op(d0.ledger, mk(d0))
      replace({ ...d0, ledger: out.ledger })
      return out.ok ? { ok: true, value: out.value } : { ok: false, errors: out.errors }
    }

    /** Aplica uma mudança destrutiva e oferece desfazer por alguns segundos. */
    const undoable = (fn: (d: AppData) => AppData, message: string, auto = true) => {
      const before = dataRef.current
      apply(fn, auto)
      if (before !== dataRef.current) offerUndo(before, dataRef.current, message)
    }
    const actor = (): string => data.settings.owner || 'user'

    /** Executa a operação de logística UMA vez contra o snapshot autoritativo e integra o resultado ao commit. */
    const runShipmentOp = <T,>(op: (d: AppData, now: string) => logistics.Outcome<T>): LogisticsResult<T> => {
      const now = new Date().toISOString()
      const out = op(dataRef.current, now)
      if (!out.ok) return out
      // Integra o estado já calculado (com autoPost) — sem reexecutar a operação.
      const receipt=out.data.receipts[0]
      if(receipt?.freightMinor!==undefined && receipt!==dataRef.current.receipts[0] && receipt.stockMode==='posted' && receipt.acquisitionValue){
        const posted=autoPost(dataRef.current,out.data,{today:today(),now,actorId:actor()})
        if(!posted.ledger.events.some(e=>e.type==='purchase.recorded'&&e.payload.receiptId===receipt.id&&billingJournal(posted.ledger,e)))return {ok:false,errors:['invalid_receipt']}
        apply(()=>posted,false)
      }else apply(() => out.data)
      return { ok: true, value: out.value }
    }

    const settle = (d: AppData, id: string, amount: number, treasuryTx?: string, verified?: boolean, rail?: 'usdc_wallet' | 'usdc_gateway', date = today()): AppData => {
      const acc = d.accounts.find((a) => a.id === id)
      if (!acc || acc.status === 'paid' || acc.canceledAt || !Number.isFinite(amount)) return d
      if (!verified && supplierPaymentPending(d,acc)) {
        toast.info(t('Aguarde a conciliação do pagamento Gateway desta compra.', 'Await reconciliation of this purchase payment in Gateway.'))
        return d
      }
      if (!verified && !rail && acc.kind === 'receivable' && d.requests.some((r) => r.accountId === id && r.status === 'open' && r.paymentRail === 'gateway_direct')) {
        toast.info(t('Aguardando o comprovante da cobrança Gateway.', 'Awaiting proof of the Gateway charge.'))
        return d
      }
      if (acc.source === 'payroll' && !verified && (gatewaySalary(d,acc) || treasuryTx)) {
        toast.info(t('Pagamento salarial aguardando verificação da Tesouraria.', 'Payroll payment awaits Treasury verification.'))
        return d
      }
      const currency = acc.currency ?? d.settings.currency
      const minor = fromNumber(amount, currency)
      const outstanding = fromNumber(accountOutstanding(acc), currency)
      if (minor === null || outstanding === null || minor <= 0n || minor > outstanding || toDisplayNumber(minor, currency) !== amount) return d
      const seq = (acc.settlements ?? []).reduce((n, s) => Math.max(n, s.sequence), 0) + 1
      const settlement = { id: uid(), sequence: seq, amount, date, ...(rail ? { rail } : {}), ...(treasuryTx ? { treasuryTx } : {}), ...(verified ? { verified } : {}) }
      const settlements = [...(acc.settlements ?? []), settlement]
      const fullyPaid = minor === outstanding
      const entry: Entry = {
        id: uid(),
        date,
        type: acc.kind === 'payable' ? 'out' : 'in',
        category: acc.category,
        description: acc.description,
        amount, currency: acc.currency,
        environment: acc.environment ?? 'unassigned',
        sourceKind: 'account',
        sourceId: acc.id,
        settlementId: settlement.id,
      }
      return {
        ...d,
        entries: [entry, ...d.entries],
        accounts: d.accounts.map((a) => (a.id === id ? { ...a, settlements, status: fullyPaid ? 'paid' : 'open', paidAt: fullyPaid ? date : undefined, treasuryTx: treasuryTx ?? a.treasuryTx } : a)),
      }
    }

    // A linked payable cannot be marked paid unless the corresponding cash and GL legs commit together.
    const settleFreight=(id:string,amount:number):false|void=>{
      const d=dataRef.current
      const posted=payFreight(d,id,amount,today(),ledgerCtx(d),cashLeg)
      if(!posted){
        toast.error(t('Confira o saldo e o período contábil. Frete não baixado.','Check balance and accounting period. Freight was not settled.'))
        return false
      }
      replace(posted)
    }
    const cashLeg:CashLeg = (d,id,amount,date)=>settle(d,id,amount,undefined,undefined,undefined,date)
    const settleLinked = (id:string,amount:number,instruction?: ExpenseInstruction): false | void => {
      const d=dataRef.current
      const row=linkedCost(d,id)
      const next=row && d.workOrders.some(o=>o.id===row.orderId&&o.environment===getNetwork()&&o.costing?.orgId===d.ledger.orgId)
        ?payExpense(d,row,ledgerCtx(d),amount,cashLeg,instruction):'access'
      if (typeof next==='string') {
        toast.error(next==='stale'?t('O saldo mudou. Reabra a conta.', 'Balance changed. Reopen this bill.'):
          next==='dates'?t('Confira a data da última baixa.', 'Check the last payment date.'):
          next==='period'?t('O período contábil está fechado.', 'Accounting period is closed.'):
          t('Baixa não registrada. Confira o vínculo, o valor e o razão.', 'Payment not recorded. Check the link, amount and ledger.'))
        return false
      }
      if(next!==d)replace(next)
    }

    const applyAdministrative = (d:AppData, request:ReceiptRequest & {kind:'advance'|'receivable'}, checkout=false) =>
      applyReceipt(d,request,ledgerCtx(d),today(),(state,id,amount,date)=>settle(state,id,amount,undefined,undefined,undefined,date),checkout)
    const submit = (request:ReceiptRequest & {kind:'advance'|'receivable'}) => {
      const {next,result}=applyAdministrative(dataRef.current,request)
      if(next)replace(next)
      return result
    }
    const rejectReceiptEdit=()=>{
      toast.error(t('Recebimento vinculado. Confira a origem e o razão antes de solicitar um estorno.', 'Linked receipt. Review the source and ledger before requesting a reversal.'))
      return {ok:false as const,reason:'linked_receipt'}
    }
    const protectedEntry=(e:Entry)=>e.sourceKind==='work-order'||(e.sourceKind==='account'&&dataRef.current.accounts.some(a=>a.id===e.sourceId&&a.settlements?.some(s=>s.id===e.settlementId&&(s.administrative||linkedCost(dataRef.current,a.id)))))
    /**
     * Aplica a alocação contábil de uma operação JÁ confirmada on-chain (idempotente).
     * - Depósito (sem `accountId`): só marca o crédito confirmado (sem obrigação).
     * - Pagamento (com `accountId`): baixa exatamente o valor verificado (parcial), com moeda/FX da conta.
     * - Obrigação ausente/já paga: NUNCA fabrica liquidação (revisão). Excesso é preservado como não-alocado.
     * Nunca reenvia transação; só posta contabilidade. Aritmética em unidades menores (bigint).
     */
    const applyConfirmedAccounting = (d: AppData, opId: string): AppData => {
      const cur = d.treasuryOps.find((o) => o.id === opId)
      if (!cur) return d
      const patch = (partial: Partial<TreasuryOp>): AppData => ({
        ...d,
        treasuryOps: d.treasuryOps.map((o) => (o.id === opId ? { ...o, status: 'confirmed' as const, settledAt: new Date().toISOString(), ...partial } : o)),
      })
      if (!cur.accountId) return patch({}) // depósito: sem obrigação.
      const acc = d.accounts.find((a) => a.id === cur.accountId)
      if (!acc) return patch({ accountingStatus: 'requires_review' as const, reviewReason: 'obligation_missing' })
      if (acc.source === 'payroll' && !attributable(d,cur))
        return patch({accountingStatus:'requires_review',reviewReason:'funding_identity'})
      const evidence = cur.receiptEvidence
      if (acc.source==='payroll') {
        const proof=evidence?.gatewayProof, auth=cur.payrollAuthorization
        if (!proof || proof.kind!=='spend' || !sameAddress(proof.depositor,cur.wallet) || !sameAddress(proof.contract,gatewayConfigFor('mainnet').gatewayMinter) ||
          acc.environment!=='mainnet' || !acc.employeeId || !payrollMonth(acc) ||
          (auth && (auth.orgId!==d.ledger.orgId || auth.employeeId!==acc.employeeId || auth.month!==payrollMonth(acc) ||
            auth.amountMinor!==evidence.amountMinor || !sameAddress(auth.beneficiary,cur.recipient)))) return patch({accountingStatus:'requires_review',reviewReason:'no_evidence'})
        if (d.treasuryOps.some(o=>o.id!==cur.id && (sameAddress(o.txHash,cur.txHash) || sameAddress(o.receiptEvidence?.gatewayProof?.transferSpecHash,proof.transferSpecHash))) ||
            d.requests.some(r=>sameAddress(r.txHash,cur.txHash))) return patch({accountingStatus:'requires_review',reviewReason:'evidence_reused'})
      }
      if (acc.source === 'purchase' && evidenceUsedElsewhere(d,cur))
        return patch({accountingStatus:'requires_review',reviewReason:'evidence_reused'})
      const beneficiary = acc.contactId ? d.contacts.find(c => c.id === acc.contactId && c.environment === acc.environment)?.wallet :
        acc.employeeId ? d.employees.find(e => e.id === acc.employeeId && e.environment === acc.environment)?.wallet : undefined
      if (ownDestination(cur, gatewayDirectDepositor(d.settings,'mainnet')))
        return patch({accountingStatus:'requires_review', reviewReason:'owned_recipient'})
      const expectedBeneficiary = acc.source === 'payroll' ? acc.payrollBeneficiary ?? beneficiary : beneficiary
      if ((acc.source === 'payroll' && !expectedBeneficiary) || (expectedBeneficiary && expectedBeneficiary.toLowerCase() !== cur.recipient?.toLowerCase()))
        return patch({accountingStatus:'requires_review', reviewReason:'beneficiary_mismatch'})
      if (cur.settlementId || !evidence || !cur.txHash || cur.kind !== 'spend' || acc.kind !== 'payable' ||
          evidence.accountId !== cur.accountId || evidence.txHash.toLowerCase() !== cur.txHash.toLowerCase() ||
          !cur.recipient || evidence.to.toLowerCase() !== cur.recipient.toLowerCase() ||
          evidence.chainId !== gatewayChainIdOf(cur.destChain ?? cur.chain) ||
          evidence.amountMinor !== parseMinor(cur.amount.trim(), 'USDC')?.toString()) {
        return patch({ accountingStatus: 'requires_review', reviewReason: cur.settlementId ? 'allocation_recorded' : 'no_evidence' })
      }
      const alloc = allocationMinor(d.ledger, acc.currency, cur.amount, businessDate(cur.date, d.settings.accountingTimeZone))
      if (!alloc.ok) return patch({ accountingStatus: 'requires_review' as const, reviewReason: alloc.reason })
      if (acc.status !== 'open') {
        // Obrigação já paga: o pagamento vira não-alocado explícito (não baixa de novo, não fabrica liquidação).
        return patch({ accountingStatus: 'requires_review' as const, reviewReason: 'already_settled', unallocatedAmount: toDisplayNumber(alloc.amountMinor, alloc.currency) })
      }
      const outstandingMinor = accountOutstandingMinor(acc)
      if (outstandingMinor === null) return patch({ accountingStatus: 'requires_review' as const, reviewReason: 'unknown_currency' })
      const plan = planAllocationMinor(alloc.amountMinor, outstandingMinor)
      let next = d
      if (plan.amountMinor > 0n) next = settle(next, cur.accountId, toDisplayNumber(plan.amountMinor, alloc.currency), cur.explorerUrl ?? cur.txHash, true, 'usdc_gateway', businessDate(evidence.gatewayProof?.confirmedAt ?? cur.date, d.settings.accountingTimeZone))
      if (next === d) return patch({ accountingStatus: 'requires_review', reviewReason: 'allocation_unposted' })
      next = autoPost(d, next, { today: today(), actorId: d.settings.owner || 'local-user', now: new Date().toISOString() })
      const settlements = next.accounts.find((a) => a.id === acc.id)?.settlements ?? []
      const settlement = settlements[settlements.length - 1]
      const journalPosted = !!settlement && next.ledger.events.some((e) => e.payload.settlementId === settlement.id && e.status === 'posted')
      if (acc.source === 'payroll' && !journalPosted) return patch({accountingStatus:'requires_review',reviewReason:'payroll_accrual_missing'})
      const hasExcess = plan.excessMinor > 0n
      return {
        ...next,
        treasuryOps: next.treasuryOps.map((o) =>
          o.id === opId
            ? {
                ...o,
                status: 'confirmed' as const,
                settledAt: new Date().toISOString(),
                accountingStatus: hasExcess || !journalPosted ? ('requires_review' as const) : plan.accountingStatus,
                settlementId: settlement?.id,
                ...(!journalPosted ? { reviewReason: 'allocation_unposted' } : {}),
                allocatedAmount: toDisplayNumber(plan.amountMinor, alloc.currency),
                ...(hasExcess ? { unallocatedAmount: toDisplayNumber(plan.excessMinor, alloc.currency), reviewReason: 'excess_unallocated' as const } : {}),
              }
            : o,
        ),
      }
    }

    const applyGatewayReceipt = (d: AppData, id: string, txHash: string, explorerUrl: string, read: DepositReceipt | undefined): { next: AppData; value: GatewayDirectSettleResult } => {
      const r = d.requests.find((x) => x.id === id)
      if (!r) {
        return { next:d, value:{ ok: false, reason: 'not_found' } }
      }
      if (r.status === 'canceled' || (r.status === 'paid' && !referencesHash(r.txHash, txHash))) {
        return { next:d, value:{ ok: false, reason: 'not_open' } }
      }
      if (r.paymentRail !== 'gateway_direct') {
        return { next:d, value:{ ok: false, reason: 'wrong_rail' } }
      }
      // Hash válido + proteção contra replay: a mesma tx nunca baixa duas contas.
      if (typeof txHash !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
        return { next:d, value:{ ok: false, reason: 'invalid_tx' } }
      }
      const hash = txHash.toLowerCase()
      if (d.treasuryOps.some(o => o.txHash?.toLowerCase() === hash) || d.requests.some((x) => x.id !== id && x.txHash?.toLowerCase() === hash)) {
        return { next:d, value:{ ok: false, reason: 'duplicate_tx' } }
      }
      // Verificação de integridade: chain correta + GatewayWallet oficial + depositor configurado.
      const v = verifyGatewayDirectRequest(r, d.settings, getNetwork())
      if (!v.ok) {
        return { next:d, value:{ ok: false, reason: v.reason } }
      }
      const proof = verifyDeposit(r, hash, read)
      if (!proof) {
        return { next:d, value:{ ok: false, reason: 'no_evidence' } }
      }
      if (d.requests.some((other) => other.id !== r.id && other.status === 'open' && other.paymentRail === r.paymentRail &&
          other.chainId === r.chainId && other.depositor?.toLowerCase() === r.depositor?.toLowerCase() &&
          parseMinor(other.amount, 'USDC') === BigInt(proof.receivedMinor) && Date.parse(other.createdAt) <= Date.parse(proof.creditedAt) + 999)) {
        return { next:d, value:{ ok: false, reason: 'ambiguous_charge' } }
      }
      const verified: PaymentRequest = { ...r, status: 'paid', txHash: hash, payer: proof.sender, explorerUrl,
        paidAt: r.paidAt ?? proof.creditedAt, depositEvidence: proof,
        depositAccountingDate: r.depositAccountingDate ?? businessDate(proof.creditedAt, d.settings.accountingTimeZone) }
      const next = { ...d, requests: d.requests.map((x) => x.id === id ? verified : x) }
      const acc = d.accounts.find((a) => a.id === r.accountId && a.kind === 'receivable' && a.environment === 'mainnet')
      let allocated: AppData = next
      if (r.status === 'open' && acc && (acc.currency !== 'USDC' ||
          (parseMinor(String(r.fiatAmount), 'USDC') ?? BigInt(proof.receivedMinor) + 1n) <= BigInt(proof.receivedMinor))) {
        allocated = settle(next, acc.id, r.fiatAmount, explorerUrl, true, 'usdc_gateway', businessDate(proof.creditedAt, d.settings.accountingTimeZone))
      }
      const ctx: Ctx = { now: new Date().toISOString(), actor: { id: 'gateway-receipt-verifier', kind: 'system' } }
      if (allocated !== next) allocated = autoPost(d, allocated, { now: ctx.now, today: businessDate(ctx.now, d.settings.accountingTimeZone), actorId: ctx.actor.id, actorKind: 'system' })
      return { next: applyTagPolicy(finishReceiptLedger(allocated, verified, ctx),verified,ctx), value: {ok:true} }
    }

    return {
      data,
      snapshot: () => dataRef.current,
      addProduct: (p, classifyOpening = true, document, documentedCurrency) => {
        const env = getNetwork()
        if (p.saleByWeight && p.unit !== 'kg') {
          toast.error(t('A venda por peso usa quilogramas (kg).', 'Sales by weight use kilograms (kg).'))
          return ''
        }
        const sku = p.sku.trim()
        const skuTaken = dataRef.current.products.some((x) => sku !== '' && x.sku === sku && x.environment === env)
        const { ok, errors } = validateProduct({ ...p, sku }, env, skuTaken)
        if (!ok) {
          toast.error(productErrorMessage(errors[0]))
          return ''
        }
        // Vínculos de fornecedor devem ser fornecedores do MESMO ambiente.
        const linked = [p.primarySupplierId, ...(p.alternateSupplierIds ?? [])].filter((x): x is string => !!x)
        for (const sid of linked) {
          const c = dataRef.current.contacts.find((x) => x.id === sid)
          if (!c || c.kind !== 'supplier' || (c.environment && c.environment !== env)) {
            toast.error(t('Fornecedor inválido ou de outro ambiente.', 'Invalid supplier or from another environment.'))
            return ''
          }
        }
        const id = uid()
        set((d) => {
          const envNow = getNetwork()
          const currency = documentedCurrency === undefined ? d.settings.currency : documentedCurrency
          const first = p.stock > 0 ? [{ id: uid(), productId: id, kind: 'in' as const, qty: p.stock, date: today(), note: t('Estoque inicial', 'Opening stock'), environment: envNow, openingOrigin: classifyOpening ? 'opening' as const : 'unclassified' as const, ...(classifyOpening && currency && p.cost > 0 ? { openingCurrency: currency, openingUnitCost: String(p.cost), ...(document?.trim() ? {openingDocument:document.trim()} : {}) } : {}) }] : []
          return { ...d, products: [{ ...p, sku, id, environment: envNow, costCurrency: currency }, ...d.products], moves: [...first, ...d.moves] }
        })
        return id
      },
      updateProduct: (id, patch) => {
        const cur = dataRef.current.products.find((p) => p.id === id)
        if (!cur) {
          toast.error(t('Produto não encontrado.', 'Product not found.'))
          return false
        }
        // Ambiente imutável em edições comuns; não editar produto de outro ambiente.
        if (patch.environment !== undefined && patch.environment !== cur.environment) {
          toast.error(t('O ambiente do produto não pode ser alterado aqui.', 'The product environment cannot be changed here.'))
          return false
        }
        if (cur.environment && cur.environment !== 'unassigned' && cur.environment !== getNetwork()) {
          toast.error(t('Este produto pertence a outro ambiente e não pode ser editado aqui.', 'This product belongs to another environment and cannot be edited here.'))
          return false
        }
        // Custo médio e estoque são imutáveis via cadastro (atualizados por compras/movimentações).
        for (const f of IMMUTABLE_PRODUCT_FIELDS) {
          if (f === 'environment') continue
          if (patch[f] !== undefined && patch[f] !== cur[f]) {
            toast.error(t('Custo médio e estoque não podem ser alterados diretamente; use compras ou movimentações de estoque.', 'Average cost and stock cannot be changed directly; use purchases or stock movements.'))
            return false
          }
        }
        const merged = { ...cur, ...patch, environment: cur.environment }
        if ((merged.saleByWeight && (merged.unit !== 'kg' || cur.unit !== 'kg')) ||
          (cur.saleByWeight && merged.unit !== 'kg')) {
          toast.error(t('Use um produto cadastrado em kg para vender por peso.', 'Use a product registered in kg to sell by weight.'))
          return false
        }
        const skuTaken = dataRef.current.products.some((x) => x.id !== id && merged.sku.trim() !== '' && x.sku === merged.sku.trim() && x.environment === cur.environment)
        const { ok, errors } = validateProduct(merged, getNetwork(), skuTaken)
        if (!ok) {
          toast.error(productErrorMessage(errors[0]))
          return false
        }
        // Vínculos de fornecedor devem ser fornecedores do MESMO ambiente.
        const linked = [merged.primarySupplierId, ...(merged.alternateSupplierIds ?? [])].filter((x): x is string => !!x)
        for (const sid of linked) {
          const c = dataRef.current.contacts.find((x) => x.id === sid)
          if (!c || c.kind !== 'supplier' || (c.environment && c.environment !== cur.environment)) {
            toast.error(t('Fornecedor inválido ou de outro ambiente.', 'Invalid supplier or from another environment.'))
            return false
          }
        }
        set((d) => ({ ...d, products: d.products.map((p) => (p.id === id ? { ...p, ...patch, environment: cur.environment } : p)) }))
        return true
      },
      removeProduct: (id) => undoable((d) => d.workOrders.some(o=>o.costing?.rows.some(r=>r.productId===id&&r.state==='posted')) ? d : ({
        ...d,
        products: d.products.filter(p => p.id !== id || p.environment !== getNetwork()),
        supplierCostTables: d.supplierCostTables.filter(table => table.productId !== id || table.environment !== getNetwork()),
      }), t('Produto removido.', 'Product removed.')),
      moveStock: (productId, kind, qty, note, opening) =>
        set((d) => {
          const product = d.products.find(p=>p.id===productId && p.environment===getNetwork())
          if (opening && (kind!=='in' || !product || product.stock!==0 || d.moves.some(m=>m.productId===productId && m.environment===product.environment) ||
              qty<=0 || !Number.isFinite(qty) || !opening.document.trim() || !parseRate(opening.unitCost) ||
              !Number.isFinite(Number(opening.unitCost)) || opening.document.trim().length<3)) return d
          const delta = kind === 'in' ? qty : kind === 'out' ? -qty : 0
          return {
            ...d,
            products: d.products.map((p) =>
              p.id === productId ? { ...p, ...(opening ? {cost:Number(opening.unitCost),costCurrency:d.settings.currency} : {}), stock: kind === 'adjust' ? qty : Math.max(0, p.saleByWeight ? adjustWeightStock(p.stock, delta) : p.stock + delta) } : p,
            ),
            moves: [{ id: uid(), productId, kind, qty, date: today(), note, environment: getNetwork(),
              ...(opening ? {openingOrigin:'opening' as const,openingUnitCost:opening.unitCost,openingCurrency:d.settings.currency,openingDocument:opening.document.trim()} : {}) }, ...d.moves],
          }
        }),
      addContact: (c) => {
        const env = getNetwork()
        const id = uid()
        const { result, nextState } = addContactTransition(dataRef.current, c, env, id)
        if (!result.ok) return { ok: false, code: result.code, message: contactSaveMessage(result.code) }
        replace(nextState)
        return { ok: true, id }
      },
      updateContact: (id, patch) => {
        const env = getNetwork()
        const { result, nextState } = updateContactTransition(dataRef.current, id, patch, env)
        if (!result.ok) return { ok: false, code: result.code, message: contactSaveMessage(result.code) }
        replace(nextState)
        return { ok: true, id: result.id }
      },
      removeContact: (id) => undoable((d) => ({
        ...d,
        contacts: d.contacts.filter(c => c.id !== id || c.environment !== getNetwork()),
        supplierCostTables: d.supplierCostTables.filter(table => table.supplierId !== id || table.environment !== getNetwork()),
      }), t('Cadastro removido.', 'Record removed.')),
      // Livro-Caixa continua sendo a fonte do caixa. O razão acompanha na MESMA atualização de estado
      // (atômico dentro da memória) e nunca derruba o lançamento manual: erros viram eventos rejeitados na auditoria.
      addEntry: (e) => {
        if (isDateClosed(dataRef.current.ledger, e.date, getNetwork())) {
          toast.error(t('Período fechado: este mês está fechado e não aceita novos lançamentos. Reabra o período para lançar.', 'Closed period: this month is closed and does not accept new entries. Reopen the period to post.'))
          return { ok: false, reason: 'period_closed' }
        }
        // Defesa em profundidade (P4): categorias com supported: false não podem ser lançadas.
        if (isUnsupportedCategory(e.category)) {
          toast.error(t('Esta categoria não tem suporte contábil e não pode ser lançada. Escolha uma categoria válida.', 'This category has no accounting support and cannot be posted. Choose a valid category.'))
          return { ok: false, reason: 'unsupported_category' }
        }
        set((d) => {
          const entry = { ...e, currency: d.settings.currency, id: uid(), environment: getNetwork() }
          return { ...d, entries: [entry, ...d.entries], ledger: guardLedger(d, (ctx) => syncAdded(d.ledger, entry, ctx)) }
        })
        return { ok: true }
      },
      createLedgerAccount: (input) => runLedger((l, ctx) => chartOps.createAccount(l, input, ctx)),
      updateLedgerAccount: (code, patch) => runLedger((l, ctx) => chartOps.updateAccount(l, code, patch, ctx)),
      setLedgerAccountActive: (code, active) => runLedger((l, ctx) => chartOps.setAccountActive(l, code, active, ctx)),
      deleteLedgerAccount: (code) => runLedger((l, ctx) => chartOps.deleteAccount(l, code, ctx)),
      reviewLedgerItem: (input) => {
        const d = dataRef.current
        const ev = d.ledger.events.find((e) => input.itemKey === 'event:' + e.idempotencyKey)
        if (input.decision === 'confirmed' && ev && (ev.payload.txRef || ev.payload.txHash)) {
          // Direct receipts are posted by the verifier. A human review cannot create chain evidence.
          const op = d.treasuryOps.find((o) => o.status === 'confirmed' && o.receiptEvidence?.gatewayProof && o.reviewReason !== 'evidence_reused' && o.txHash &&
            referencesHash(String(ev.payload.txRef ?? ev.payload.txHash), o.txHash) && o.receiptEvidence.txHash.toLowerCase() === o.txHash.toLowerCase() &&
            o.receiptEvidence.chainId === gatewayChainIdOf(o.destChain ?? o.chain) && ev.currency === 'USDC' &&
            o.receiptEvidence.amountMinor === ev.amountMinor && o.receiptEvidence.accountId === o.accountId &&
            (o.kind === 'deposit' ? ev.payload.opId === o.id : o.accountId === ev.payload.accountId &&
              !!o.recipient && o.receiptEvidence.to.toLowerCase() === o.recipient.toLowerCase()))
          if (!op) return { ok: false, errors: ['invalid_review'] }
        }
        return runLedger((l, ctx) => reviewOps.recordReview(l, input, ctx))
      },
      recordLedgerFxRate: (input) => runLedger((l, ctx) => reviewOps.recordFxRate(l, input, ctx)),
      registerLedgerFee: (input) => runLedger((l, ctx) => registerFee(l, input, ctx)),
      confirmLedgerFee: (dedupeKey, patch) => runLedger((l, ctx) => confirmFee(l, dedupeKey, patch, ctx)),
      closeAccountingPeriod: (key) => runLedger((l, ctx) => closePeriod(l, key, getNetwork(), ctx)),
      reopenAccountingPeriod: (key, reason) => runLedger((l, ctx) => reopenPeriod(l, key, reason, getNetwork(), ctx)),
      setAccountingPeriodReview: (key) => runLedger((l, ctx) => setPeriodReview(l, key, getNetwork(), ctx)),
      reconcilePurchases: (ids) => {
        const wanted = new Set(ids)
        const mk = (d: AppData): Ctx => ({ now: new Date().toISOString(), actor: { id: d.settings.owner.trim() || 'local-user', kind: 'user' } })
        const plan = planPurchaseReconciliation(data).filter((i) => wanted.has(i.purchaseId))
        const out = applyPurchaseReconciliation(data.ledger, plan, mk(data))
        apply((d) => {
          const again = planPurchaseReconciliation(d).filter((i) => wanted.has(i.purchaseId))
          return { ...d, ledger: applyPurchaseReconciliation(d.ledger, again, mk(d)).ledger }
        }, false)
        return { ok: true as const, value: { posted: out.posted, duplicates: out.duplicates, rejected: out.rejected } }
      },
      recoverSaleCosts: review => {
        const current = dataRef.current
        if (!current.settings.owner.trim()) return undefined
        const recovered = documentSaleCosts(current, review, ledgerCtx(current))
        if (recovered && recovered.data !== current) replace(recovered.data)
        return recovered?.entryId
      },
      recoverOpeningStock: (id, cost, currency, document) => {
        const current = dataRef.current
        const next = recoverOpening(current, id, cost, currency, document, ledgerCtx(current))
        if (next === current) return false
        replace(next)
        return true
      },
      checkBurnFee: async (id,reads) => {
        const initial=dataRef.current
        const op=initial.treasuryOps.find(o=>o.id===id)
        if (!op || !reads && !op.monitorBurnFee) return false
        const evidence=reads ?? await readFeeReceipts(op)
        return (await persistRecovery(initial.ledger.orgId,current=>{
          const ctx=reads ? ledgerCtx(current) : {now:new Date().toISOString(),actor:{kind:'system' as const,id:'gateway-fee-verifier'}}
          const next=bookBurnFee(current,id,evidence,ctx)
          return {next,value:next!==current}
        })) ?? false
      },
      bookVerifiedGas: async (source, read, document) => (await persistRecovery(data.ledger.orgId, current => {
        const next = bookArcGas(current,source,read,document,ledgerCtx(current))
        return {next,value:next!==current}
      })) ?? false,
      noteSeparateSupplierPayment: async (id,document) => !!(await persistRecovery(data.ledger.orgId,current => {
        const next = documentSeparatePayment(current,id,document,ledgerCtx(current))
        return {next,value:next !== current}
      })),
      correctSupplierFunding: async (id,read,single,document) => !!(await persistRecovery(data.ledger.orgId,current => {
        const next = recoverSupplierFunding(current,id,read,single,document,ledgerCtx(current))
        return {next,value:next !== current}
      })),
      chooseSupplierRecipient: async (id,contactId) => !!(await persistRecovery(data.ledger.orgId,current => {
        const op = current.treasuryOps.find(o => o.id === id)
        const candidates = op && supplierRecipients(current,op.accountId,op.recipient ?? '',op.destChain ?? op.chain)
        if (!op || !candidates?.length || (contactId && !candidates.some(c => c.id === contactId))) return {next:current,value:false}
        if (op.recipientSupplierId === contactId) return {next:current,value:true}
        return {next:{...current,ledger:withAudit(current.ledger,ledgerCtx(current),'record.classified','recipient '+id+' · '+(contactId ?? 'ad_hoc')),
          treasuryOps:current.treasuryOps.map(o => o.id === id ? {...o,recipientSupplierId:contactId} : o)},value:true}
      })),
      recordPurchaseCash: async (id,amount) => !!(await persistRecovery(data.ledger.orgId,current => {
        const a = current.accounts.find(a => a.id === id && a.source === 'purchase' && a.kind === 'payable')
        if (!a) return {next:current,value:false}
        if(freightBill(current,id)){
          if(JSON.stringify(data.accounts.find(v=>v.id===id))!==JSON.stringify(a))return {next:current,value:false}
          const next=payFreight(current,id,amount??accountOutstanding(a),today(),ledgerCtx(current),cashLeg)
          return {next:next??current,value:!!next}
        }
        const change = settle(current,id,amount ?? accountOutstanding(a))
        const next = change === current ? current : autoPost(current,change,{today:today(),now:new Date().toISOString(),actorId:current.settings.owner || 'local-user'})
        return {next,value:next !== current}
      })),
      recoverSalary: async action => (await persistRecovery(data.ledger.orgId, current => {
        const next=recoverPayroll(current,action,ledgerCtx(current))
        return {next,value:next!==current}
      })) ?? false,
      recoverOperationalItem: async (action) => (await persistRecovery(data.ledger.orgId, current => {
        const next = recoverOperation(current, action, ledgerCtx(current))
        return {next, value:next !== current}
      })) ?? false,
      syncReceivedShipment: (id) => {
        const d = dataRef.current
        const next = recoverOperation(d, { kind: 'delivery', id }, ledgerCtx(d))
        if (next === d) return false
        replace(next)
        return true
      },
      correctSaleRecognition: (entryId) => {
        const d = dataRef.current
        const ledger = repairSale(d, entryId, ledgerCtx(d))
        if (ledger === d.ledger) return false
        replace({ ...d, ledger })
        return true
      },
      reconcileMissing: (keys) => {
        const wanted = new Set(keys)
        const mk = (d: AppData): Ctx => ({ now: new Date().toISOString(), actor: { id: d.settings.owner.trim() || 'local-user', kind: 'user' } })
        // Replanifica contra o snapshot autoritativo e aplica apenas os itens `ready` selecionados.
        const selected = planReconciliation(dataRef.current).filter((i) => i.status === 'ready' && wanted.has(i.key))
        const out = applyReconciliation(dataRef.current.ledger, selected, mk(dataRef.current))
        replace({ ...dataRef.current, ledger: out.ledger })
        return { ok: true as const, value: { posted: out.posted, duplicates: out.duplicates, rejected: out.rejected } }
      },
      setLedgerAdapter: (name, on) => set((d) => ({ ...d, ledger: setAdapterFlag(d.ledger, name, on, ledgerCtx(d)) })),
      updateEntry: (id, patch) => {
        const before = dataRef.current.entries.find((e) => e.id === id)
        if (!before) return { ok: false, reason: 'not_found' }
        if(protectedEntry(before))return rejectReceiptEdit()
        // Proteção (FIN-01.1): não editar lançamento de outro ambiente.
        if (before.environment && before.environment !== 'unassigned' && before.environment !== getNetwork()) {
          toast.error(t('Este lançamento pertence a outro ambiente e não pode ser editado aqui.', 'This entry belongs to another environment and cannot be edited here.'))
          return { ok: false, reason: 'wrong_environment' }
        }
        const after = { ...before, ...patch }
        // O ambiente de origem não pode ser alterado por patch comum (classificação é via setEntryEnvironment).
        if (after.environment !== before.environment) {
          toast.error(t('O ambiente do lançamento não pode ser alterado aqui.', 'The entry environment cannot be changed here.'))
          return { ok: false, reason: 'env_immutable' }
        }
        const financial = (['type', 'amount', 'date', 'category'] as const).some((k) => before[k] !== after[k])
        if (financial && (isDateClosed(dataRef.current.ledger, before.date, before.environment) || isDateClosed(dataRef.current.ledger, after.date, before.environment))) {
          toast.error(t('Período fechado: edições financeiras neste mês estão bloqueadas. Reabra o período para ajustar.', 'Closed period: financial edits in this month are blocked. Reopen the period to adjust.'))
          return { ok: false, reason: 'period_closed' }
        }
        set((d) => {
          const b = d.entries.find((e) => e.id === id)
          if (!b) return d
          const a = { ...b, ...patch }
          return { ...d, entries: d.entries.map((e) => (e.id === id ? a : e)), ledger: guardLedger(d, (ctx) => syncUpdated(d.ledger, b, a, ctx)) }
        })
        return { ok: true }
      },
      removeEntry: (id) => {
        const gone = dataRef.current.entries.find((e) => e.id === id)
        if (!gone) return { ok: false, reason: 'not_found' }
        if(protectedEntry(gone))return rejectReceiptEdit()
        if (gone.environment && gone.environment !== 'unassigned' && gone.environment !== getNetwork()) {
          toast.error(t('Este lançamento pertence a outro ambiente e não pode ser removido aqui.', 'This entry belongs to another environment and cannot be removed here.'))
          return { ok: false, reason: 'wrong_environment' }
        }
        if (isDateClosed(dataRef.current.ledger, gone.date, gone.environment)) {
          toast.error(t('Período fechado: este lançamento não pode ser removido. Reabra o período para ajustar.', 'Closed period: this entry cannot be removed. Reopen the period to adjust.'))
          return { ok: false, reason: 'period_closed' }
        }
        undoable((d) => {
          const g = d.entries.find((e) => e.id === id)
          return { ...d, entries: d.entries.filter((e) => e.id !== id), ledger: g ? guardLedger(d, (ctx) => syncRemoved(d.ledger, g, ctx)) : d.ledger }
        }, t('Lançamento removido.', 'Entry removed.'))
        return { ok: true }
      },
      setEntryEnvironment: (id, environment) => {
        const cur = dataRef.current.entries.find((e) => e.id === id)
        if (!cur) return { ok: false, reason: 'not_found' }
        if (cur.environment && cur.environment !== 'unassigned') return { ok: false, reason: 'already_classified' }
        // Rejeita classificação incompatível com a origem comprovada (vínculo inequívoco).
        const src = dataRef.current
        const srcEnv = cur.sourceKind === 'sale' ? src.sales.find((s) => s.id === cur.sourceId)?.environment : cur.sourceKind === 'account' ? src.accounts.find((a) => a.id === cur.sourceId)?.environment : cur.sourceKind === 'purchase' ? src.purchases.find((p) => p.id === cur.sourceId)?.environment : undefined
        if (srcEnv && srcEnv !== 'unassigned' && srcEnv !== environment) return { ok: false, reason: 'conflicting_evidence' }
        let applied = false
        set((d) => {
          const e = d.entries.find((x) => x.id === id)
          if (!e || (e.environment && e.environment !== 'unassigned')) return d
          applied = true
          return {
            ...d,
            entries: d.entries.map((x) => (x.id === id ? { ...x, environment } : x)),
            ledger: withAudit(d.ledger, ledgerCtx(d), 'record.classified', `entry ${id} classified as ${environment}`),
          }
        })
        return applied ? { ok: true } : { ok: false, reason: 'already_classified' }
      },
      addAccount: (a) => {
        if (isUnsupportedCategory(a.category)) {
          toast.error(t('Esta categoria não tem suporte contábil e não pode ser usada nesta conta. Escolha uma categoria válida.', 'This category has no accounting support and cannot be used in this bill. Choose a valid category.'))
          return ''
        }
        const id = uid()
        set((d) => ({ ...d, accounts: [{ ...a, id, status: 'open', source: a.source ?? 'manual', currency: a.currency ?? d.settings.currency, environment: getNetwork() }, ...d.accounts] }))
        return id
      },
      reverseSupplierCredit: async (id, eventId, reason) => {
        const environment = getNetwork()
        return (await persistRecovery(dataRef.current.ledger.orgId, current => {
          const next = reverseAppliedSupplierCredit(current, id, eventId, reason, environment, ledgerCtx(current))
          return { next, value: next !== current }
        })) === true
      },
      recordSupplierRefund: async (id, action) => {
        const environment = getNetwork()
        return (await persistRecovery(dataRef.current.ledger.orgId, current => {
          const next = updateSupplierRefund(current, id, action, environment, ledgerCtx(current))
          return { next, value: next !== current }
        })) === true
      },
      confirmSupplierCredit: async (id, amount, reference) => {
        const environment = getNetwork()
        return (await persistRecovery(dataRef.current.ledger.orgId, current => {
          const next = registerSupplierCredit(current, id, amount, reference, environment, ledgerCtx(current))
          return { next, value: next !== current }
        })) === true
      },
      applyCreditToPurchase: async (id, targetId, amount, operation) => {
        const environment = getNetwork()
        return (await persistRecovery(dataRef.current.ledger.orgId, current => {
          const next = applySupplierCredit(current, id, targetId, amount, operation, environment, ledgerCtx(current))
          return { next, value: next !== current }
        })) === true
      },
      resolvePurchaseDiscrepancy: async (id, input) => {
        const environment = getNetwork()
        const result = await persistRecovery(dataRef.current.ledger.orgId, current => {
          const next = decidePurchaseDiscrepancy(current, id, input, environment, new Date().toISOString())
          return { next, value: next !== current }
        })
        return result === true
      },
      updateAccount: (id, patch) => {
        const cur = dataRef.current.accounts.find((a) => a.id === id)
        if (!cur) {
          toast.error(t('Conta não encontrada.', 'Bill not found.'))
          return false
        }
        if (usedAccount(dataRef.current,id) && Object.keys(patch).some(k=>!['notes','dueDate'].includes(k) && patch[k as keyof Account]!==cur[k as keyof Account])) {
          toast.error(t('Despesa vinculada. Corrija o custo na ordem de serviço.', 'Linked expense. Correct the cost on its work order.'))
          return false
        }
        if (cur.source==='sale' && (['id','source','sourceId','contactId','amount','currency','kind','canceledAt','settlements','status','installments',...(cur.installments?.length?['dueDate'] as const:[])] as const)
          .some(k=>k in patch && patch[k]!==cur[k])) {
          toast.error(t('Preserve cliente, valores e parcelas da venda original.', 'Keep the original customer, amounts and installments.'))
          return false
        }
        if (cur.source === 'payroll' && (['id','source','employeeId','amount','currency','competence','payrollBeneficiary','kind','canceledAt'] as const)
          .some(key => key in patch && patch[key] !== cur[key])) return false
        const hasCredit = accountHasSupplierCredit(dataRef.current, cur)
        if (patch.supplierCredit !== undefined || patch.purchaseDiscrepancyHistory !== undefined ||
            ((hasCredit || cur.purchaseDiscrepancyHistory?.some(d => d.status === 'discounted')) &&
            (['amount', 'currency', 'source', 'sourceId', 'kind', ...(hasCredit ? ['contactId'] as const : [])] as const).some(key => patch[key] !== undefined && patch[key] !== cur[key]))) {
          toast.error(t('O ajuste e o vínculo da compra estão registrados no histórico.', 'The adjustment and purchase link are recorded in the history.'))
          return false
        }
        // O ambiente de origem é imutável em edições comuns (classificação é via setAccountEnvironment).
        if (patch.environment !== undefined && patch.environment !== cur.environment) {
          toast.error(t('O ambiente da conta não pode ser alterado aqui.', 'The bill environment cannot be changed here.'))
          return false
        }
        // Não editar obrigação de outro ambiente.
        if (cur.environment && cur.environment !== 'unassigned' && cur.environment !== getNetwork()) {
          toast.error(t('Esta conta pertence a outro ambiente e não pode ser editada aqui.', 'This bill belongs to another environment and cannot be edited here.'))
          return false
        }
        // Categoria válida e compatível com o tipo da obrigação (P8).
        if (patch.category !== undefined) {
          if (isUnsupportedCategory(patch.category)) {
            toast.error(t('Esta categoria não tem suporte contábil e não pode ser usada nesta conta.', 'This category has no accounting support and cannot be used in this bill.'))
            return false
          }
          const cat = categoryById(patch.category)
          const expectedKind = cur.kind === 'payable' ? 'expense' : 'income'
          if (cat && cat.kind !== expectedKind) {
            toast.error(t('A categoria não é compatível com o tipo desta conta.', 'The category is incompatible with this bill type.'))
            return false
          }
        }
        set((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, ...patch, environment: cur.environment } : a)) }))
        return true
      },
      setAccountEnvironment: (id, environment) => {
        const decision = canClassifyEnvironment(data.accounts.find((a) => a.id === id), data.treasuryOps, environment)
        if (!decision.ok) {
          toast.error(classifyReasonText(decision.reason))
          return { ok: false, reason: decision.reason }
        }
        // Revalida no estado mais recente e registra a decisão na trilha de auditoria do razão.
        set((d) => {
          const recheck = canClassifyEnvironment(d.accounts.find((a) => a.id === id), d.treasuryOps, environment)
          if (!recheck.ok) return d
          return {
            ...d,
            ledger: withAudit(d.ledger, ledgerCtx(d), 'account.classified', `account ${id} classified as ${environment}`),
            accounts: d.accounts.map((a) => (a.id === id ? { ...a, environment } : a)),
          }
        })
        return { ok: true }
      },
      setRecordEnvironment: (kind, id, environment) => {
        const record = entityRecord(data, kind, id)
        if (!record) {
          toast.error(t('Registro não encontrado.', 'Record not found.'))
          return { ok: false, reason: 'not_found' }
        }
        if (record.environment && record.environment !== 'unassigned') {
          toast.error(t('Este registro já tem ambiente definido.', 'This record already has an environment.'))
          return { ok: false, reason: 'already_classified' }
        }
        // Evidência conflitante: venda vinculada a uma conta de outro ambiente.
        if (kind === 'sale') {
          const sale = record as Sale
          const accEnv = sale.accountId ? data.accounts.find((a) => a.id === sale.accountId)?.environment : undefined
          if (accEnv && accEnv !== 'unassigned' && accEnv !== environment) {
            toast.error(t('Há evidência de outro ambiente para esta venda.', 'There is evidence of another environment for this sale.'))
            return { ok: false, reason: 'conflicting_evidence' }
          }
        }
        set((d) => {
          const cur = entityRecord(d, kind, id)
          if (!cur || (cur.environment && cur.environment !== 'unassigned')) return d
          const next = setEntityRecord(d, kind, id, environment)
          return { ...next, ledger: withAudit(next.ledger, ledgerCtx(next), 'record.classified', `${kind} ${id} classified as ${environment}`) }
        })
        return { ok: true }
      },
      settleAccount: (id, treasuryTx) => {
        const acc = data.accounts.find((a) => a.id === id)
        if (!acc || acc.status === 'paid') return linkedCost(dataRef.current,id) ? false : undefined
        if(!treasuryTx&&freightBill(dataRef.current,id))return settleFreight(id,accountOutstanding(acc))
        if (!treasuryTx && linkedCost(dataRef.current,id)) return settleLinked(id,accountOutstanding(acc))
        set((d) => settle(d, id, accountOutstanding(acc), treasuryTx))
      },
      settleAccountPartial: (id, amount, treasuryTx, instruction) => {
        if(instruction) return treasuryTx ? false : settleLinked(id,amount,instruction)
        const acc = data.accounts.find((a) => a.id === id)
        if (!acc || acc.status === 'paid') return linkedCost(dataRef.current,id) ? false : undefined
        if (!(amount > 0)) {
          toast.error(t('Informe um valor positivo.', 'Enter a positive amount.'))
          return linkedCost(dataRef.current,id) ? false : undefined
        }
        if (amount > accountOutstanding(acc)) {
          toast.error(t('Valor acima do saldo em aberto. Pagamento recusado.', 'Amount exceeds the outstanding balance. Payment rejected.'))
          return linkedCost(dataRef.current,id) ? false : undefined
        }
        if(!treasuryTx&&freightBill(dataRef.current,id))return settleFreight(id,amount)
        if (!treasuryTx && linkedCost(dataRef.current,id)) return settleLinked(id,amount)
        set((d) => settle(d, id, amount, treasuryTx))
      },
      removeAccount: (id) => {
        if (usedAccount(dataRef.current,id)) {
          toast.error(t('Preserve a conta vinculada ao custo.', 'Keep the bill linked to the cost.'))
          return
        }
        const account = dataRef.current.accounts.find(a => a.id === id)
        if (account?.source==='sale' && (account.installments || account.settlements?.length || dataRef.current.workOrders.some(o=>o.saleId===account.sourceId))) return
        if (account?.source === 'payroll') {
          toast.error(t('Preserve a folha lançada. Revise a obrigação na contabilidade.', 'Keep posted payroll. Review the obligation in accounting.'))
          return
        }
        if (account && accountHasSupplierCredit(dataRef.current, account)) {
          toast.error(t('A conta integra o histórico de crédito do fornecedor.', 'The bill is part of the supplier credit history.'))
          return
        }
        undoable(d => ({ ...d, accounts: d.accounts.filter(a => a.id !== id) }), t('Conta removida.', 'Bill removed.'))
      },
      preparePayment: (id, network) => {
        const acc = data.accounts.find((a) => a.id === id)
        if (!acc || acc.paymentNetwork === network) return
        // Bloqueia mudança de ambiente quando há intenção ativa (pendente/ambígua/revisão) em QUALQUER rede.
        if (inFlightIntentEnv(id, data.treasuryOps) !== null) {
          toast.error(t('Há um pagamento em processamento para esta obrigação. Acompanhe na reconciliação antes de trocar a rede.', 'There is a payment in progress for this obligation. Track it in reconciliation before changing the network.'))
          return
        }
        // A preparação respeita o ambiente de ORIGEM: uma obrigação Mainnet não pode ser preparada para Testnet
        // (e vice-versa) apenas alterando paymentNetwork. Obrigações sem ambiente definido não podem ser pagas.
        if (acc.environment && acc.environment !== 'unassigned' && acc.environment !== network) {
          toast.error(t('Esta obrigação pertence a outro ambiente financeiro e não pode ser preparada aqui.', 'This obligation belongs to another financial environment and cannot be prepared here.'))
          return
        }
        if (!acc.environment || acc.environment === 'unassigned') {
          toast.error(t('Esta obrigação ainda não tem ambiente financeiro definido. Revise a classificação antes de pagar.', 'This obligation has no financial environment defined yet. Review its classification before paying.'))
          return
        }
        set((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, paymentNetwork: network } : a)) }))
      },
      cancelAccount: (id) => {
        if (usedAccount(dataRef.current,id)){
          toast.error(t('Corrija o custo na ordem vinculada.', 'Correct the cost on the linked order.'))
          return {ok:false, reason:'linked_service_cost'}
        }
        const decision = canCancel(data.accounts.find((a) => a.id === id), data.treasuryOps)
        if (!decision.ok) {
          toast.error(cancelReasonText(decision.reason))
          return { ok: false, reason: decision.reason }
        }
        // Revalida no estado mais recente dentro do updater (defesa contra corrida entre renders).
        undoable((d) => {
          const recheck = canCancel(d.accounts.find((a) => a.id === id), d.treasuryOps)
          if (!recheck.ok) return d
          return { ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, canceledAt: today() } : a)) }
        }, t('Obrigação cancelada (arquivada).', 'Obligation canceled (archived).'))
        return { ok: true }
      },
      cancelAccounts: (ids) => {
        const canceled: string[] = []
        const refused: { id: string; reason: string }[] = []
        for (const id of ids) {
          if (usedAccount(dataRef.current,id)) { refused.push({id,reason:'linked_service_cost'}); continue }
          const decision = canCancel(data.accounts.find((a) => a.id === id), data.treasuryOps)
          if (decision.ok) canceled.push(id)
          else refused.push({ id, reason: decision.reason })
        }
        set((d) => {
          const valid = new Set(canceled)
          return { ...d, accounts: d.accounts.map((a) => (valid.has(a.id) && canCancel(a, d.treasuryOps).ok ? { ...a, canceledAt: today() } : a)) }
        })
        return { canceled, refused }
      },
      submitReceipt: input=>input.operationId ? submit(input) : {ok:false,code:'invalid'},
      recordOrderAdvance: input=>submit({...input,kind:'advance'}).ok,
      receiveAdministrative: input=>submit({...input,kind:'receivable'}).ok,
      reconcileWorkOrder: input=>{
        const d=dataRef.current
        const order=d.workOrders.find(o=>o.id===input.orderId&&o.environment===getNetwork())
        const next=order&&reviewStandalone(d,order,input,ledgerCtx(d))
        if(!next)return false
        replace({...next,ledger:withAudit(next.ledger,ledgerCtx(d),'record.classified','OS '+input.orderId+' · '+input.saleId+' · '+input.decision)})
        return true
      },
      manageOrder: (request) => {
        const d=dataRef.current
        const result=applyCost(d,request,ledgerCtx(d),cashLeg)
        if (!result.ok) return result.error
        if (result.next!==d) replace(result.next)
        return null
      },
      saveWorkOrder: (input, id) => {
        const d = dataRef.current
        const environment = getNetwork()
        const currency = d.settings.currency
        const current = id ? d.workOrders.find(item => item.id === id && item.environment === environment) : undefined
        const customer = d.contacts.find(item => item.id === input.customerId && item.kind === 'customer' && item.environment === environment)
        const amending=!!(current && input.amendment)
        const context=ledgerCtx(d)
        if ((input.plan && !validDates(input.plan)) || !validPurposes(input.items,amending,currency) || (input.amendment && !amending)) return false
        if (amending && current && (!canAmend(current)|| !input.amendment?.trim()||input.amendment.length>400||
            !hasPermission(context.actor.role,'posting.approve') || input.customerId!==current.customerId ||
            input.noCharge || input.estimates?.length || orderBalance(d,current).state!=='unbilled' ||
            current.costing?.rows.some(r=>r.actual&&['draft','posted'].includes(r.state))||
            current.progressLog?.some(log=>!input.items.some(i=>i.serviceId===log.serviceId&&i.qty>=log.completed))))return false
        if (current?.costing && (current.costing.orgId!==d.ledger.orgId || current.costing.rows.some(r=>r.state==='draft' && r.productId && input.items.some(i=>i.productId===r.productId)))) return false
        const description = input.description.trim()
        const employee = d.employees.find(e => e.id === input.employeeId && e.active && e.environment === environment)
        if (input.requestId && d.workOrders.some(o => o.requestId === input.requestId && o.id !== id)) return false
        if ((input.scheduled && !isValidIso(input.scheduled)) || (input.employeeId && !employee) ||
          (input.durationMinutes !== undefined && (!Number.isSafeInteger(input.durationMinutes) || input.durationMinutes <= 0)) ||
          (input.internalNotes?.length ?? 0) > 2000 || (input.instructions?.length ?? 0) > 2000 ||
          !validFiles(input.attachments ?? [])) return false
        if ((id && (!current || (!amending && current.status !== 'draft') || current.currency !== currency)) || !customer ||
            !description || description.length > 1000 || !input.items.length) return false

        const appointmentId = current?.appointmentId ?? input.appointmentId
        if (appointmentId !== undefined) {
          const appt = d.appointments.find(a => a.id === appointmentId && a.environment === environment)
          if (!appt || appt.saleId || appt.status !== 'completed' || appt.customerId !== customer.id ||
              !input.items.some(line => line.serviceId === appt.serviceId) ||
              d.workOrders.some(w => w.environment === environment && w.appointmentId === appointmentId && w.id !== id && w.status !== 'canceled')) return false
        }
        const lines: WorkOrderInput['items'] = []
        const keys = new Set<string>()
        for (const item of input.items) {
          const key = item.use ? 'allocation:'+item.use.id : orderItemKey(item)
          if (item.use?.mode === 'extra' && !item.price && !item.use.gift) return false
          if(item.task?.employeeId&&!d.employees.some(e=>e.active&&e.environment===environment&&e.id===item.task?.employeeId))return false
          if(item.productId && item.use && !d.products.some(p=>p.id===item.productId&&p.environment===environment&&p.unit===item.use?.unit))return false
          const catalogItem = item.serviceId !== undefined
            ? d.services.find(row => row.id === item.serviceId && row.environment === environment && row.active)
            : d.products.find(row => row.id === item.productId && row.environment === environment)
          if (!catalogItem || keys.has(key) || !Number.isSafeInteger(item.qty) || item.qty <= 0 ||
              !Number.isFinite(exactAmount(String(item.price), currency)) ||
              ('currency' in catalogItem && catalogItem.currency && catalogItem.currency !== currency)) return false
          // An enrolled service keeps its original material roles even if the catalog later changes.
          if(item.serviceId){
            const prior=current?.items.find(i=>i.serviceId===item.serviceId)
            const roles=prior?prior.task?.roles:('materials' in catalogItem?catalogItem.materials:undefined)
            if(roles?.some(role=>role.required&&!item.task?.roles.some(r=>r.id===role.id&&r.required&&r.qty===role.qty)))return false
          }
          const pricing = 'pricing' in catalogItem ? catalogItem.pricing : undefined
          if (pricing && pricing !== 'fixed' && (!(item.price > 0) ||
              (pricing === 'starting' && (catalogItem.price === undefined || item.price < catalogItem.price)))) return false
          keys.add(key)
          lines.push({ ...item, serviceCategory:item.serviceId ? catalogItem.category:undefined, pricing, name: catalogItem.name, description: 'description' in catalogItem ? catalogItem.description : undefined })
        }
        const total = saleTotal(lines, currency)
        if (total === null || total < 0 || (total===0 && !input.noCharge?.trim()))return false
        const order: WorkOrder = { ...current, noCharge:input.noCharge?.trim(), customerId:input.customerId, employeeId:input.employeeId, scheduled:current?.scheduled??input.scheduled,
          durationMinutes:input.durationMinutes, priority:input.priority, instructions:input.instructions, internalNotes:input.internalNotes, attachments:input.attachments,
          ...planPatch(current,input.plan,ledgerCtx(d)), ...(appointmentId ? { appointmentId } : {}), schema: 1, originalQuoteMinor:current?.originalQuoteMinor??String(fromNumber(current?.total??total,currency)),
          requestId: current?.requestId ?? input.requestId,
          history: current?.history ?? [{ status: 'draft', at: new Date().toISOString() }],
          employeeName: employee?.name, description, items: lines, total, currency, environment,
          id: current?.id ?? uid(), date: current?.date ?? today(), customerName: customer.name, status: 'draft' }
        if(!validBuilder(d,order)||(order.noCharge&&!hasPermission(context.actor.role,'posting.approve')))return false
        order.quoteRevisions = quoteRevisions(current, order, context.actor.id, context.now)
        if(amending&&current){
          if(advanceTotal(order)===null || !finalizedPrices(order) || current.quoteRevisions===order.quoteRevisions) return false
          order.status=current.status
          if(order.costing?.reviewed)order.costing={...order.costing,reviewed:undefined}
          order.amendments=[...(current.amendments??[]),{at:context.now,actor:context.actor.id,reason:input.amendment!.trim(),prior:snapshot(current),estimate:current.inventoryEstimate,status:current.status}]
          order.inventoryEstimate=lines.some(i=>i.productId)? captureStockQuote(d,order,context.now):undefined
          order.history=[...(order.history??[]),{status:'approved',at:context.now,reason:input.amendment!.trim()}]
        }
        let next={ ...d, workOrders: current ? d.workOrders.map(row => row === current ? order : row) : [...d.workOrders, order] }
        for(const draft of input.estimates??[]){
          if(draft.actual || !['labor','expense'].includes(draft.source)||next.workOrders.some(w=>w.costing?.rows.some(r=>r.id===draft.id)))return false
          const res=applyCost(next,{orderId:order.id,orgId:d.ledger.orgId,currency,revision:next.workOrders.find(w=>w.id===order.id)?.costing?.audit.length??0,action:{kind:'save',draft}},context)
          if(!res.ok)return false
          next=res.next
        }
        replace(amending?{...next,ledger:withAudit(next.ledger,context,'record.classified','OS '+order.id+' · '+input.amendment)}:next)
        return true
      },
      moveWorkOrder: (id, status, reason) => {
        const d = dataRef.current
        const order = d.workOrders.find(row => row.id === id && row.environment === getNetwork())
        const next = order && advanceOrder(order, status, new Date().toISOString(), reason, d.settings.accountingTimeZone, d)
        if (!next) return false
        if (next.appointmentId && order?.status === 'canceled' &&
            (!d.appointments.some(a => a.id === next.appointmentId && a.environment === next.environment && !a.saleId) ||
             d.workOrders.some(w => w.environment === next.environment && w.appointmentId === next.appointmentId && w.id !== next.id && w.status !== 'canceled'))) return false
        replace({ ...d, workOrders: d.workOrders.map(row => row === order ? next : row) })
        return true
      },
      saveAppointment: (input, id) => {
        const d = dataRef.current
        const environment = getNetwork()
        const current = id ? d.appointments.find(item => item.id === id && item.environment === environment) : undefined
        const customer = d.contacts.find(item => item.id === input.customerId && item.kind === 'customer' && item.environment === environment)
        const service = d.services.find(item => item.id === input.serviceId && item.environment === environment && item.active)
        const employee = d.employees.find(item => item.id === input.employeeId && item.environment === environment && item.active)
        const range = appointmentTime(input)
        if ((id && current?.status !== 'scheduled') || !customer || !service || (input.employeeId && !employee) || !range) return 'invalid'
        const conflict = d.appointments.some(item => {
          if (item.id === id || item.environment !== environment || item.status === 'canceled') return false
          const existing = appointmentTime(item)
          const sameParticipant = item.employeeId === input.employeeId || item.customerId === input.customerId
          return sameParticipant && existing && range.start < existing.end && existing.start < range.end
        })
        if (conflict) return 'conflict'
        const appointment: Appointment = { ...input, id: current?.id ?? uid(), environment,
          customerName: customer.name, serviceName: service.name, employeeName: employee?.name, status: 'scheduled' }
        replace({ ...d, appointments: current ? d.appointments.map(item => item === current ? appointment : item) : [...d.appointments, appointment] })
        return 'ok'
      },
      closeAppointment: (id, status) => {
        const d = dataRef.current
        const current = d.appointments.find(item => item.id === id && item.environment === getNetwork())
        if (current?.status !== 'scheduled') return false
        replace({ ...d, appointments: d.appointments.map(item => item === current ? { ...item, status } : item) })
        return true
      },
      saveService: (input, id) => {
        const d = dataRef.current
        const environment = getNetwork()
        const current = id ? d.services.find(service => service.id === id && service.environment === environment) : undefined
        const name = input.name.trim()
        const category = input.category?.trim() || undefined
        const description = input.description?.trim() || undefined
        const duration = input.durationMinutes
        const currency = current?.currency ?? d.settings.currency
        const mode = input.pricing ?? 'fixed'
        if ((input.materials!==undefined&&!validRoles(input.materials))||!['fixed','starting','quote'].includes(mode)) return false
        if (mode === 'quote' ? input.price !== undefined :
            typeof input.price !== 'number' || !Number.isFinite(exactAmount(String(input.price), currency)) ||
            (mode === 'starting' && input.price <= 0)) return false
        if ((id && !current) || !name || name.length > 120 || (category?.length ?? 0) > 80 ||
            (description?.length ?? 0) > 500 ||
            (duration !== undefined && (!Number.isSafeInteger(duration) || duration <= 0))) return false
        const service: CatalogService = { ...input, currency, name, category, description, id: current?.id ?? uid(), environment }
        replace({ ...d, services: current ? d.services.map(row => row === current ? service : row) : [...d.services, service] })
        return true
      },
      cancelSale: (id) =>
        undoable((d) => {
          const sale = d.sales.find((s) => s.id === id)
          if (!sale || sale.canceledAt) return d
          if(sale.items.some(i=>i.landedBasis&&d.products.find(p=>p.id===i.productId)?.cost!==i.landedBasis.unit)){
            toast.error(t('Custo médio alterado. Concilie a devolução antes de estornar.','Average cost changed. Reconcile this return before reversing.'))
            return d
          }
          if(sale.delivery){
            const shipment=d.shipments.find(s=>s.id===sale.delivery?.shipmentId)
            if(!shipment||!['cancelled','ready'].includes(shipment.status)||shipment.fulfillment||sale.delivery.billId||
               !sale.accountId||d.accounts.some(a=>a.id===sale.accountId&&(a.status==='paid'||a.settlements?.length))||
               isDateClosed(d.ledger,today(),sale.environment??getNetwork())){
              toast.error(t('Concilie entrega, recebimentos e conta de frete antes de estornar. Nada foi alterado.', 'Reconcile delivery, receipts and carrier bill before reversal. No records changed.'))
              return d
            }
          }
          if(d.workOrders.some(o=>o.saleId===sale.id&&(o.reviews?.some(r=>r.decision==='linked')||o.advances?.length||
            d.accounts.some(a=>a.id===sale.accountId&&a.settlements?.length)))) {
            toast.error(t('Revise os recebimentos e o histórico antes de qualquer estorno.', 'Review receipts and history before reversing.'))
            return d
          }
          let ledger = d.ledger
          if (sale.cogsRecoveryId) {
            const reversed = reverseDocumentedCogs(ledger,sale.id,sale.cogsRecoveryId,t('Cancelamento da venda','Sale cancellation'),ledgerCtx(d))
            if (!reversed.ok) throw Error('cogs_reversal_requires_review')
            ledger = reversed.ledger
          }
          const date = today()
          const acc = sale.accountId ? d.accounts.find((a) => a.id === sale.accountId) : undefined
          // Valor efetivamente recebido: venda a prazo/USDC → soma das liquidações; demais → caixa imediato (total).
          if (sale.accountId && !acc) {
            toast.error(t('Confira a conta vinculada antes de cancelar a venda.', 'Verify the linked account before canceling the sale.'))
            return d
          }
          const received = acc ? accountPaidAmount(acc) : sale.total
          const restored = sale.workOrderId ? physicalLines(sale.items) : sale.items
          const next: AppData = {
            ...d,
            ledger,
            sales: d.sales.map((s) => (s.id === id ? { ...s, canceledAt: date } : s)),
            ...(sale.delivery?{shipments:d.shipments.map(s=>s.id===sale.delivery?.shipmentId&&s.status==='ready'
              ?{...s,status:'cancelled' as const,updatedAt:new Date().toISOString(),events:[...s.events,logistics.event({kind:'status',at:new Date().toISOString(),toStatus:'cancelled',description:sale.id,actor:actor()})]}:s)}:{}),
            products: d.products.map((p) => {
              const it = restored.find((i) => i.productId === p.id)
              return it ? { ...p, stock: it.quantityUnit === 'kg' ? adjustWeightStock(p.stock, it.qty) : p.stock + it.qty } : p
            }),
            moves: [
              ...restored.flatMap((i) => i.productId === undefined ? [] : [{
                id: uid(),
                productId: i.productId,
                kind: 'in' as const,
                qty: i.qty,
                date,
                environment: sale.environment,
                note: t(`Cancelamento da venda ${sale.id}`, `Sale ${sale.id} canceled`),
              }]),
              ...d.moves,
            ],
          }
          if (acc && acc.status === 'open') next.accounts = d.accounts.filter((a) => a.id !== acc.id)
          if (received > 0) {
            next.entries = [
              {
                id: uid(),
                date,
                type: 'out',
                category: CAT_SALES,
                description: t(`Estorno da venda para ${sale.customerName}`, `Refund of sale to ${sale.customerName}`),
                amount: received,
                environment: sale.environment ?? 'unassigned',
                sourceKind: 'sale',
                sourceId: sale.id,
              },
              ...d.entries,
            ]
          }
          return next
        }, t('Venda cancelada. Estoque e caixa foram ajustados.', 'Sale canceled. Stock and cash were adjusted.')),
      recordSale: (input) => {
        const env = getNetwork()
        let result: SaleResult = { ok: false }
        // Toda a validação e a mutação acontecem DENTRO do updater, contra o estado autoritativo
        // (dataRef.current via `apply`): nada de snapshot desatualizado. Execução atômica.
        apply((d) => {
          const workOrder = input.workOrderId === undefined ? undefined : d.workOrders.find(item =>
            item.id === input.workOrderId && item.environment === env)
          if (input.workOrderId !== undefined && (!workOrder || workOrder.noCharge || workOrder.status !== 'completed' || workOrder.saleId || !finalizedPrices(workOrder) ||
              d.sales.some(s => s.environment === env && s.workOrderId === workOrder.id) ||
              (input.method === 'prazo' && input.dueDate !== undefined && !isValidIso(input.dueDate)) ||
              input.appointmentId !== undefined || workOrder.customerId !== input.customerId || workOrder.currency !== d.settings.currency ||
              !d.contacts.some(item => item.id === workOrder.customerId && item.kind === 'customer' && item.environment === env))) {
            toast.error(t('A ordem de serviço não está disponível para cobrança.', 'The work order is unavailable for billing.'))
            return d
          }
          if (workOrder && (!d.ledger.flags.adapters.sales || isDateClosed(d.ledger, today(), env))) {
            toast.error(t('Revise a integração de vendas e o período contábil antes de faturar.', 'Review sales posting and the accounting period before invoicing.'))
            return d
          }
          const appointmentId = workOrder?.appointmentId ?? input.appointmentId
          const appointment = appointmentId === undefined ? undefined : d.appointments.find(item =>
            item.id === appointmentId && item.environment === env)
          if (appointmentId !== undefined && (!appointment || appointment.status !== 'completed' || appointment.saleId ||
              d.workOrders.some(o => o.environment === env && o.appointmentId === appointmentId && o.id !== workOrder?.id && o.status !== 'canceled') ||
              appointment.customerId !== input.customerId || !(workOrder?.items ?? input.items).some(item => item.serviceId === appointment.serviceId) ||
              !d.contacts.some(item => item.id === appointment.customerId && item.kind === 'customer' && item.environment === env))) {
            toast.error(t('Confira o atendimento, o cliente e o serviço antes de registrar a venda.', 'Check the appointment, customer, and service before recording the sale.'))
            return d
          }
          // Idempotência por intenção: a mesma chave não gera duas vendas.
          if (input.intentId && d.sales.some((s) => s.intentId === input.intentId)) {
            toast.error(t('Operação já registrada.', 'Operation already recorded.'))
            return d
          }
          // Consolida produtos repetidos: a quantidade TOTAL por produto é validada contra o estoque.
          const grouped = new Map<string, SaleInput['items'][number]>()
          const weightedProducts = new Set(d.products.filter(p => p.saleByWeight && p.unit === 'kg').map(p => p.id))
          for (const it of workOrder?.items ?? input.items) {
            const weighted = it.serviceId === undefined && it.productId !== undefined && weightedProducts.has(it.productId)
            if (weighted && (weightInGrams(it.qty) === null || it.qty <= 0)) {
              toast.error(t('Quantidade inválida no pedido. Revise o carrinho.', 'Invalid quantity in the order. Review the cart.'))
              return d
            }
            const key = JSON.stringify([it.productId, it.serviceId])
            const previous = grouped.get(key)
            grouped.set(key, previous ? { ...previous, qty: weighted ? adjustWeightStock(previous.qty, it.qty) : previous.qty + it.qty } : it)
          }
          // Keep negotiated rows distinct but validate and issue the combined physical quantity.
          const checkout = workOrder?.items ?? [...grouped.values()]
          const customer = d.contacts.find((c) => c.id === input.customerId)
          if (customer && customer.environment && customer.environment !== env) {
            toast.error(t('Há cliente de outro ambiente neste pedido. Revalide o carrinho.', 'This order has a customer from another environment. Revalidate the cart.'))
            return d
          }
          const date = today()
          const items: SaleItem[] = []
          for (const line of checkout) {
            const { productId, serviceId, qty, price } = line
            const weighted = serviceId === undefined && productId !== undefined && weightedProducts.has(productId)
            if (qty <= 0 || (weighted ? weightInGrams(qty) === null : !Number.isSafeInteger(qty))) {
              toast.error(t('Quantidade inválida no pedido. Revise o carrinho.', 'Invalid quantity in the order. Review the cart.'))
              return d
            }
            if (serviceId !== undefined) {
              const service = d.services.find(row => row.id === serviceId && row.environment === env && (row.active || !!workOrder))
              if (!service || (!workOrder && ((service.pricing ?? 'fixed') !== 'fixed' || service.price === undefined || price !== service.price || (service.currency && service.currency !== d.settings.currency)))) {
                toast.error(t('O serviço está indisponível ou o preço mudou. Revise o carrinho.', 'The service is unavailable or its price changed. Review the cart.'))
                return d
              }
              items.push({ serviceId, name: workOrder?.items.find(item => item.serviceId === serviceId)?.name ?? service.name, qty, price, cost: 0 })
              continue
            }
            const p = d.products.find((x) => x.id === productId)
            if (!p) {
              toast.error(t('Produto não encontrado neste ambiente. Revise o carrinho.', 'Product not found in this environment. Review the cart.'))
              return d
            }
            if (p.environment && p.environment !== env) {
              toast.error(t('Há produtos de outro ambiente neste pedido. Revalide o carrinho.', 'This order has products from another environment. Revalidate the cart.'))
              return d
            }
            if ((grouped.get(JSON.stringify([productId,undefined]))?.qty ?? qty) > p.stock) {
              toast.error(t(`Estoque insuficiente para "${p.name}". Disponíveis: ${p.stock}.`, `Insufficient stock for "${p.name}". Available: ${p.stock}.`))
              return d
            }
            const basis = costInCurrency(d, p, d.settings.currency, date)
            items.push({ productId: p.id, name: workOrder?.items.find(item => item.productId === productId)?.name ?? p.name, qty, price: price ?? p.price, cost: basis?.unit ?? 0, ...(!basis ? { costPending: true as const } : basis.fxId ? {costFxId: basis.fxId} : {}), ...(weighted ? { quantityUnit: 'kg' as const } : {}) })
          }
          if(!issueLanded(d,items,d.settings.currency)){
            toast.error(t('Confira o custo e o saldo do estoque antes de vender.','Reconcile inventory cost and quantity before selling.'))
            return d
          }
          const costPending = items.some(item => item.costPending)
          const delivery=input.delivery&&prepareFreight(d,input.delivery,env,date)
          if(typeof delivery==='string'){
            toast.error(t('Revise o frete e o documento de entrega.', 'Check the charge and delivery document.'))
            return d
          }
          const charge=BigInt(delivery?.charge??'0')
          const terms=workOrder?checkoutTerms(d,workOrder,input.terms,date,charge):null
          if((input.terms&&!workOrder)||(workOrder&&(!terms ||
              ((terms.advanced>0n||input.terms?.receipt||input.terms?.installments) && input.method!=='prazo' && !(input.method==='usdc' && !input.terms?.receipt&&!input.terms?.installments&&terms.balance>0n))))){
            toast.error(t('Revise a cobrança, os adiantamentos e as parcelas.', 'Review billing, advances and installments.'))
            return d
          }
          const saleId = uid()
          if (workOrder) {
            for (const [index,item] of items.entries()) {
              const source = workOrder.items[index]
              if(source.use)item.use=source.use
              if (source?.discount) item.discount = source.discount
              if (source?.description) item.description = source.description
            }
          }
          const net = saleTotal(items, d.settings.currency)
          const total=net===null||!charge?net:addExact(net,charge,d.settings.currency)
          const cogs = costPending ? 0 : merchandiseValue(items.map((i) => ({ quantity: i.qty, unitValue: i.cost })), d.settings.currency, true)
          if (total === null || cogs === null || (workOrder && net !== workOrder.total)) {
            toast.error(t('Valor não representável na moeda da venda.', 'Amount cannot be represented in the sale currency.'))
            return d
          }
          const customerName = workOrder?.customerName ?? customer?.name ?? t('Consumidor final', 'Walk-in customer')
          const physical=workOrder?physicalLines(items):items
          const next: AppData = {
            ...d,
            products: d.products.map((p) => {
              const it = physical.find((i) => i.productId === p.id)
              return it ? { ...p, stock: Math.max(0, it.quantityUnit === 'kg' ? adjustWeightStock(p.stock, -it.qty) : p.stock - it.qty) } : p
            }),
            moves: [...physical.flatMap((i) => i.productId === undefined ? [] : [{ id: uid(), productId: i.productId, kind: 'out' as const, qty: i.qty, date, ...(workOrder||delivery ? { saleId } : {}), note: t(`Venda ${saleId}`, `Sale ${saleId}`), environment: env }]), ...d.moves],
          }
          let accountId: string | undefined
          // USDC e a prazo geram uma OBRIGAÇÃO a receber (não caixa imediato). USDC aguarda a Treasury confirmar o recebimento.
          if (input.method === 'prazo' || input.method === 'usdc') {
            accountId = uid()
            const acc: Account = {
              id: accountId,
              kind: 'receivable',
              description: t(`Venda ${input.method === 'usdc' ? 'em USDC' : 'a prazo'} (${items.length} ${items.length === 1 ? 'item' : 'itens'})`, `Sale ${input.method === 'usdc' ? 'in USDC' : 'on credit'} (${items.length} ${items.length === 1 ? 'item' : 'items'})`),
              contactId: customer?.id,
              contactName: customerName,
              amount: total,
              ...(input.terms?.installments?.length?{installments:input.terms.installments}:{}),
              dueDate: input.terms?.installments?.[0]?.dueDate??input.dueDate ?? addDays(date, input.method === 'usdc' ? 1 : 30),
              category: CAT_SALES,
              status: 'open',
              source: 'sale',
              ...(workOrder ? { documentNumber: 'OS-' + workOrder.id, issuedAt: date } : {}),
              sourceId: saleId,
              currency: d.settings.currency,
              environment: env,
            }
            next.accounts = [acc, ...d.accounts]
          } else {
            next.entries = [
              { id: uid(), date, type: 'in', category: CAT_SALES, description: t(`Venda para ${customerName} (${input.method})`, `Sale to ${customerName} (${input.method})`), amount: total, currency: d.settings.currency, environment: env, sourceKind: 'sale', sourceId: saleId },
              ...d.entries,
            ]
          }
          const sale: Sale = { ...(delivery?{delivery}:{}), ...(costPending ? { cogsStatus: 'pending_review' as const } : {}), currency: d.settings.currency, id: saleId, date, customerId: customer?.id, customerName, items, total, cogs, method: input.method, accountId, environment: env, ...(input.intentId ? { intentId: input.intentId, intentPayload: saleIntent(input) } : {}) }
          if (workOrder) {
            sale.workOrderId = workOrder.id
            next.workOrders = d.workOrders.map(row => row === workOrder ? { ...row, saleId,
              history: [...(row.history ?? []), { status: 'invoiced' as const, at: new Date().toISOString() }] } : row)
          }
          if (appointment) {
            sale.appointmentId = appointment.id
            next.appointments = d.appointments.map(item => item === appointment ? { ...item, saleId } : item)
          }
          next.sales = [sale, ...d.sales]
          const ctx=ledgerCtx(d)
          let posted=delivery?postTrade(d,next,sale,delivery,ctx,cashLeg):autoPost(d,next,{today:date,actorId:ctx.actor.id,now:ctx.now})
          if(!posted){
            toast.error(t('Frete não contabilizado. Verifique contas e período. Venda não registrada.', 'Freight posting failed. Check accounts and period. Sale not saved.'))
            return d
          }
          if(workOrder){
            const event=posted.ledger.events.find(e=>e.type==='sale.recorded'&&e.source.recordId===saleId&&e.environment===env)
            if(!event||!billingJournal(posted.ledger,event))return d
            if(accountId && terms && (terms.advanced>0n||terms.receipt)){
              if(!d.ledger.flags.adapters.payables)return d
              const applied=postApplications(posted,workOrder,posted.accounts[0],ctx,date)
              if(!applied)return d
              posted=applied
              if(terms.receipt){
                const received=applyAdministrative(posted,{id:posted.accounts[0].id, kind:'receivable',
                  receipt:terms.receipt,expected:String(accountOutstandingMinor(posted.accounts[0]))},true).next
                if(!received)return d
                posted=received
              }
              if(accountOutstandingMinor(posted.accounts[0])!==terms.balance)return d
            }
          }
          result = { ok: true, saleId, ...(accountId ? { accountId } : {}) }
          return posted
        },false)
        return result
      },
      saveSupplierCostTable: (table) => {
        const d = dataRef.current
        const env = getNetwork()
        const product = d.products.find(p => p.id === table.productId && p.environment === env)
        const supplier = d.contacts.find(c => c.id === table.supplierId && c.kind === 'supplier' && c.environment === env)
        if (!product || !supplier || table.environment !== env || table.unit !== product.unit || table.currency !== d.settings.currency) {
          toast.error(t('Confira o fornecedor, o produto, a unidade e a moeda desta tabela.', 'Check the supplier, product, unit and currency for this table.'))
          return false
        }
        const error = tierValidationError(table.tiers)
        if (error) {
          toast.error(t(...error))
          return false
        }
        const tables = d.supplierCostTables.filter(row => row.environment !== env || row.productId !== product.id || row.supplierId !== supplier.id)
        if (table.tiers.length) {
          const tiers = table.tiers.map(tier => ({ ...tier })).sort((a, b) => a.minQty - b.minQty)
          tables.push({ ...table, tiers })
        }
        replace({ ...d, supplierCostTables: tables })
        return true
      },
      confirmInbound:(id,input)=>{
        const d=dataRef.current
        const env=getNetwork()
        const p=d.purchases.find(r=>r.id===id&&r.environment===env)
        const old=p?.inbound
        if(!p?.awaitsReceipt||p.stockPosted||!old?.terms.deferred||old.id!==input.id||old.org!==d.ledger.orgId||
          old.terms.currency!==input.currency||input.deferred||d.receipts.some(r=>r.purchaseId===p.id)||
          !d.shipments.some(s=>s.tradeFreightId===old.id&&s.id===old.shipmentId&&s.status==='ready'&&s.orderRef?.id===p.id))return false
        const f=prepareFreight({...d,purchases:d.purchases.filter(r=>r!==p)},input,env,today(),{lines:p.items,supplier:p.supplierName})
        if(typeof f==='string'||invoiceFreight(f))return false
        f.review={proposal:old.terms,at:today(),by:actor()}
        const updated={...p,inbound:f}
        const result=postTrade(d,{...d,purchases:d.purchases.map(v=>v===p?updated:v)},updated,f,ledgerCtx(d),cashLeg)
        if(!result)return false
        replace(result)
        return true
      },
      recordPurchase: (input) => {
        const env = getNetwork()
        let recorded = false
        // Validação e mutação DENTRO do updater (estado autoritativo) — nada de snapshot desatualizado.
        apply((d) => {
          // Idempotência por intenção: a mesma chave não gera duas compras.
          if (input.intentId && d.purchases.some((p) => p.intentId === input.intentId)) {
            toast.error(t('Operação já registrada.', 'Operation already recorded.'))
            return d
          }
          const supplier = d.contacts.find(c => c.id === input.supplierId && (!c.environment || c.environment === env))
          if (!supplier && d.contacts.some(c => c.id === input.supplierId)) {
            toast.error(t('Fornecedor de outro ambiente nesta compra.', 'Supplier from another environment in this purchase.'))
            return d
          }
          if (input.items.length === 0) {
            toast.error(t('A compra não possui itens.', 'The purchase has no items.'))
            return d
          }
          // Valida cada linha — nunca converte valor inválido em zero.
          const products = new Map(d.products.filter(p => !p.environment || p.environment === env).map(p => [p.id, p]))
          for (const it of input.items) {
            if (!products.has(it.productId)) {
              toast.error(t('Produto não encontrado neste ambiente. Revise a compra.', 'Product not found in this environment. Review the purchase.'))
              return d
            }
            const product = products.get(it.productId)!
            const weighted = product.saleByWeight && product.unit === 'kg'
            const pack = it.packaging && unpackPurchase(it.packaging)
            if (it.packaging && (!weighted || !pack || pack.qty !== it.qty || pack.cost !== it.cost)) {
              toast.error(t('Embalagem inválida na compra.', 'Invalid purchase package.'))
              return d
            }
            if (!Number.isFinite(it.qty) || it.qty <= 0 || (weighted && weightInGrams(it.qty) === null)) {
              toast.error(t('Quantidade inválida na compra.', 'Invalid quantity in the purchase.'))
              return d
            }
            if (!Number.isFinite(it.cost) || it.cost < 0) {
              toast.error(t('Custo inválido na compra.', 'Invalid cost in the purchase.'))
              return d
            }
          }
          const date = today()
          const now = new Date().toISOString()
          const base = merchandiseValue(input.items.map(purchaseMoneyLine), d.settings.currency)
          const inbound=input.freight&&prepareFreight(d,input.freight,env,date,{lines:input.items,supplier:supplier?.name??''})
          if(typeof inbound==='string'){
            toast.error(t('Revise o frete, a alocação e o documento.','Review freight, allocation and document.'))
            return d
          }
          const total=base===null||!inbound?base:addExact(base,invoiceFreight(inbound),d.settings.currency)
          if (total === null) {
            toast.error(t('Valor não representável na moeda da compra.', 'Amount cannot be represented in the purchase currency.'))
            return d
          }
          if(capital(inbound)&&input.items.some(i=>{
            const p=products.get(i.productId)!
            return p.stock>0&&!costInCurrency(d,p,d.settings.currency,date)
          })){
            toast.error(t('Concilie a moeda do estoque anterior antes de incorporar o frete.', 'Reconcile existing stock currency before capitalizing freight.'))
            return d
          }
          const name = supplier?.name ?? t('Fornecedor avulso', 'One-off supplier')
          const awaiting = !!input.awaitReceipt
          if(inbound?.terms.deferred&&!awaiting)return d
          const purchaseId = receiving.nextPurchaseId(d.purchases)
          // Consolida produtos repetidos: soma quantidade e valor total por produto (integridade do estoque/custo).
          const consolidated = new Map<string, { qty: number; value: number }>()
          for (const [index,it] of input.items.entries()) {
            const cur = consolidated.get(it.productId) ?? { qty: 0, value: 0 }
            cur.qty = products.get(it.productId)?.saleByWeight ? adjustWeightStock(cur.qty, it.qty) : cur.qty + it.qty
            const amount = purchaseMoneyLine(it)
            const share=inbound?.shares?.[index]
            if(share){
              const sum=addExact(cur.value,BigInt(share.goods)+(capital(inbound)?BigInt(share.freight):0n),d.settings.currency)
              if(sum===null||exact(BigInt(share.goods)+BigInt(share.freight),d.settings.currency)===null)return d
              cur.value=sum
            }else cur.value += amount.quantity * amount.unitValue
            consolidated.set(it.productId, cur)
          }
          const purchaseItems = input.items.map((i) => {
            const p = products.get(i.productId)
            return { productId: i.productId, name: p?.name ?? '', sku: p?.sku ?? '', qty: i.qty, cost: i.cost,
              ...(p?.saleByWeight && p.unit === 'kg' ? { quantityUnit: 'kg' as const } : {}),
              ...(i.packaging ? { packaging: { ...i.packaging } } : {}) }
          })
          const description = t(`Compra de mercadorias - ${name}`, `Merchandise purchase - ${name}`)
          // "Pago agora" NÃO é liquidado automaticamente: vira uma conta a pagar (aberta) que só é baixada
          // quando houver liquidação real (tesouraria ou registro de pagamento). Vencimento = hoje.
          const payable: Account = {
            id: uid(),
            kind: 'payable',
            description,
            contactId: supplier?.id,
            contactName: name,
            amount: total,
            dueDate: input.paidNow ? date : input.dueDate,
            category: CAT_PURCHASE,
            status: 'open',
            source: 'purchase',
            sourceId: purchaseId,
            currency: d.settings.currency,
            environment: env,
          }
          const next: AppData = {
            ...d,
            // Fluxo padrão: a compra soma o estoque na hora. Aguardando recebimento: o estoque só entra no recebimento.
            products: awaiting
              ? d.products
              : d.products.map((p) => {
                  if (p !== products.get(p.id)) return p
                  const c = consolidated.get(p.id)
                  // Custo médio ponderado móvel (nunca o último custo; consolida linhas repetidas).
                  return c ? { ...p, stock: p.saleByWeight ? adjustWeightStock(p.stock, c.qty) : p.stock + c.qty, ...addAcquisition(d, p, c.qty, c.value, d.settings.currency, date) } : p
                }),
            moves: awaiting
              ? d.moves
              : [
                  ...input.items.map((i,k) => ({ id: uid(), purchaseId,
                    ...(inbound?.shares?{freightMinor:inbound.shares[k].freight,costAddedMinor:capital(inbound)?inbound.shares[k].freight:'0'}:{}), productId: i.productId, kind: 'in' as const, qty: i.qty, date, note: t(`Compra de ${name}`, `Purchase from ${name}`), environment: env })),
                  ...d.moves,
                ],
            purchases: [
              {
                id: purchaseId,
                date,
                supplierId: supplier?.id,
                supplierName: name,
                items: purchaseItems,
                ...(inbound?{inbound}:{}),
                total,
                currency: d.settings.currency,
                stockPosted: !awaiting,
                awaitsReceipt: awaiting,
                createdAt: now,
                environment: env,
                ...(input.intentId ? { intentId: input.intentId } : {}),
              },
              ...d.purchases,
            ],
            accounts: [payable, ...d.accounts],
            // "Aguardar recebimento": cria automaticamente uma remessa de entrada na Logística Global.
            shipments: awaiting
              ? [receiving.awaitingReceiptShipment(d, { id: purchaseId, supplierName: name, items: purchaseItems, total }, now, env), ...d.shipments]
              : d.shipments,
          }
          if(inbound){
            const posted=postTrade(d,next,next.purchases[0],inbound,ledgerCtx(d),cashLeg)
            if(!posted){
              toast.error(t('Falha na contabilização. Revise o período e o plano de contas. Compra não registrada.','Posting failed. Check period and chart. Purchase not saved.'))
              return d
            }
            recorded=true
            return posted
          }
          recorded = true
          return next
        },!input.freight)
        return recorded
      },
      addEmployee: (e) => {
        const env = getNetwork()
        const id = uid()
        const { result, nextState } = addEmployeeTransition(dataRef.current, e, env, id)
        if (!result.ok) return { ok: false, code: result.code, message: employeeSaveMessage(result.code) }
        replace(nextState)
        return { ok: true, id }
      },
      updateEmployee: (id, patch) => {
        const env = getNetwork()
        const { result, nextState } = updateEmployeeTransition(dataRef.current, id, patch, env)
        if (!result.ok) return { ok: false, code: result.code, message: employeeSaveMessage(result.code) }
        replace(nextState)
        return { ok: true, id: result.id }
      },
      removeEmployee: (id) => undoable((d) => ({ ...d, employees: d.employees.filter((e) => e.id !== id) }), t('Funcionário removido.', 'Employee removed.')),
      runPayroll: (month, dueDate, selected) => {
        const d = dataRef.current
        if (!isValidIso(dueDate)) return 0
        const rows = pendingPayroll(d, getNetwork(), month, selected)
        if (!rows.length) return 0
        const accs: Account[] = rows.map(e => ({
            id: uid(),
            kind: 'payable',
            description: t(`Salário ${e.name} - ${month}`, `Salary ${e.name} - ${month}`),
            contactName: e.name, amount: e.salary, dueDate, category: CAT_PAYROLL, status: 'open',
            source: 'payroll', competence: month, payrollBeneficiary: e.wallet,
            currency: e.salaryCurrency ?? d.settings.currency, environment: getNetwork(), employeeId: e.id,
        }))
        const next = autoPost(d, { ...d, accounts: [...accs, ...d.accounts] }, {
          today: today(), actorId: d.settings.owner.trim() || 'local-user', now: new Date().toISOString(),
        })
        // A closed period or missing posting must not leave a partial batch in accounts payable.
        if (accs.some(a => !salaryPosting(next, a))) return 0
        replace(next)
        return accs.length
      },
      addRequest: (r) => {
        const id = uid()
        set((d) => ({ ...d, requests: [{ ...r, id, status: 'open', createdAt: new Date().toISOString() }, ...d.requests] }))
        return id
      },
      updateRequest: (id, patch) =>
        set((d) => ({
          ...d,
          requests: d.requests.map((r) => {
            if (r.id !== id) return r
            // Cobranças gateway_direct têm campos financeiros IMUTÁVEIS após a criação:
            // valor, destinatário, depositor, via, chain e vínculo da obrigação não podem mudar.
            if (r.paymentRail === 'gateway_direct') {
              const allowed: Partial<PaymentRequest> = { ...patch }
              for (const k of GATEWAY_DIRECT_IMMUTABLE_FIELDS) delete allowed[k]
              if (r.status !== 'open' || allowed.status !== 'canceled') delete allowed.status
              return { ...r, ...allowed }
            }
            return { ...r, ...patch }
          }),
        })),
      receiveRequest: (id, txHash, payer, explorerUrl) =>
        set((d) => {
          const r = d.requests.find((x) => x.id === id)
          if (!r || r.status !== 'open') return d
          // Cobrança Circle Gateway (ou antiga apontando para o GatewayWallet) exige verificação independente.
          if (requiresGatewayVerification(r)) return d
          let next: AppData = {
            ...d,
            requests: d.requests.map((x) => (x.id === id ? { ...x, status: 'paid', txHash, payer, explorerUrl, paidAt: new Date().toISOString() } : x)),
          }
          // Liquida exatamente o valor recebido (r.fiatAmount), nunca o saldo em aberto inteiro.
          const acc = d.accounts.find((a) => a.id === r.accountId && a.status === 'open')
          if (acc) {
            next = settle(next, r.accountId, r.fiatAmount, explorerUrl, false, 'usdc_wallet')
          }
          // Sem obrigação aberta: o recebimento fica preservado na cobrança (paga) e vai para a conciliação
          // — nenhuma entrada de caixa genérica é fabricada.
          return next
        }),
      receiveGatewayDirect: (id, hash, _payer, url, read) => {
        const result = applyGatewayReceipt(dataRef.current, id, hash, url, read)
        replace(result.next)
        return result.value
      },
      recoverGatewayCredit: async (id, hash, url, read) =>
        (await persistRecovery(data.ledger.orgId, d => applyGatewayReceipt(d,id,hash,url,read))) ?? {ok:false, reason:'storage_unavailable'},
      // Logística: as regras ficam em lib/logistics.ts. Aqui só se valida no estado atual e aplica no próximo.
      // Remessas não alteram estoque nem financeiro.
      createShipment: (input) => runShipmentOp((d, now) => logistics.createShipment(d, input, now, actor(), getNetwork())),
      trackIncident: (id, reason, patch) => {
        const d = dataRef.current
        const s = d.shipments.find(row => row.id === id && row.environment === getNetwork())
        if (!s) return false
        if (patch.assignee && patch.assignee !== 'owner' && !d.employees.some(e => e.environment === s.environment && e.id === patch.assignee)) return false
        const followUp = updateIncidentFollowUp(s, reason, d.receipts, patch, new Date().toISOString())
        const updated = { ...s, incidentFollowUp: { ...s.incidentFollowUp, [reason]: followUp } }
        replace({ ...d, shipments: d.shipments.map(row => row === s ? updated : row) })
        return true
      },
      updateShipment: (id, input) => runShipmentOp((d, now) => logistics.updateShipment(d, id, input, now, actor())),
      transitionShipment: (id, to, opts = {}) => runShipmentOp((d, now) => logistics.transitionShipment(d, id, to, opts, now, today(), actor())),
      addShipmentEvent: (id, input) => runShipmentOp((d, now) => logistics.addTrackingEvent(d, id, input, now, actor())),
      addShipmentDocument: (id, input) => runShipmentOp((d, now) => logistics.addDocument(d, id, input, now, actor())),
      pickShipmentItem: (id, itemId, qty) => runShipmentOp((d, now) => fulfillment.pickItem(d, id, itemId, qty, now, actor())),
      packShipment: (id) => runShipmentOp((d, now) => fulfillment.packShipment(d, id, now, actor())),
      recordShipmentPod: (id, input) => runShipmentOp((d, now) => fulfillment.recordPod(d, id, input, now, actor())),
      closeShipmentFulfillment: (id) => runShipmentOp((d, now) => fulfillment.closeFulfillment(d, id, now, actor())),
      // Único ponto da logística que soma estoque: só depois da conferência do recebimento e uma única vez.
      receiveShipmentGoods: (id, input) => runShipmentOp((d, now) => receiving.receiveGoods(d, id, input, now, businessDate(now, d.settings.accountingTimeZone), actor(), getNetwork())),
      createCarrier: (input) => runShipmentOp((d, now) => carriers.createCarrier(d, input, now, getNetwork())),
      updateCarrier: (id, input) => runShipmentOp((d, now) => carriers.updateCarrier(d, id, input, now)),
      setCarrierActive: (id, active) => runShipmentOp((d, now) => carriers.setCarrierActive(d, id, active, now)),
      removeCarrier: (id) => runShipmentOp((d) => carriers.removeCarrier(d, id)),
      setShipmentFreight: (id, input) => runShipmentOp((d, now) => freight.setFreight(d, id, input, now, actor())),
      // Cria uma conta a pagar (Logística) uma única vez, na moeda do app. O pagamento segue pelo financeiro normal.
      postShipmentFreight: (id, dueDate) => runShipmentOp((d, now) => freight.postFreight(d, id, { dueDate }, now, d.settings.currency, actor())),
      setShipmentInternational: (id, input) => runShipmentOp((d, now) => international.setInternational(d, id, input, now, actor())),
      requestReturn: (input) => runShipmentOp((d, now) => returns.requestReturn(d, input, now, actor(), getNetwork())),
      authorizeReturn: (id, note = '') => runShipmentOp((d, now) => returns.authorizeReturn(d, id, note, now, actor())),
      rejectReturn: (id, note) => runShipmentOp((d, now) => returns.rejectReturn(d, id, note, now, actor())),
      cancelReturn: (id, note = '') => runShipmentOp((d, now) => returns.cancelReturn(d, id, note, now, actor())),
      createReturnShipment: (id) => runShipmentOp((d, now) => returns.createReturnShipment(d, id, now, actor(), getNetwork())),
      // Único ponto da devolução que mexe no estoque: só itens inspecionados em bom estado e com decisão de reestocar.
      inspectReturn: (id, input) => runShipmentOp((d, now) => returns.inspectReturn(d, id, input, now, today(), actor())),
      resolveReturn: (id, input) => runShipmentOp((d, now) => returns.resolveReturn(d, id, input, now, actor())),
      removeShipmentDraft: (id) => {
        const out = logistics.removeDraft(data, id)
        if (!out.ok) return out
        undoable((d) => {
          const again = logistics.removeDraft(d, id)
          return again.ok ? again.data : d
        }, t('Rascunho de remessa removido.', 'Draft shipment removed.'))
        return { ok: true, value: out.value }
      },
      reserveSalary: async op => persistRecovery(data.ledger.orgId, current => {
        const at = new Date().toISOString()
        const auth = op.kind === 'spend' && op.accountId && salaryAuthorization(current, op.accountId, op, at)
        if (!auth) return { next:current, value:undefined }
        const id = uid()
        const reserved: TreasuryOp = { ...op, id, date:at, status:'pending', reviewReason:'awaiting_submission', payrollAuthorization:auth }
        return {next:{...current, treasuryOps:[reserved,...current.treasuryOps]},value:id}
      }),
      salaryApprovalIsCurrent: async (op, reservation) => !!(await persistRecovery(data.ledger.orgId, current => {
        const held = reservation ? current.treasuryOps.find(item => item.id === reservation) : undefined
        const auth = held?.payrollAuthorization
        if (reservation && (!held || !auth || held.status !== 'pending' || held.reviewReason !== 'awaiting_submission' ||
            held.txHash || held.accountId !== op.accountId || !sameAddress(held.wallet, op.wallet) ||
            held.chain !== op.chain || held.destChain !== op.destChain || held.amount !== op.amount))
          return {next:current, value:false}
        const snapshot = held ? {...current, treasuryOps:current.treasuryOps.filter(item => item !== held)} : current
        const approved = op.kind === 'spend' && op.accountId && salaryAuthorization(snapshot, op.accountId, op, new Date().toISOString())
        const matches = !!approved && (!auth || (auth.orgId === approved.orgId && auth.employeeId === approved.employeeId &&
          auth.month === approved.month && auth.amountMinor === approved.amountMinor && sameAddress(auth.beneficiary, approved.beneficiary)))
        return {next:current, value:matches}
      })),
      submitSalary: async (id,result) => !!(await persistRecovery(data.ledger.orgId, current => {
        const op=current.treasuryOps.find(o=>o.id===id)
        if (!op?.payrollAuthorization || op.payrollAuthorization.orgId!==current.ledger.orgId || op.status==='failed' || op.txHash || !result.txHash || !/^0x[0-9a-f]{64}$/i.test(result.txHash) ||
            current.treasuryOps.some(o=>o.txHash?.toLowerCase() === result.txHash!.toLowerCase())) return {next:current,value:false}
        return {next:{...current,treasuryOps:current.treasuryOps.map(o=>o.id===id ? {...o,...result,monitorBurnFee:true,reviewReason:undefined} : o)},value:true}
      })),
      addTreasuryOp: (op, submittedAt) => set(d => {
        if (submittedAt !== undefined && !Number.isFinite(Date.parse(submittedAt))) throw Error('invalid_submission_date')
        const previous=d.treasuryOps.find(o => o.kind===op.kind && o.chain===op.chain &&
          (op.transferId && o.transferId===op.transferId || op.txHash && o.txHash?.toLowerCase()===op.txHash.toLowerCase() && o.transferId===op.transferId))
        if (previous) {
          if (previous.accountId!==op.accountId || previous.amount!==op.amount || previous.wallet?.toLowerCase()!==op.wallet?.toLowerCase() ||
            previous.recipient?.toLowerCase()!==op.recipient?.toLowerCase() || previous.destChain!==op.destChain) throw Error('submission_requires_review')
          return d
        }
        return {...d,treasuryOps:[{...op,...(op.kind==='spend' ? {monitorBurnFee:true} : {}),id:uid(),date:submittedAt ?? new Date().toISOString(),status:op.status ?? 'pending'},...d.treasuryOps]}
      }),
      createPaymentIntent: (input) => {
        const env = getNetwork()
        const orgId = dataRef.current.ledger.orgId
        // Resolve a configuração AUTORITATIVA (não confia nos campos do chamador).
        const cfg = gatewayConfigFor(env)
        // Destino do depósito é SEMPRE o GatewayWallet oficial (registry). Sem configuração → falha explícita.
        const configured = treasuryRecipientFor(dataRef.current.settings, env)
        if (!configured) return { ok: false, reason: 'not_configured' }
        // Depositor = conta institucional CREDITADA, resolvida pela identidade autorizada (nunca o GatewayWallet).
        const identity = resolveInstitutionalGatewayContext(orgId, env, settingsIdentityRepository(dataRef.current.settings))
        const beneficiary = identity.ok ? (identity.context.depositor ?? '') : ''

        // usdcMinor (on-chain) exato: inteiro positivo ≤ uint256, sem float.
        let usdcMinor: bigint
        try {
          usdcMinor = parseMinorUnits(input.usdcMinor)
        } catch {
          return { ok: false, reason: 'invalid_amount' }
        }

        // amountMinor (moeda contábil da obrigação) — SEPARADO de usdcMinor.
        let amountMinor: bigint
        if (input.currency === 'USDC') {
          amountMinor = usdcMinor
          // Divergência monetária exata: amountDecimal deve casar com usdcMinor (sem arredondamento).
          if (input.amountDecimal !== undefined) {
            try {
              if (parseExactDecimal(input.amountDecimal, EXPONENT.USDC) !== usdcMinor) return { ok: false, reason: 'invalid_amount' }
            } catch {
              return { ok: false, reason: 'invalid_amount' }
            }
          }
        } else {
          // Moeda não-USDC: exige decimal textual autoritativo e cotação exata (sem conversão 1:1).
          if (input.amountDecimal === undefined || input.rate === undefined) return { ok: false, reason: 'invalid_amount' }
          const exp = EXPONENT[input.currency]
          try {
            amountMinor = parseExactDecimal(input.amountDecimal, exp)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          const rateText = input.rate.trim()
          const r = parseRate(rateText)
          if (!r) return { ok: false, reason: 'invalid_amount' }
          const rateDecimals = (rateText.split('.')[1] ?? '').length
          let converted: bigint
          try {
            converted = convertToUsdcMinor(amountMinor, exp, r.num, rateDecimals)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          if (converted !== usdcMinor) return { ok: false, reason: 'invalid_amount' }
        }

        // Fingerprint canônico dos parâmetros imutáveis (computado antes da busca idempotente).
        const fingerprint = intentFingerprint({
          organizationId: orgId,
          environment: env,
          accountId: input.accountId,
          ...(input.saleId ? { saleId: input.saleId } : {}),
          ...(input.customerId ? { customerId: input.customerId } : {}),
          currency: input.currency,
          amountMinor: String(amountMinor),
          usdcMinor: input.usdcMinor,
          ...(input.rate !== undefined ? { rate: input.rate } : {}),
          beneficiary,
          gatewayWallet: cfg.gatewayWallet,
          token: cfg.usdcToken,
          chainId: cfg.chainId,
          expiresAt: input.expiresAt,
        })

        // Idempotência segregada: chave composta por organização + ambiente + chave.
        let scopedKey: string | undefined
        if (input.idempotencyKey) {
          try {
            scopedKey = scopedIdempotencyKey({ organizationId: orgId, environment: env }, input.idempotencyKey)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          const existing = dataRef.current.paymentIntents.find((i) => i.idempotencyKey === scopedKey)
          // Mesma chave + mesmo fingerprint → retorna a intenção existente; parâmetros divergentes → conflito.
          if (existing) return existing.fingerprint === fingerprint ? { ok: true, intentId: existing.intentId } : { ok: false, reason: 'conflict' }
        }

        const account = dataRef.current.accounts.find((a) => a.id === input.accountId)
        if (!account || account.kind !== 'receivable' || account.status !== 'open' || account.canceledAt) return { ok: false, reason: 'not_found' }
        if (account.environment !== env) return { ok: false, reason: 'not_found' }
        // Moeda original da obrigação: nunca misturar moedas distintas na reserva.
        if (account.currency !== input.currency) return { ok: false, reason: 'invalid_amount' }

        if (input.saleId) {
          const sale = dataRef.current.sales.find((s) => s.id === input.saleId)
          if (!sale || sale.canceledAt || sale.accountId !== input.accountId) return { ok: false, reason: 'not_found' }
        }
        // Reserva em unidades mínimas da moeda original (aritmética exata, sem float).
        const reservedMinor = dataRef.current.paymentReservations
          .filter((r) => r.accountId === input.accountId && (r.state === 'HELD' || r.state === 'REQUIRES_REVIEW'))
          .reduce((s, r) => s + BigInt(r.amountMinor), 0n)
        const outstandingMinor = accountOutstandingMinor(account)
        if (outstandingMinor === null) return { ok: false, reason: 'invalid_amount' }
        if (amountMinor > availableForReservation(outstandingMinor, reservedMinor)) return { ok: false, reason: 'invalid_amount' }
        // Expiração futura válida.
        const expires = Date.parse(input.expiresAt)
        if (!Number.isFinite(expires) || expires <= Date.now()) return { ok: false, reason: 'invalid_expiration' }

        const intentId = uid()
        const now = new Date().toISOString()
        const intent: PaymentIntent = {
          intentId,
          organizationId: orgId,
          ...(input.saleId ? { saleId: input.saleId } : {}),
          accountId: input.accountId,
          ...(input.customerId ? { customerId: input.customerId } : {}),
          environment: env,
          chainId: cfg.chainId,
          token: cfg.usdcToken,
          gatewayWallet: cfg.gatewayWallet,
          beneficiary,
          amount: input.amount,
          ...(input.amountDecimal !== undefined ? { amountDecimal: input.amountDecimal } : {}),
          currency: input.currency,
          amountMinor: String(amountMinor),
          usdcMinor: input.usdcMinor,
          ...(input.rate !== undefined ? { rate: input.rate } : {}),
          ...(scopedKey ? { idempotencyKey: scopedKey } : {}),
          ...(input.checkoutToken ? { checkoutToken: input.checkoutToken } : {}),
          fingerprint,
          createdAt: now,
          expiresAt: input.expiresAt,
          state: 'CREATED',
          txHashes: [],
          history: [{ at: now, state: 'CREATED' }],
        }
        const reservation: PaymentReservation = {
          reservationId: uid(),
          intentId,
          accountId: input.accountId,
          organizationId: orgId,
          environment: env,
          currency: input.currency,
          amountMinor: String(amountMinor),
          state: 'HELD',
          createdAt: now,
        }
        set((d) => ({ ...d, paymentIntents: [intent, ...d.paymentIntents], paymentReservations: [reservation, ...d.paymentReservations] }))
        return { ok: true, intentId }
      },
      createGatewayCharge: (input) => {
        const env = getNetwork()
        const orgId = dataRef.current.ledger.orgId
        const cfg = gatewayConfigFor(env)
        const configured = treasuryRecipientFor(dataRef.current.settings, env)
        if (!configured) return { ok: false, reason: 'not_configured' }
        const identity = resolveInstitutionalGatewayContext(orgId, env, settingsIdentityRepository(dataRef.current.settings))
        const beneficiary = identity.ok ? (identity.context.depositor ?? '') : ''

        // usdcMinor (on-chain) exato.
        let usdcMinor: bigint
        try {
          usdcMinor = parseMinorUnits(input.usdcMinor)
        } catch {
          return { ok: false, reason: 'invalid_amount' }
        }
        // amountMinor (moeda contábil) separado de usdcMinor.
        let amountMinor: bigint
        if (input.currency === 'USDC') {
          amountMinor = usdcMinor
          if (input.amountDecimal !== undefined) {
            try {
              if (parseExactDecimal(input.amountDecimal, EXPONENT.USDC) !== usdcMinor) return { ok: false, reason: 'invalid_amount' }
            } catch {
              return { ok: false, reason: 'invalid_amount' }
            }
          }
        } else {
          if (input.amountDecimal === undefined || input.rate === undefined) return { ok: false, reason: 'invalid_amount' }
          const exp = EXPONENT[input.currency]
          try {
            amountMinor = parseExactDecimal(input.amountDecimal, exp)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          const rateText = input.rate.trim()
          const r = parseRate(rateText)
          if (!r) return { ok: false, reason: 'invalid_amount' }
          const rateDecimals = (rateText.split('.')[1] ?? '').length
          let converted: bigint
          try {
            converted = convertToUsdcMinor(amountMinor, exp, r.num, rateDecimals)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          if (converted !== usdcMinor) return { ok: false, reason: 'invalid_amount' }
        }

        // Idempotência: mesma chave retorna a intenção existente (estável durante retries).
        let scopedKey: string | undefined
        if (input.idempotencyKey) {
          try {
            scopedKey = scopedIdempotencyKey({ organizationId: orgId, environment: env }, input.idempotencyKey)
          } catch {
            return { ok: false, reason: 'invalid_amount' }
          }
          const existing = dataRef.current.paymentIntents.find((i) => i.idempotencyKey === scopedKey)
          if (existing) return { ok: true, intentId: existing.intentId, configPending: !existing.beneficiary }
        }

        const now = new Date().toISOString()
        const intentId = uid()
        const fingerprint = intentFingerprint({
          organizationId: orgId,
          environment: env,
          accountId: input.accountId ?? '',
          currency: input.currency,
          amountMinor: String(amountMinor),
          usdcMinor: input.usdcMinor,
          ...(input.rate !== undefined ? { rate: input.rate } : {}),
          beneficiary,
          gatewayWallet: cfg.gatewayWallet,
          token: cfg.usdcToken,
          chainId: cfg.chainId,
          expiresAt: input.expiresAt,
        })

        // Criação atômica: obrigação avulsa (se houver) + intenção + reserva na MESMA mutação.
        let result: GatewayChargeResult = { ok: false, reason: 'invalid_amount' }
        set((d) => {
          let account = input.accountId ? d.accounts.find((a) => a.id === input.accountId) : undefined
          let accounts = d.accounts
          if (!account) {
            if (!input.description) {
              result = { ok: false, reason: 'not_found' }
              return d
            }
            const accId = uid()
            account = {
              id: accId,
              kind: 'receivable',
              description: input.description,
              contactName: t('Cobrança avulsa', 'One-off charge'),
              amount: input.amount,
              dueDate: today(),
              category: 'Serviços prestados',
              status: 'open',
              source: 'manual',
              currency: input.currency,
              environment: env,
            }
            accounts = [account, ...d.accounts]
          }
          if (account.kind !== 'receivable' || account.status !== 'open' || account.canceledAt || account.environment !== env) {
            result = { ok: false, reason: 'not_found' }
            return d
          }
          if (account.currency !== input.currency) {
            result = { ok: false, reason: 'invalid_amount' }
            return d
          }
          const reservedMinor = d.paymentReservations
            .filter((r) => r.accountId === account.id && (r.state === 'HELD' || r.state === 'REQUIRES_REVIEW'))
            .reduce((s, r) => s + BigInt(r.amountMinor), 0n)
          const outstandingMinor = accountOutstandingMinor(account)
          if (outstandingMinor === null || amountMinor > availableForReservation(outstandingMinor, reservedMinor)) {
            result = { ok: false, reason: 'invalid_amount' }
            return d
          }
          const expires = Date.parse(input.expiresAt)
          if (!Number.isFinite(expires) || expires <= Date.now()) {
            result = { ok: false, reason: 'invalid_expiration' }
            return d
          }
          const intent: PaymentIntent = {
            intentId,
            organizationId: orgId,
            accountId: account.id,
            environment: env,
            chainId: cfg.chainId,
            token: cfg.usdcToken,
            gatewayWallet: cfg.gatewayWallet,
            beneficiary,
            amount: input.amount,
            ...(input.amountDecimal !== undefined ? { amountDecimal: input.amountDecimal } : {}),
            currency: input.currency,
            amountMinor: String(amountMinor),
            usdcMinor: input.usdcMinor,
            ...(input.rate !== undefined ? { rate: input.rate } : {}),
            ...(scopedKey ? { idempotencyKey: scopedKey } : {}),
            ...(input.checkoutToken ? { checkoutToken: input.checkoutToken } : {}),
            fingerprint,
            createdAt: now,
            expiresAt: input.expiresAt,
            state: 'CREATED',
            txHashes: [],
            history: [{ at: now, state: 'CREATED' }],
          }
          const reservation: PaymentReservation = {
            reservationId: uid(),
            intentId,
            accountId: account.id,
            organizationId: orgId,
            environment: env,
            currency: input.currency,
            amountMinor: String(amountMinor),
            state: 'HELD',
            createdAt: now,
          }
          result = { ok: true, intentId, configPending: !beneficiary }
          return { ...d, accounts, paymentIntents: [intent, ...d.paymentIntents], paymentReservations: [reservation, ...d.paymentReservations] }
        })
        return result
      },
      transitionPaymentIntent: (intentId, state, note) => {
        const cur = dataRef.current.paymentIntents.find((i) => i.intentId === intentId)
        if (!cur) return false
        // Contexto de evidência derivado de registros autoritativos (nunca recebido da interface).
        const attempts = dataRef.current.paymentAttempts.filter((a) => a.intentId === intentId)
        const ctx: IntentTransitionContext = {
          source: 'system',
          sameOrganization: cur.organizationId === dataRef.current.ledger.orgId,
          sameEnvironment: cur.environment === getNetwork(),
          expired: Date.parse(cur.expiresAt) <= Date.now(),
          hasActiveAttempt: attempts.some((a) => !['CANCELED', 'REVERTED', 'REQUIRES_REVIEW'].includes(a.state)),
          hasDepositHash: attempts.some((a) => !!a.depositTxHash),
          submissionUnresolved: attempts.some((a) => a.state === 'AMBIGUOUS' || (a.state === 'SUBMITTED' && !a.confirmedAt)),
          hasVerifiedReceipt: false, // verificador independente ainda não implementado
          hasVerifiedRevert: false,
          // Cancelamento/expiração só é seguro quando NENHUMA tentativa transmitiu (sem início de submissão/hash).
          safeCancellation: !attempts.some((a) => a.submissionStartedAt || a.depositTxHash || a.state === 'AMBIGUOUS' || a.state === 'REQUIRES_REVIEW'),
        }
        if (!authorizeIntentTransition(cur.state, state, ctx)) return false
        // Idempotência: repetir o mesmo estado não duplica histórico.
        if (cur.state === state) return true
        const now = new Date().toISOString()
        const releasing = TERMINAL_INTENT_STATES.includes(state)
        const releaseReservation = releasing && canReleaseReservation(attempts)
        set((d) => ({
          ...d,
          paymentIntents: d.paymentIntents.map((i) =>
            i.intentId === intentId ? { ...i, state, history: [...i.history, { at: now, state, ...(note ? { note } : {}) }] } : i,
          ),
          // Encerramento atômico: tentativas nunca transmitidas são canceladas; reserva é liberada (com motivo/timestamp).
          paymentAttempts: releasing
            ? d.paymentAttempts.map((a) =>
                a.intentId === intentId && !a.submissionStartedAt && !a.depositTxHash && ['CREATED', 'READY', 'APPROVAL_PENDING', 'AWAITING_SIGNATURE'].includes(a.state)
                  ? { ...a, state: 'CANCELED' as const, updatedAt: now, history: [...a.history, { eventId: uid(), at: now, from: a.state, to: 'CANCELED' as const, source: 'system' as const, reason: `intent_${state.toLowerCase()}` }] }
                  : a,
              )
            : d.paymentAttempts,
          paymentReservations: releaseReservation
            ? d.paymentReservations.map((r) =>
                r.intentId === intentId && r.state === 'HELD' ? { ...r, state: 'RELEASED' as const, releasedAt: now, releaseReason: state } : r,
              )
            : d.paymentReservations,
        }))
        return true
      },
      createPaymentAttempt: (intentId, payer = '') => {
        const intent = dataRef.current.paymentIntents.find((i) => i.intentId === intentId)
        if (!intent) return { ok: false, reason: 'not_found' }
        const env = getNetwork()
        // Isolamento operacional centralizado: organização + ambiente + chain id.
        if (!matchesIntentScope(intent, { organizationId: dataRef.current.ledger.orgId, environment: env })) return { ok: false, reason: 'scope' }
        // Intenção terminal/expirada não gera nova tentativa.
        if (intent.state === 'CANCELED' || intent.state === 'EXPIRED' || intent.state === 'FAILED') return { ok: false, reason: 'intent_terminal' }
        if (Date.parse(intent.expiresAt) <= Date.now()) return { ok: false, reason: 'intent_expired' }
        // Reserva existente e não liberada/consumida.
        const reservation = dataRef.current.paymentReservations.find((r) => r.intentId === intentId)
        if (!reservation || reservation.state === 'RELEASED' || reservation.state === 'CONSUMED') return { ok: false, reason: 'reservation_unavailable' }
        // Obrigação aberta e não cancelada.
        const account = dataRef.current.accounts.find((a) => a.id === intent.accountId)
        if (!account || account.status !== 'open' || account.canceledAt) return { ok: false, reason: 'obligation_unavailable' }
        // Configuração institucional ainda válida.
        const beneficiary = treasuryRecipientFor(dataRef.current.settings, env)
        if (!validateBeneficiary(beneficiary, env).ok) return { ok: false, reason: 'not_configured' }
        // Tentativa anterior não resolvida bloqueia nova tentativa.
        if (dataRef.current.paymentAttempts.some((a) => a.intentId === intentId && attemptBlocksRetry(a))) return { ok: false, reason: 'attempt_unresolved' }
        const attemptId = uid()
        const now = new Date().toISOString()
        const attempt: PaymentAttempt = {
          attemptId,
          intentId,
          organizationId: intent.organizationId,
          environment: env,
          chainId: intent.chainId,
          payer,
          beneficiary: intent.beneficiary,
          gatewayWallet: intent.gatewayWallet,
          token: intent.token,
          usdcMinor: intent.usdcMinor,
          state: 'CREATED',
          createdAt: now,
          updatedAt: now,
          history: [{ eventId: uid(), at: now, from: null, to: 'CREATED', source: 'system' }],
        }
        set((d) => ({ ...d, paymentAttempts: [attempt, ...d.paymentAttempts] }))
        return { ok: true, attemptId }
      },
      beginPaymentSubmission: (attemptId, payer) => {
        const attempt = dataRef.current.paymentAttempts.find((a) => a.attemptId === attemptId)
        if (!attempt) return { ok: false, reason: 'not_found' }
        if (!matchesIntentScope(attempt, { organizationId: dataRef.current.ledger.orgId, environment: getNetwork() })) return { ok: false, reason: 'scope' }
        // Pagador obrigatório no caminho executável.
        if (typeof payer !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(payer)) return { ok: false, reason: 'invalid_payer' }
        // Apenas tentativas preparadas podem iniciar submissão.
        if (attempt.state !== 'CREATED' && attempt.state !== 'READY') return { ok: false, reason: 'invalid_attempt_state' }
        const intent = dataRef.current.paymentIntents.find((i) => i.intentId === attempt.intentId)
        if (!intent || Date.parse(intent.expiresAt) <= Date.now()) return { ok: false, reason: 'intent_expired' }
        const now = new Date().toISOString()
        // Persistir o início da submissão ANTES da chamada externa à carteira.
        set((d) => ({
          ...d,
          paymentAttempts: d.paymentAttempts.map((a) =>
            a.attemptId === attemptId
              ? { ...a, payer, submissionStartedAt: now, state: 'AWAITING_SIGNATURE' as const, updatedAt: now, history: [...a.history, { eventId: uid(), at: now, from: a.state, to: 'AWAITING_SIGNATURE' as const, source: 'system' as const }] }
              : a,
          ),
        }))
        return { ok: true }
      },
      registerDepositSubmission: (attemptId, txHash) => {
        const attempt = dataRef.current.paymentAttempts.find((a) => a.attemptId === attemptId)
        if (!attempt) return false
        let hash: string
        try {
          hash = normalizeTxHash(txHash)
        } catch {
          return false
        }
        // Isolamento operacional centralizado (organização + ambiente + chain id).
        if (!matchesIntentScope(attempt, { organizationId: dataRef.current.ledger.orgId, environment: getNetwork() })) return false
        // Hash imutável: repetição idempotente não sobrescreve nem duplica histórico.
        if (attempt.depositTxHash) {
          return attempt.depositTxHash.toLowerCase() === hash
        }
        // Exige submissão iniciada (AWAITING_SIGNATURE) ou recuperação ambígua; nunca sobrescreve hash diferente.
        if (attempt.state !== 'AWAITING_SIGNATURE' && attempt.state !== 'AMBIGUOUS') return false
        if (!attempt.submissionStartedAt) return false
        // Hash não pode ser reutilizado entre tentativas.
        const reused = dataRef.current.paymentAttempts.some((a) => a.attemptId !== attemptId && a.depositTxHash === hash)
        if (reused) return false
        set((d) => ({
          ...d,
          paymentAttempts: d.paymentAttempts.map((a) =>
            a.attemptId === attemptId
              ? { ...a, depositTxHash: hash, state: 'SUBMITTED' as const, submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), history: [...a.history, { eventId: uid(), at: new Date().toISOString(), from: a.state, to: 'SUBMITTED' as const, source: 'user' as const }] }
              : a,
          ),
        }))
        return true
      },
      markAttemptAmbiguous: (attemptId, reason) => {
        const attempt = dataRef.current.paymentAttempts.find((a) => a.attemptId === attemptId)
        if (!attempt) return false
        if (!matchesIntentScope(attempt, { organizationId: dataRef.current.ledger.orgId, environment: getNetwork() })) return false
        if (attempt.state === 'CONFIRMED' || attempt.state === 'REVERTED') return false
        set((d) => ({
          ...d,
          paymentAttempts: d.paymentAttempts.map((a) =>
            a.attemptId === attemptId
              ? { ...a, state: 'AMBIGUOUS', updatedAt: new Date().toISOString(), history: [...a.history, { eventId: uid(), at: new Date().toISOString(), from: a.state, to: 'AMBIGUOUS', source: 'system', ...(reason ? { reason } : {}) }] }
              : a,
          ),
        }))
        return true
      },
      verifyAndSettle: async (opId, recheck = false) => {
        const initial = dataRef.current
        const op = initial.treasuryOps.find(o => o.id === opId)
        if (!op) return { ok: false, error: 'not_found' }
        if (inflight.has(opId)) return { ok: true, status: 'pending' }
        if (!recheck && (op.status === 'failed' || (op.status === 'confirmed' && op.receiptEvidence?.gatewayProof))) return { ok: true, status: op.status }
        inflight.add(opId)
        try {
          const { status, verification } = await reconcileTreasuryOp(op)
          const committed = await persistRecovery<TreasuryOpStatus>(initial.ledger.orgId, d => {
            const cur = d.treasuryOps.find(o => o.id === opId)
            if (!cur || d.ledger.orgId !== initial.ledger.orgId || ['txHash','recipient','accountId','wallet','kind','amount','destChain','chain'].some(k => cur[k as keyof TreasuryOp] !== op[k as keyof TreasuryOp])) {
              return {next:d, value:'requires_review'}
            }
            const hash = op.txHash?.toLowerCase()
            const reused = !!hash && (d.treasuryOps.some(o => o.id !== opId && o.txHash?.toLowerCase() === hash) ||
              d.requests.some(r => r.txHash?.toLowerCase() === hash))
            const outcome = reused ? 'requires_review' : status
            const transfer = verification.transfers?.[0]
            if (outcome !== 'confirmed' || !transfer || !verification.gatewayProof || verification.blockNumber === undefined) {
              if (cur.status === 'confirmed' && !reused && verification.reason === 'rpc_unavailable') return {next:d, value:outcome}
              const reason = reused ? 'evidence_reused' : verification.reason ?? verification.state
              return { value:outcome, next:{ ...d, treasuryOps: d.treasuryOps.map(o => o.id !== opId ? o : { ...o,
                status: cur.status === 'confirmed' ? cur.status : outcome, reviewReason: reason }) } }
            }
            const receiptEvidence = { txHash: verification.txHash, chainId: verification.chainId, blockNumber: verification.blockNumber.toString(),
              to: transfer.to, amountMinor: transfer.amountMinor.toString(), accountId: op.accountId, gatewayProof: verification.gatewayProof }
            let verified = { ...d, treasuryOps: d.treasuryOps.map(o => o.id === opId ? { ...o, receiptEvidence, reviewReason: undefined } : o) }
            if (!op.accountId && d.ledger.flags.adapters.treasury &&
                (op.kind === 'deposit' || ownDestination(op,gatewayDirectDepositor(d.settings,'mainnet')))) {
              const draft = verifiedTreasuryEvent(d.ledger, { id: op.id, kind: op.kind === 'deposit' ? 'deposit' : 'transfer', amount: op.amount,
                date: businessDate(op.date, d.settings.accountingTimeZone), txHash: verification.txHash, state: 'confirmed' })
              if (draft.ok && !d.ledger.events.some(e => e.idempotencyKey === draft.draft.idempotencyKey && e.status === 'posted')) {
                const posted = postVerifiedEvent(d.ledger, { ...draft.draft, environment: 'mainnet', payload: { ...draft.draft.payload, ...(op.kind === 'spend' ? {from:'usdc_gateway',to:'usdc_wallet'} : {}), opId, chain: op.chain } }, ledgerCtx(d))
                verified = { ...verified, ledger: posted.ledger }
              }
            }
            if (cur.supplierFundingCorrection) return {value:outcome,next:verified}
            if (cur.payrollRecovery) return {value:outcome,next:{...verified,treasuryOps:verified.treasuryOps.map(o=>o.id===opId?{...o,reviewReason:cur.reviewReason}:o)}}
            if (cur.settlementId || cur.accountingStatus === 'settled' || cur.accountingStatus === 'partially_settled')
              return { value:outcome, next:finishSpendLedger(verified, { ...cur, receiptEvidence }, ledgerCtx(d)) }
            return { value:outcome, next:applyConfirmedAccounting(verified, opId) }
          })
          return { ok: true, status: committed ?? 'requires_review' }
        } finally { inflight.delete(opId) }
      },
      reconcileAccounting: (opId) => {
        const op = dataRef.current.treasuryOps.find((o) => o.id === opId)
        if (!op) return { ok: false, error: 'not_found' as const }
        if (op.status !== 'confirmed') return { ok: false, error: 'not_confirmed' as const }
        // Já liquidado (total ou parcial): idempotente, não realoca.
        if (op.accountingStatus === 'settled' || op.accountingStatus === 'partially_settled') return { ok: true, status: op.accountingStatus }
        if (inflight.has(opId)) return { ok: true, status: op.accountingStatus ?? 'requires_review' }
        inflight.add(opId)
        try {
          const current = dataRef.current
          const opNow = current.treasuryOps.find((o) => o.id === opId)
          if (opNow?.status !== 'confirmed') return { ok: false, error: 'not_confirmed' as const }
          if (opNow.settlementId || opNow.accountingStatus === 'settled' || opNow.accountingStatus === 'partially_settled') {
            return { ok: true, status: opNow.accountingStatus ?? 'requires_review' }
          }
          const next = applyConfirmedAccounting(current, opId)
          replace(next)
          return { ok: true, status: next.treasuryOps.find((o) => o.id === opId)?.accountingStatus ?? 'requires_review' }
        } finally {
          inflight.delete(opId)
        }
      },
      updateSettings: (patch) => set((d) => ({ ...d, settings: { ...d.settings, ...patch } })),
      importData: (next) => undoable(() => withAiProfile(migrateIncidentResolutions(next)), t('Backup restaurado.', 'Backup restored.'), false),
      resetAll: () => undoable(() => withAiProfile(emptyData()), t('Todos os dados foram apagados.', 'All data was deleted.'), false),
      clearSandboxData: () => {
        if (getNetwork() !== 'testnet') {
          toast.error(t('A limpeza de dados de teste só está disponível na Testnet (Sandbox).', 'Test data clearing is only available on Testnet (Sandbox).'))
          return
        }
        undoable(
          (d) => {
            const keep = <T extends { environment?: Environment }>(list: T[]): T[] => list.filter((x) => x.environment !== 'testnet')
            // Operações Testnet REAIS (transmitidas ou ambíguas) e seus registros relacionados são preservadas,
            // preservando a integridade referencial obrigação → intenção → tentativa → reserva.
            const realAttemptIds = new Set(
              d.paymentAttempts
                .filter((a) => a.environment === 'testnet' && (a.depositTxHash || a.submissionStartedAt || ['SUBMITTED', 'AMBIGUOUS', 'CONFIRMED', 'REVERTED'].includes(a.state)))
                .map((a) => a.attemptId),
            )
            const realIntentIds = new Set(d.paymentAttempts.filter((a) => realAttemptIds.has(a.attemptId)).map((a) => a.intentId))
            const realAccountIds = new Set(d.paymentIntents.filter((i) => realIntentIds.has(i.intentId)).map((i) => i.accountId))
            // Preserva Mainnet, unassigned, configurações compartilhadas, tesouraria e o Ledger (histórico global).
            return {
              ...d,
              services: keep(d.services),
              appointments: keep(d.appointments),
              workOrders: keep(d.workOrders),
              supplierCostTables: keep(d.supplierCostTables),
              products: keep(d.products),
              moves: keep(d.moves),
              contacts: keep(d.contacts),
              employees: keep(d.employees),
              sales: keep(d.sales),
              purchases: keep(d.purchases),
              shipments: keep(d.shipments),
              carriers: keep(d.carriers),
              returns: keep(d.returns),
              receipts: keep(d.receipts),
              paymentIntents: d.paymentIntents.filter((i) => i.environment !== 'testnet' || realIntentIds.has(i.intentId)),
              paymentAttempts: d.paymentAttempts.filter((a) => a.environment !== 'testnet' || realAttemptIds.has(a.attemptId)),
              paymentReservations: d.paymentReservations.filter((r) => r.environment !== 'testnet' || realIntentIds.has(r.intentId)),
              accounts: d.accounts.filter((a) => a.environment !== 'testnet' || realAccountIds.has(a.id)),
              entries: keep(d.entries),
            }
          },
          t('Dados de teste da Testnet removidos.', 'Testnet test data cleared.'),
        )
      },
      loadSandboxDemo: () => {
        if (getNetwork() !== 'testnet') {
          toast.error(t('Os dados demonstrativos do Sandbox só podem ser carregados na Testnet.', 'Sandbox demo data can only be loaded on Testnet.'))
          return { ok: false, reason: 'wrong_environment' }
        }
        // Prefixo único por chamada: evita colisão de IDs entre cargas consecutivas.
        const prefix = `demo-${uid()}-`
        const demo = buildDemoData(dataRef.current.settings.currency, prefix)
        // Adiciona os dados demonstrativos SOMENTE à Testnet; preserva Mainnet, unassigned, configurações e o Ledger.
        undoable(
          (d) => {
            const tag = <T extends { environment?: Environment }>(list: T[]): T[] => list.map((x) => ({ ...x, environment: 'testnet' as const }))
            return {
              ...d,
              products: [...tag(demo.products), ...d.products],
              contacts: [...tag(demo.contacts), ...d.contacts],
              employees: [...tag(demo.employees), ...d.employees],
              sales: [...tag(demo.sales), ...d.sales],
              entries: [...tag(demo.entries), ...d.entries],
              accounts: [...tag(demo.accounts), ...d.accounts],
              shipments: [...tag(demo.shipments), ...d.shipments],
              carriers: [...tag(demo.carriers), ...d.carriers],
              returns: [...tag(demo.returns), ...d.returns],
              purchases: [...tag(demo.purchases), ...d.purchases],
              receipts: [...tag(demo.receipts), ...d.receipts],
              moves: [...tag(demo.moves), ...d.moves],
            }
          },
          t('Dados demonstrativos carregados na Testnet.', 'Demo data loaded into Testnet.'),
          false,
        )
        return { ok: true }
      },
    }
}

export function useStore(): Store {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore deve ser usado dentro de StoreProvider')
  return ctx
}
