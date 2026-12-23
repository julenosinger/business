import type { SupplierCredit } from './supplier-credit'
import type { PurchaseDiscrepancyDecision } from './purchase-discrepancy'
import type { PurchasePackaging } from './purchase-packaging'

/** Ambiente operacional/financeiro de origem de um registro. `unassigned` = legado sem classificação. */
export type Environment = NetworkId | 'unassigned'

export interface SupplierCostTier {
  minQty: number
  unitCost: number
}

export interface SupplierCostTable {
  environment: NetworkId
  supplierId: string
  productId: string
  unit: string
  currency: CurrencyCode
  tiers: SupplierCostTier[]
}

export interface Product {
  /** Currency of the moving average. Explicit null means its basis is under review. */
  costCurrency?: CurrencyCode | null
  saleByWeight?: boolean
  id: string
  sku: string
  name: string
  category: string
  unit: string
  cost: number
  price: number
  stock: number
  minStock: number
  /** Ambiente de origem do produto. Imutável após criação (salvo migração auditada). */
  environment?: Environment
  // --- Campos opcionais (fase INV-1.0) — retrocompatíveis ---
  /** Marca. */
  brand?: string
  /** Fabricante. */
  manufacturer?: string
  /** Subcategoria. */
  subcategory?: string
  /** Código de barras GTIN/EAN/UPC. */
  barcode?: string
  /** Descrição. */
  description?: string
  /** Status. Ausente = ativo (comportamento legado). */
  active?: boolean
  /** Custo de referência comercial (≠ `cost`, que é o custo médio contábil). */
  referenceCost?: number
  /** Preço de atacado (opcional). */
  wholesalePrice?: number
  /** Estoque máximo (referência cadastral). */
  maxStock?: number
  /** Ponto de reposição. */
  reorderPoint?: number
  /** Localização no depósito. */
  location?: string
  /** Unidade de armazenamento (ex.: pallet, caixa). */
  storageUnit?: string
  /** Fornecedor principal (ID no mesmo ambiente). */
  primarySupplierId?: string
  /** Fornecedores alternativos (IDs no mesmo ambiente). */
  alternateSupplierIds?: string[]
  /** Código do produto no fornecedor. */
  supplierSku?: string
  /** Preço de referência de aquisição (≠ custo efetivo da compra). */
  purchasePrice?: number
  /** Prazo estimado de entrega (dias). */
  leadTimeDays?: number
  /** Quantidade mínima do pedido. */
  minOrderQty?: number
  // --- Logística (cadastral) ---
  netWeight?: number
  grossWeight?: number
  height?: number
  width?: number
  depth?: number
  unitsPerPackage?: number
  storageConditions?: string
  // --- Fiscal (cadastral, internacional) ---
  originCountry?: string
  hsCode?: string
  ncm?: string
  taxRef?: string
}

export interface StockMove {
  freightMinor?:string
  costAddedMinor?:string
  /** Explicit sale identity for new work-order issues. Historical movements keep their original notes. */
  saleId?: string
  workOrderId?: string
  serviceCostId?: string
  purchaseId?: string
  receiptId?: string
  id: string
  productId: string
  kind: 'in' | 'out' | 'adjust'
  qty: number
  date: string
  note: string
  openingCurrency?: CurrencyCode
  openingDocument?: string
  openingUnitCost?: string
  openingOrigin?: 'opening' | 'unclassified'
  /** Ambiente da movimentação. Deve coincidir com o ambiente do produto. */
  environment?: Environment
}

/** Tipo de pessoa (física ou jurídica) — define a máscara/validação de CPF/CNPJ. */
export type PersonType = 'fisica' | 'juridica'

export interface ContactAddress {
  cep: string
  street: string
  number: string
  complement: string
  neighborhood: string
  city: string
  state: string
  country: string
}

export interface Contact {
  registration?: import('./registration').Registration
  phoneE164?: string
  secondaryPhoneE164?: string
  id: string
  kind: 'customer' | 'supplier'
  name: string
  doc: string
  email: string
  phone: string
  wallet: string
  /** Ambiente operacional do cadastro. */
  environment?: Environment
  // --- Campos opcionais (fase UI 2.0) ---
  /** Tipo de pessoa (física/jurídica). Ausente = legado (máscara não aplicada). */
  personType?: PersonType
  /** Razão social (pessoa jurídica). */
  legalName?: string
  /** Código interno de referência. */
  internalCode?: string
  /** Telefone secundário. */
  secondaryPhone?: string
  /** Nome da pessoa de contato. */
  contactPersonName?: string
  /** Cargo da pessoa de contato. */
  contactPersonRole?: string
  /** Endereço (preenchimento manual). */
  address?: ContactAddress
  /** Observações internas. */
  notes?: string
  /** Condições de pagamento (texto livre). */
  paymentTerms?: string
  /** Status ativo/inativo. Ausente = ativo (comportamento legado). */
  active?: boolean
}

export interface Entry {
  /** Original denomination captured at creation; legacy records may lack it. */
  currency?: CurrencyCode
  id: string
  date: string
  type: 'in' | 'out'
  category: string
  description: string
  amount: number
  /** Ambiente financeiro de ORIGEM do lançamento. `unassigned`/ausente = legado sem classificação. */
  environment?: Environment
  /** Tipo da operação de origem (vínculo inequívoco para recuperação do ambiente). */
  sourceKind?: 'sale' | 'account' | 'purchase' | 'work-order'
  /** ID da operação de origem (venda/conta/compra), quando aplicável. */
  sourceId?: string
  /** ID da liquidação individual (vínculo inequívoco quando há múltiplas liquidações na mesma conta). */
  settlementId?: string
}

export type AccountSource = 'manual' | 'sale' | 'purchase' | 'payroll'

/** Ambiente financeiro de ORIGEM de uma obrigação. `unassigned` = legado sem classificação. */
export type AccountEnvironment = Environment

/** Liquidação parcial (ou total) de uma conta. Várias liquidações por conta são permitidas. */
export type AdminMethod = 'pix' | 'dinheiro' | 'cartao' | 'transfer'
export interface ReceiptInput {
  amountMinor: string
  method: AdminMethod
  date: string
  reference: string
  notes?: string
}
export interface ServiceAdvance extends ReceiptInput {
  operationId?: string
  id: string
  recordedAt: string
  eventId: string
}
export interface Installment { dueDate: string; amountMinor: string }
export interface OrderTerms { installments?: Installment[]; receipt?: ReceiptInput; expectedAdvance?: string }
export interface AccountSettlement {
  operationId?: string
  administrative?: ReceiptInput
  advanceId?: string
  recordedAt?: string
  id: string
  /** Sequência da liquidação na conta (1, 2, ...): garante idempotência no razão. */
  sequence: number
  amount: number
  date: string
  /** Link do explorer da transação em USDC que liquidou (quando via tesouraria). */
  treasuryTx?: string
  /** True quando a liquidação já foi verificada on-chain (não nasce pendente no razão). */
  verified?: boolean
  rail?: 'usdc_wallet' | 'usdc_gateway'
}

export interface Account {
  freightSource?:string
  freightTransit?:boolean
  serviceFee?: import('./service-fees').ServiceFee
  installments?: Installment[]
  supplierCredit?: SupplierCredit
  purchaseDiscrepancyHistory?: PurchaseDiscrepancyDecision[]
  payrollBeneficiary?: string
  id: string
  kind: 'payable' | 'receivable'
  description: string
  contactId?: string
  contactName: string
  amount: number
  dueDate: string
  category: string
  status: 'open' | 'paid'
  paidAt?: string
  source: AccountSource
  /** Vínculo determinístico com a operação de origem (sale/purchase/payroll). Ausente em registros legados. */
  sourceId?: string
  /** Moeda da obrigação. Ausente em registros legados (tratada como desconhecida, nunca adivinhada). */
  currency?: CurrencyCode
  /** Ambiente financeiro de ORIGEM da obrigação (mainnet/testnet/unassigned). */
  environment?: AccountEnvironment
  /** Ambiente escolhido EXPLICITAMENTE para pagar esta obrigação. Ausente = não preparada. */
  paymentNetwork?: NetworkId
  /** Cancelamento lógico (auditável). A obrigação deixa de ser executável sem ser apagada. */
  canceledAt?: string
  /** Link do explorer da transação em USDC que liquidou a conta. */
  treasuryTx?: string
  employeeId?: string
  /** Liquidações parciais. Vazio/ausente = nada pago (comportamento legado preservado). */
  settlements?: AccountSettlement[]
  // --- Campos opcionais (fase UI 2.0) ---
  /** Número do documento ou referência. */
  documentNumber?: string
  /** Data de emissão (YYYY-MM-DD). */
  issuedAt?: string
  /** Competência (mês/ano, ex.: "2026-11"). */
  competence?: string
  /** Observações internas. */
  notes?: string
  /** Referência externa (ex.: número no sistema de origem). */
  externalRef?: string
  /** Indicador INFORMATIVO de recorrência — não gera agendamento automático. */
  recurring?: boolean
}

export type PayMethod = 'dinheiro' | 'pix' | 'cartao' | 'usdc' | 'prazo'

export type WorkOrderStatus = 'draft' | 'approved' | 'in_progress' | 'completed' | 'canceled'
export interface MaterialRole {
  id: string
  label: string
  required: boolean
  qty: number
  compatibility: string
}
export type PartUse = {
  id: string
  unit: string
} & ({mode: 'extra'; gift?: true} | {mode: 'included' | 'billed' | 'free'; forService: string; roleId?: string})
export interface ServiceTask {
  roles: MaterialRole[]
  provided: {id: string; name: string; qty: number; roleId?: string}[]
  employeeId?: string
  minutes?: number
  finish?: string
  notes?: string
  requirements?: string
  work?: string
}
export type WorkOrderLine = SaleItemReference & {task?: ServiceTask; use?: PartUse;  serviceCategory?: string; pricing?: ServicePricing; name: string; qty: number; price: number; discount?: number; description?: string }
export interface WorkAttachment { id: string; name: string; size: number; content: string }
export interface WorkStep { status: WorkOrderStatus | 'invoiced'; at: string; reason?: string; completedOn?: string }

export interface ServiceDates {
  start?: string
  finish?: string
  delivery?: string
  trackDelivery?: boolean
}

export interface WorkOrderInput {
  noCharge?: string
  plan?: ServiceDates
  appointmentId?: string
  requestId?: string
  employeeId?: string
  scheduled?: string
  durationMinutes?: number
  priority?: 'normal' | 'high' | 'urgent'
  instructions?: string
  internalNotes?: string
  attachments?: WorkAttachment[]
  customerId: string
  description: string
  items: WorkOrderLine[]
}

export interface WorkOrder extends WorkOrderInput {
  amendments?: {at:string;actor:string;reason:string;prior:import('./quotation').QuoteSnapshot;estimate?:import('./service-stock').StockQuote;status:WorkOrderStatus}[]
  progressLog?: {at:string;actor:string;serviceId:string;completed:number}[]
  inventoryEstimate?: import('./service-stock').StockQuote
  scheduleHistory?: { at: string; actor: string; previous?: ServiceDates; plan: ServiceDates }[]
  delivered?: { at: string; actor: string; date: string }
  costing?: import('./service-costs').CostFile
  advances?: ServiceAdvance[]
  originalQuoteMinor?: string
  quoteRevisions?: import('./quotation').QuoteSnapshot[]
  reviews?: { saleId: string; decision: 'distinct' | 'linked'; evidence: string; at: string; actor: string }[]
  schema?: 1
  employeeName?: string
  history?: WorkStep[]
  id: string
  customerName: string
  environment: NetworkId
  currency: CurrencyCode
  status: WorkOrderStatus
  total: number
  date: string
  saleId?: string
}

export interface AppointmentInput {
  customerId: string
  serviceId: string
  employeeId?: string
  startsAt: string
  durationMinutes: number
}

export interface Appointment extends AppointmentInput {
  id: string
  environment: NetworkId
  customerName: string
  serviceName: string
  employeeName?: string
  status: 'scheduled' | 'completed' | 'canceled'
  saleId?: string
}

export type ServicePricing = 'fixed' | 'starting' | 'quote'
export interface CatalogService {
  materials?: MaterialRole[]
  pricing?: ServicePricing
  currency?: CurrencyCode
  category?: string
  description?: string
  id: string
  environment: NetworkId
  name: string
  price?: number
  durationMinutes?: number
  active: boolean
}

export type SaleItemReference =
  | { productId: string; serviceId?: never }
  | { serviceId: string; productId?: never }

export type SaleItem = SaleItemReference & {
  landedBasis?:{unit:number;prior:string;remaining:string}
  use?: PartUse
  discount?: number
  description?: string
  costFxId?: string
  costPending?: true
  quantityUnit?: 'kg'
  name: string
  qty: number
  price: number
  cost: number
}

export interface Sale {
  delivery?:import('./trade-freight').TradeFreight
  cogsZeroReview?: { key:string; reason:string; evidence:string; originalEntry:string; reviewer:string; at:string; fxEvidence:string }
  cogsRecoveryId?: string
  intentPayload?: string
  cogsStatus?: 'pending_review'
  /** Original denomination captured at creation; legacy records may lack it. */
  currency?: CurrencyCode
  workOrderId?: string
  appointmentId?: string
  id: string
  date: string
  customerId?: string
  customerName: string
  items: SaleItem[]
  total: number
  cogs: number
  method: PayMethod
  accountId?: string
  /** Data do cancelamento (YYYY-MM-DD). Vendas canceladas não contam nos indicadores. */
  canceledAt?: string
  /** Ambiente de origem da venda. Imutável após criação. */
  environment?: Environment
  /** Intenção estável da operação (idempotência). Reenvios com a mesma chave não duplicam. */
  intentId?: string
}

export interface Employee {
  salaryCurrency?: CurrencyCode
  countryCode?: string
  phoneE164?: string
  id: string
  name: string
  role: string
  salary: number
  wallet: string
  admission: string
  active: boolean
  /** Ambiente operacional do funcionário. */
  environment?: Environment
  // --- Campos opcionais (fase UI 2.0) ---
  /** Matrícula interna. */
  registration?: string
  /** Departamento. */
  department?: string
  /** Email profissional. */
  email?: string
  /** Telefone. */
  phone?: string
  /** Tipo de vínculo (texto livre: CLT, PJ, estágio…). */
  contractType?: string
  /** Centro de custo (referência informativa, sem vínculo contábil nesta fase). */
  costCenter?: string
  /** Observações administrativas. */
  notes?: string
}

export interface TreasuryOp {
  recipientSupplierId?: string
  supplierSeparatePayment?: { orgId:string; document:string; actor:string; at:string }
  supplierFundingCorrection?: string
  payrollAuthorization?: {orgId:string; employeeId:string; month:string; amountMinor:string; beneficiary:string}
  fundingDocument?: {orgId:string; depositor:string; txHash:string; reference:string}
  payrollRecovery?: {originalSettlementId:string; document:string; actor:string; at:string}
  id: string
  date: string
  kind: 'deposit' | 'spend'
  chain: string
  destChain?: string
  amount: string
  txHash?: string
  explorerUrl?: string
  recipient?: string
  accountId?: string
  note: string
  /** Carteira conectada (origem dos fundos). Usada na verificação de depósito. */
  wallet?: string
  /** Identificador da transferência no Gateway (para consulta de status via provider). */
  transferId?: string
  monitorBurnFee?: boolean
  burnFee?: NonNullable<ReturnType<typeof import('./accounting/gateway-burn-fee').gatewayBurnFee>>
  reportedFees?: { type:string; token:string; amount:string }[]
  /** Estado de liquidação. Ausente (registros antigos) = legado/desconhecido (tratar como pendente). */
  status?: TreasuryOpStatus
  receiptEvidence?: { gatewayProof?: import('./accounting/verify').Verification['gatewayProof']; chainId: number; txHash: string; to: string; amountMinor: string; blockNumber: string; accountId?: string }
  /** Estado contábil (separado do on-chain): settled / partially_settled / requires_review / unallocated. */
  accountingStatus?: AccountingStatus
  /** Valor (na moeda da conta) efetivamente alocado a esta obrigação. */
  allocatedAmount?: number
  /** Excesso não alocado (na moeda da conta) quando o pagamento supera o saldo em aberto. */
  unallocatedAmount?: number
  /** Quando a liquidação foi confirmada (verificada on-chain). */
  settledAt?: string
  /** Id da liquidação (AccountSettlement) criada ao confirmar. */
  settlementId?: string
  /** Motivo de revisão/falha (ex.: fx_required, no_evidence, destination_unverified). */
  reviewReason?: string
}

/** USDC é uma moeda do app como as outras: nunca é tratado como equivalente de USD (não há conversão automática). */
export type CurrencyCode = 'USDC' | 'BRL' | 'USD' | 'EUR'

export interface PaymentRequest {
  depositAccountingDate?: string
  quotedUsdcMinor?: string
  paymentTag?: ReturnType<typeof import('./payment-tag').newPaymentTag>
  depositEvidence?: import('./gateway-deposit-proof').DepositEvidence
  id: string
  accountId: string
  description: string
  /** Valor da conta na moeda do negócio, no momento da cobrança. */
  fiatAmount: number
  /** Valor exato em USDC (inclui uma pequena marca única para identificar o pagamento). */
  amount: string
  chainKey: string
  chainId: number
  /** Carteira que recebe. */
  recipient: string
  createdAt: string
  /** Bloco da rede quando a cobrança foi criada; a conciliação começa daqui. */
  fromBlock: string
  scannedTo?: string
  status: 'open' | 'paid' | 'canceled'
  /** Via de pagamento: transferência legada, depósito Circle Gateway (verificação independente) ou depósito direto (sem backend). */
  paymentRail?: 'legacy_transfer' | 'circle_gateway' | 'gateway_direct'
  /** Conta institucional creditada pelo depósito direto Circle Gateway (apenas `gateway_direct`). */
  depositor?: string
  txHash?: string
  payer?: string
  explorerUrl?: string
  paidAt?: string
}

// ---------- Payment Intent (FIN-04.1B.2.2: checkout nativo Circle Gateway) ----------

export type PaymentIntentState =
  | 'CREATED'
  | 'AWAITING_WALLET'
  | 'AWAITING_APPROVAL'
  | 'APPROVAL_PENDING'
  | 'READY_TO_DEPOSIT'
  | 'AWAITING_SIGNATURE'
  | 'SUBMITTED'
  | 'ONCHAIN_CONFIRMED'
  | 'AWAITING_GATEWAY_VERIFICATION'
  | 'EXPIRED'
  | 'FAILED'
  | 'CANCELED'
  | 'REQUIRES_REVIEW'

export interface PaymentIntentEvent {
  at: string
  state: PaymentIntentState
  note?: string
}

/**
 * Intenção comercial de pagamento USDC via Gateway. Os campos financeiros fundamentais são IMUTÁVEIS
 * após a emissão (valor, beneficiário, ambiente, token); alterações exigem uma nova intenção.
 */
export interface PaymentIntent {
  intentId: string
  organizationId: string
  saleId?: string
  accountId: string
  customerId?: string
  environment: Environment
  chainId: number
  token: string
  gatewayWallet: string
  beneficiary: string
  /** Valor na moeda contábil. */
  amount: number
  /** Decimal textual autoritativo na moeda contábil (fonte exata, sem float). */
  amountDecimal?: string
  currency: CurrencyCode
  /** Valor na moeda contábil em unidades mínimas (string BigInt). */
  amountMinor?: string
  /** Valor USDC em unidades mínimas (string BigInt). */
  usdcMinor: string
  /** Cotação usada na conversão (unidades da moeda original por 1 USDC, decimal textual). */
  rate?: string
  createdAt: string
  expiresAt: string
  state: PaymentIntentState
  txHashes: string[]
  history: PaymentIntentEvent[]
  /** Chave de idempotência (opcional): a mesma chave retorna a intenção existente. */
  idempotencyKey?: string
  /** Fingerprint canônico dos parâmetros financeiros imutáveis (idempotência). */
  fingerprint?: string
  /** Referência pública opaca do checkout (ou seu hash). Ausente = link ainda não emitido. */
  checkoutToken?: string
}

// ---------- Payment Attempt & Reservation (FIN-04.1B.2.2A.1) ----------

export type PaymentAttemptState =
  | 'CREATED'
  | 'APPROVAL_PENDING'
  | 'READY'
  | 'AWAITING_SIGNATURE'
  | 'SUBMITTED'
  | 'CONFIRMED'
  | 'REVERTED'
  | 'AMBIGUOUS'
  | 'CANCELED'
  | 'REQUIRES_REVIEW'

export interface PaymentAttemptEvent {
  eventId: string
  at: string
  from: PaymentAttemptState | null
  to: PaymentAttemptState
  source: 'user' | 'system' | 'verifier'
  reason?: string
}

export interface PaymentAttempt {
  attemptId: string
  intentId: string
  organizationId: string
  environment: 'mainnet' | 'testnet'
  chainId: number
  payer: string
  beneficiary: string
  gatewayWallet: string
  token: string
  usdcMinor: string
  state: PaymentAttemptState
  approvalTxHash?: string
  depositTxHash?: string
  submissionStartedAt?: string
  submittedAt?: string
  confirmedAt?: string
  evidenceId?: string
  blockNumber?: string
  blockHash?: string
  createdAt: string
  updatedAt: string
  history: PaymentAttemptEvent[]
}

export type PaymentReservationState = 'HELD' | 'RELEASED' | 'CONSUMED' | 'REQUIRES_REVIEW'

export interface PaymentReservation {
  reservationId: string
  intentId: string
  accountId: string
  organizationId: string
  environment: 'mainnet' | 'testnet'
  currency: string
  /** Valor reservado em unidades mínimas da moeda original (string BigInt). */
  amountMinor: string
  state: PaymentReservationState
  createdAt: string
  releasedAt?: string
  releaseReason?: string
}

export interface Settings {
  /** Browser AI workspace identity, carried by explicit backup export/restore. */
  aiWorkspaceId?: string
  businessRegistration?: import('./registration').CompanyIdentity
  accountingTimeZone?: string
  company: string
  branch: string
  owner: string
  currency: CurrencyCode
  /** Quantas unidades da moeda do negócio valem 1 USDC. Definido pelo usuário. */
  usdcRate: number | null
  /** Acima deste total em USDC, a tesouraria exige uma confirmação extra. */
  approvalLimit: number | null
  /** Endereço institucional da Treasury que RECEBE os pagamentos comerciais (não a carteira do operador). */
  treasuryRecipient?: string
  /** Beneficiário institucional POR AMBIENTE (substitui progressivamente o campo global). */
  treasuryRecipients?: Partial<Record<NetworkId, string>>
  /** Conta institucional CREDITADA pelo Circle Gateway (depositor) por ambiente — opcional. */
  treasuryDepositors?: Partial<Record<NetworkId, string>>
}

// ---------- Logística (fase 1A: remessas e rastreamento manual) ----------

export type ShipmentDirection = 'inbound' | 'outbound' | 'transfer'

export type ShipmentStatus =
  | 'draft'
  | 'ready'
  | 'dispatched'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'returned'
  | 'delayed'
  | 'exception'

export interface ShipmentParty {
  address?:string
  /** Nome do local ou da empresa (ex.: Armazém central). */
  name: string
  city: string
  /** País (nome ou código ISO). Texto livre nesta fase. */
  country: string
}

export interface ShipmentPackage {
  id: string
  weightKg: number
  lengthCm: number
  widthCm: number
  heightCm: number
}

export interface ShipmentItem {
  quantityUnit?: 'kg'
  /** Código HS/NCM do item (remessas internacionais). */
  hsCode?: string
  id: string
  /** Produto do estoque, quando houver. O estoque NÃO é alterado por remessas nesta fase. */
  productId?: string
  name: string
  sku: string
  qty: number
}

export type ShipmentDocumentType = 'invoice' | 'packing_list' | 'bill_of_lading' | 'proof_of_delivery' | 'other'

/** Referência a um documento de apoio (número e tipo). Arquivos ainda não são armazenados. */
export interface ShipmentDocument {
  id: string
  type: ShipmentDocumentType
  reference: string
  addedAt: string
  addedBy: string
}

export type ShipmentEventKind = 'created' | 'status' | 'tracking' | 'edit' | 'document' | 'fulfillment' | 'receipt' | 'freight'

/** Registro de auditoria. Eventos nunca são editados nem apagados. */
export interface ShipmentEvent {
  id: string
  kind: ShipmentEventKind
  /** Quando o registro foi feito no sistema (ISO). */
  at: string
  /** Quando o fato ocorreu, informado pelo usuário (ISO). Usado em eventos de rastreio. */
  occurredAt?: string
  fromStatus?: ShipmentStatus
  toStatus?: ShipmentStatus
  location?: string
  description: string
  /** Campos alterados (kind 'edit'), tipo do documento (kind 'document'), etapa (kind 'fulfillment': pick, pack, pod, close) ou modo de estoque (kind 'receipt'). */
  fields?: string[]
  /** Origem da informação: 'manual' (digitada por uma pessoa) ou 'carrier' (webhook assinado e verificado de uma transportadora). Hoje só existem eventos manuais. */
  source: 'manual' | 'carrier'
  /** Identificador do evento na transportadora (idempotência dos eventos 'carrier'). */
  externalId?: string
  actor: string
}

/** Hoje só existe o adaptador manual (modelo de URL de rastreio). Integrações reais com transportadoras entram como novos adaptadores. */
export type CarrierAdapterId = 'manual'

export interface CarrierServiceLevel {
  id: string
  name: string
  minDays: number
  maxDays: number
}

/** Estrutura de custo informada pelo usuário. Serve só para estimar o frete, nunca é uma cotação da transportadora. */
export interface CarrierCostStructure {
  currency: CurrencyCode
  baseFee: number
  perKg: number
}

export interface Carrier {
  id: string
  orgId: string
  name: string
  adapter: CarrierAdapterId
  /** Países atendidos (código ou nome, como digitado). */
  countries: string[]
  methods: string[]
  contactName: string
  email: string
  phone: string
  /** Modelo de URL de rastreio com {tracking}. Vazio = sem link. */
  trackingUrlTemplate: string
  serviceLevels: CarrierServiceLevel[]
  cost?: CarrierCostStructure
  active: boolean
  /** Ambiente operacional da transportadora. */
  environment?: Environment
  createdAt: string
  updatedAt: string
}

export interface FreightFee {
  id: string
  label: string
  amount: number
}

/**
 * Detalhes de custo da remessa. O frete base continua em `Shipment.freightCost`; o custo total é
 * frete + seguro + taxas. `postedAccountId` liga o custo à conta a pagar já criada (evita lançar duas vezes).
 */
export interface FreightDetail {
  estimated?: number
  insurance: number
  fees: FreightFee[]
  postedAccountId?: string
  postedAt?: string
}

export type Incoterm = 'EXW' | 'FCA' | 'FAS' | 'FOB' | 'CFR' | 'CIF' | 'CPT' | 'CIP' | 'DAP' | 'DPU' | 'DDP'

/** Dados de remessa internacional informados manualmente. Nada aqui é calculado nem atesta conformidade aduaneira. */
export interface InternationalInfo {
  incoterm?: Incoterm
  customsRef: string
  importExportRef: string
  dutiesAmount: number
  taxesAmount: number
}

export interface ShipmentOrderRef {
  kind: 'sale' | 'purchase'
  /** Id da venda ou da compra registrada (validado). Sem id, é só uma referência de texto. */
  id?: string
  label: string
}

/** Item de uma compra registrada. */
export interface PurchaseRefItem {
  quantityUnit?: 'kg'
  packaging?: PurchasePackaging
  productId: string
  name: string
  sku: string
  qty: number
  cost: number
}

/**
 * Registro leve de cada compra feita na aba Compras (a partir da fase 1B).
 * `stockPosted` diz se o estoque já foi somado: true no fluxo padrão (a compra soma na hora) e false quando a compra
 * aguarda o recebimento físico. Garante que o estoque seja somado uma única vez, no registro ou no recebimento.
 */
export interface PurchaseRef {
  inbound?:import('./trade-freight').TradeFreight
  currency?: CurrencyCode
  id: string
  date: string
  supplierId?: string
  supplierName: string
  items: PurchaseRefItem[]
  total: number
  stockPosted: boolean
  awaitsReceipt?: boolean
  /** Recebimento que somou o estoque (só quando a compra aguardava recebimento). */
  receiptId?: string
  /** Quantidade aceita acumulada (soma dos recebimentos parciais). Ausente = 0/legado. */
  receivedQty?: number
  /** Intenção estável da operação (idempotência). Reenvios com a mesma chave não duplicam. */
  intentId?: string
  createdAt: string
  /** Ambiente de origem da compra. Imutável após criação. */
  environment?: Environment
}

/** Expedição de uma remessa de saída: separação, embalagem, conferência de estoque, comprovante e fechamento. */
export interface Fulfillment {
  /** Quantidade separada por item da remessa (id do item → quantidade). */
  picks: Record<string, number>
  packedAt?: string
  packedBy?: string
  /**
   * Como o estoque foi validado. 'sale_deducted': a venda ligada já baixou o estoque, nada é baixado de novo.
   * 'on_hand': remessa sem venda, apenas conferido que há saldo (sem baixa).
   */
  stockCheck?: { mode: 'sale_deducted' | 'on_hand'; checkedAt: string }
  pod?: { receivedBy: string; reference: string; note: string; at: string; recordedBy: string }
  closedAt?: string
}

export type ReturnStatus = 'requested' | 'authorized' | 'rejected' | 'inspected' | 'closed' | 'cancelled'
export type ReturnCondition = 'good' | 'damaged' | 'defective'
export type ReturnDecision = 'restock' | 'discard' | 'return_to_supplier'

export interface ReturnLine {
  /** Item da remessa de saída original. */
  itemId: string
  productId?: string
  name: string
  sku: string
  qty: number
}

export interface ReturnInspectionLine {
  itemId: string
  receivedQty: number
  condition: ReturnCondition
  /** Só 'restock' devolve ao estoque, e só para itens em bom estado. */
  decision?: ReturnDecision
}

export interface ReturnEvent {
  id: string
  at: string
  actor: string
  action: 'requested' | 'authorized' | 'rejected' | 'shipment_created' | 'inspected' | 'closed' | 'cancelled'
  note: string
}

/** Autorização de devolução (RMA): logística reversa de uma remessa de saída já entregue. */
export interface ReturnAuthorization {
  id: string
  orgId: string
  shipmentId: string
  saleId?: string
  lines: ReturnLine[]
  reason: string
  status: ReturnStatus
  returnShipmentId?: string
  inspection?: { lines: ReturnInspectionLine[]; notes: string; at: string; by: string; restocked: { productId: string; qty: number }[] }
  resolution?: { kind: 'refund' | 'replacement' | 'none'; reference: string; note: string; at: string; by: string }
  events: ReturnEvent[]
  /** Ambiente de origem da devolução. Imutável após criação. */
  environment?: Environment
  createdAt: string
  updatedAt: string
}

export type ReceiptStockMode = 'posted' | 'already_counted'

export interface ReceiptLine {
  itemId: string
  productId?: string
  name: string
  sku: string
  expectedQty: number
  receivedQty: number
  damagedQty: number
  /** Recebido menos danificado: é o que entra no estoque quando o modo é 'posted'. */
  acceptedQty: number
  discrepancy: 'none' | 'short' | 'over' | 'damaged'
}

export interface GoodsReceipt {
  freightMinor?:string
  landedMinor?:string
  /** O operador encerrou o saldo pendente desta remessa, com justificativa em notes. */
  closedWithDifference?: true
  id: string
  orgId: string
  shipmentId: string
  purchaseId?: string
  lines: ReceiptLine[]
  stockMode: ReceiptStockMode
  acquisitionValue?: number
  accountingDate?: string
  operationId?: string
  notes: string
  receivedAt: string
  receivedBy: string
  /** Ambiente de origem do recebimento. Imutável após criação. */
  environment?: Environment
}

export type IncidentReason = 'exception' | 'delay' | 'damage' | 'documents' | 'stalled' | 'no_tracking' | 'awaiting_receipt'
export interface IncidentResolution {
  evidenceIds: string[]
  assignee?: string
  at?: string
}

export interface IncidentFollowUp {
  /** Evidence in history that still belongs to the manually reopened case. */
  reopenedEvidenceIds?: string[]
  resolution?: IncidentResolution
  history?: IncidentResolution[]
  assignee?: string
  status: 'open' | 'working' | 'resolved'
}

export interface Shipment {
  tradeFreightId?:string
  /** First recorded ETA. Null means earlier edits make the original date unknowable. */
  promisedDelivery?: string | null
  incidentFollowUp?: Partial<Record<IncidentReason, IncidentFollowUp>>
  /** Código único e legível (SHP-0001). */
  id: string
  /** Referência de organização, preparada para multiempresa. */
  orgId: string
  direction: ShipmentDirection
  status: ShipmentStatus
  orderRef?: ShipmentOrderRef
  origin: ShipmentParty
  destination: ShipmentParty
  senderName: string
  recipientName: string
  carrier: string
  trackingNumber: string
  method: string
  packages: ShipmentPackage[]
  items: ShipmentItem[]
  declaredValue: number
  currency: CurrencyCode
  freightCost: number
  /** Data estimada de entrega (YYYY-MM-DD). */
  estimatedDelivery?: string
  /** Data real de entrega (YYYY-MM-DD). */
  deliveredAt?: string
  documents: ShipmentDocument[]
  events: ShipmentEvent[]
  carrierId?: string
  freight?: FreightDetail
  international?: InternationalInfo
  /** Devolução (RMA) à qual esta remessa de retorno pertence. Ela não passa pelo recebimento comum. */
  returnId?: string
  /** Expedição (só remessas de saída com itens do estoque). */
  fulfillment?: Fulfillment
  /** Recebimento de mercadorias (só remessas de entrada). Impede receber duas vezes. */
  receiptId?: string
  /** Ambiente de origem da remessa. Imutável após criação. */
  environment?: Environment
  createdAt: string
  updatedAt: string
}

import type { LedgerState } from './accounting/types'
import type { AccountingStatus, TreasuryOpStatus } from './accounting/settlement'
import type { NetworkId } from './network'

export interface AppData {
  enterpriseReceipts?: import('./enterprise/actions').EnterpriseReceipt[]
  services: CatalogService[]
  appointments: Appointment[]
  workOrders: WorkOrder[]
  supplierCostTables: SupplierCostTable[]
  products: Product[]
  moves: StockMove[]
  contacts: Contact[]
  entries: Entry[]
  accounts: Account[]
  sales: Sale[]
  employees: Employee[]
  treasuryOps: TreasuryOp[]
  requests: PaymentRequest[]
  shipments: Shipment[]
  carriers: Carrier[]
  returns: ReturnAuthorization[]
  purchases: PurchaseRef[]
  receipts: GoodsReceipt[]
  /** Intenções de pagamento USDC nativas (checkout Circle Gateway). */
  paymentIntents: PaymentIntent[]
  /** Tentativas de pagamento vinculadas a intenções. */
  paymentAttempts: PaymentAttempt[]
  /** Reservas financeiras vinculadas a intenções. */
  paymentReservations: PaymentReservation[]
  /** Razão contábil (motor de partida dobrada). Ver docs/accounting-engine.md. */
  ledger: LedgerState
  settings: Settings
}

export const CAT_SALES = 'Vendas'
export const CAT_PURCHASE = 'Compra de mercadorias'
export const CAT_PAYROLL = 'Folha de pagamento'
export const CAT_LOGISTICS = 'Logística'
export const INCOME_CATEGORIES = [
  'Serviços prestados',
  'Outras receitas',
  'Rendimentos',
  'Venda de mercadorias',
  'Venda de produtos',
  'Consultoria',
  'Assinaturas e mensalidades',
  'Comissões',
  'Licenciamento e royalties',
  'Contratos recorrentes',
  'Juros recebidos',
  'Multas recebidas',
  'Descontos financeiros obtidos',
  'Aluguéis recebidos',
  'Indenizações',
] as const
export const EXPENSE_CATEGORIES = [
  CAT_PURCHASE,
  CAT_PAYROLL,
  'Aluguel',
  'Impostos',
  'Marketing',
  'Serviços e utilidades',
  'Logística',
  'Outras despesas',
  'Matéria-prima',
  'Insumos',
  'Embalagens',
  'Fretes',
  'Manutenção',
  'Serviços terceirizados',
  'Energia elétrica',
  'Água e saneamento',
  'Internet e telefonia',
  'Software e assinaturas',
  'Material de escritório',
  'Marketing e publicidade',
  'Consultoria e assessoria',
  'Seguros',
  'Viagens e deslocamentos',
  'Benefícios',
  'Encargos trabalhistas',
  'Treinamento',
  'Reembolsos a funcionários',
  'Impostos e tributos',
  'Taxas bancárias',
  'Juros',
  'Multas',
  'Tarifas financeiras',
  'Taxas de transação',
  'Outras obrigações',
] as const
