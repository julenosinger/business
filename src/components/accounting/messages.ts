import { t } from '@/lib/i18n'
import type { PostErrorCode } from '@/lib/accounting/types'
import type { ReconReason } from '@/lib/accounting/reconcile-center'
import type { EventType, SourceModule } from '@/lib/accounting/types'

/** Mensagens de erro do razão para a interface (PT/EN). */
export function ledgerError(code: PostErrorCode): string {
  const m: Partial<Record<PostErrorCode, string>> = {
    not_authorized: t('Somente um usuário pode fazer esta alteração.', 'Only a user can make this change.'),
    invalid_code: t('Código inválido (até 12 letras, números, ponto ou hífen).', 'Invalid code (up to 12 letters, digits, dot or hyphen).'),
    duplicate_code: t('Já existe uma conta com este código.', 'An account with this code already exists.'),
    invalid_name: t('Informe o nome da conta.', 'Enter the account name.'),
    invalid_parent: t('Conta-pai inválida (precisa ser da mesma classe e não pode formar ciclo).', 'Invalid parent account (must share the class and cannot form a cycle).'),
    invalid_subtype: t('O tipo escolhido não combina com a classe da conta.', 'The chosen type does not match the account class.'),
    immutable_field: t('Classe e tipo não podem mudar depois que a conta tem lançamentos ou filhas.', 'Class and type cannot change once the account has entries or children.'),
    account_in_use: t('A conta tem lançamentos ou contas filhas e não pode ser excluída.', 'The account has entries or child accounts and cannot be deleted.'),
    last_active_subtype: t('É a única conta ativa deste tipo; os lançamentos automáticos dependem dela.', 'This is the only active account of its type; automatic posting depends on it.'),
    not_found: t('Registro não encontrado.', 'Record not found.'),
    invalid_review: t('Informe uma nota (mín. 3 caracteres) ou o hash da transação. Links de evidência devem usar https.', 'Enter a note (min. 3 characters) or the transaction hash. Evidence links must use https.'),
    not_pending: t('Este item não está mais pendente.', 'This item is no longer pending.'),
    invalid_fx: t('Taxa inválida: informe moedas diferentes, taxa decimal positiva, fonte e data.', 'Invalid rate: use different currencies, a positive decimal rate, a source and a date.'),
    invalid_obligation_balance: t('Obrigação ou saldo contábil incompatível com a baixa.', 'Obligation or ledger balance is incompatible with the settlement.'),
    invalid_amount: t('Valor inválido.', 'Invalid amount.'),
    invalid_date: t('Data inválida.', 'Invalid date.'),
    invalid_rate: t('Taxa inválida.', 'Invalid rate.'),
    not_estimated: t('A taxa já foi confirmada.', 'The fee is already confirmed.'),
    invalid_source: t('Informe a origem da taxa.', 'Enter the fee source.'),
    invalid_currency: t('Moeda inválida.', 'Invalid currency.'),
    period_closed: t('Período fechado: este mês não aceita lançamentos nem estornos. Reabra o período para ajustar.', 'Closed period: this month does not accept postings or reversals. Reopen the period to adjust.'),
    period_not_found: t('Período não encontrado.', 'Period not found.'),
    period_already_closed: t('O período já está fechado.', 'The period is already closed.'),
    period_not_closed: t('O período não está fechado.', 'The period is not closed.'),
    invalid_period: t('Período inválido (use o formato AAAA-MM).', 'Invalid period (use YYYY-MM).'),
    reason_required: t('Informe o motivo (mín. 3 caracteres).', 'Enter a reason (min. 3 characters).'),
  }
  return m[code] ?? t(`Operação recusada (${code}).`, `Operation rejected (${code}).`)
}

export const explainLedger = (codes: PostErrorCode[]): string => [...new Set(codes.map(ledgerError))].join(' ')

export function reasonText(reason: ReconReason): string {
  const m: Record<ReconReason, string> = {
    supplier_funding_mismatch: t('Baixa em Caixa e pagamento Gateway para a mesma obrigação.', 'Cash settlement and Gateway payment for the same obligation.'),
    supplier_payment_unallocated: t('Pagamento Gateway sem alocação comprovada. Confira se houve outro pagamento.', 'Gateway payment without verified allocation. Check for a separate payment.'),
    supplier_evidence_reused: t('Evidência associada a mais de uma operação.', 'Evidence linked to more than one operation.'),
    economic_mismatch: t('A classificação ou a evidência difere da origem.', 'Classification or evidence differs from the source.'),
    corrected: t('Corrigido por estorno vinculado.', 'Corrected by linked reversal.'),
    opening_missing: t('Estoque inicial sem lançamento. Confira o documento de abertura.', 'Opening inventory entry missing. Check the opening document.'),
    shipment_incomplete: t('Conferir situação da remessa e recebimentos.', 'Check shipment status and goods receipts.'),
    receipt_date_mismatch: t('Data operacional e competência registrada divergem.', 'Goods receipt and journal dates differ.'),
    unallocated_receipt: t('Crédito verificado com diferença a classificar.', 'Verified credit with an unclassified difference.'),
    deposit_refund_review: t('Ordem cancelada com sinal em aberto. Revise a devolução.', 'Canceled work order with an open deposit. Review the refund.'),
    advance_remaining: t('Adiantamento em aberto após recebimento integral.', 'Advance outstanding after full receipt.'),
    inventory_difference: t('Valor do estoque diverge do razão. Revisar origem, moeda e arredondamentos.', 'Inventory differs from the ledger. Review origin, currency and rounding.'),
    ok: t('Conferido com o razão.', 'Matches the ledger.'),
    legacy_unledgered: t('Registro anterior ao razão (moeda não registrada): sem lançamento contábil.', 'Record created before the ledger (currency not recorded): no journal entry.'),
    amount_mismatch: t('O valor difere do lançamento contábil.', 'The amount differs from the journal entry.'),
    duplicate_posting: t('Há mais de um lançamento ativo para este registro.', 'More than one active journal entry exists for this record.'),
    duplicate_candidate: t('Possível duplicidade: mesmo dia, tipo, valor, categoria e descrição.', 'Possible duplicate: same day, type, amount, category and description.'),
    removed_record: t('O registro do Livro-Caixa não existe mais, mas o lançamento segue ativo.', 'The Cash Book record no longer exists, but its journal entry is still active.'),
    sale_canceled_unreversed: t('Venda cancelada sem estorno contábil (revisar manualmente).', 'Sale canceled without an accounting reversal (review manually).'),
    sale_cogs_review: t('CMV pendente de comprovação do custo e da moeda.', 'COGS awaits documented cost and currency.'),
    sale_missing: t('Venda sem lançamento contábil.', 'Sale without a journal entry.'),
    purchase_missing: t('Compra sem lançamento contábil.', 'Purchase without a journal entry.'),
    obligation_missing: t('Conta sem lançamento da obrigação (criada antes da integração).', 'Account without an obligation entry (created before the integration).'),
    settlement_missing: t('Conta liquidada sem lançamento da baixa.', 'Settled account without a settlement entry.'),
    pending_confirmation: t('Aguardando confirmação humana com evidência: não é liquidação confirmada.', 'Awaiting human confirmation with evidence: not a confirmed settlement.'),
    no_evidence: t('Sem hash de transação: não há evidência para lançar.', 'No transaction hash: there is no evidence to post.'),
    needs_classification: t('Envio sem conta vinculada: é preciso classificar (pagamento, transferência própria).', 'Send without a linked account: classify it (payment or own transfer).'),
    partial_payment: t('Conta parcialmente liquidada: resta saldo em aberto.', 'Partially settled account: an outstanding balance remains.'),
    outstanding_balance: t('Há saldo em aberto com o fornecedor.', 'There is an outstanding balance with the supplier.'),
    fee_estimated: t('Taxa estimada: ainda não confirmada.', 'Estimated fee: not confirmed yet.'),
    unbalanced: t('Lançamento desbalanceado (débitos ≠ créditos).', 'Unbalanced entry (debits ≠ credits).'),
    event_rejected: t('Evento rejeitado ou falho.', 'Rejected or failed event.'),
  }
  return m[reason]
}

export const SOURCE_LABELS: Record<SourceModule | 'unknown', () => string> = {
  cashbook: () => t('Livro-Caixa', 'Cash Book'),
  sales: () => t('Vendas', 'Sales'),
  purchases: () => t('Compras', 'Purchases'),
  payables: () => t('Contas a pagar', 'Payables'),
  receivables: () => t('Contas a receber', 'Receivables'),
  payroll: () => t('Folha', 'Payroll'),
  logistics: () => t('Logística', 'Logistics'),
  treasury: () => t('Tesouraria', 'Treasury'),
  fees: () => t('Taxas', 'Fees'),
  adjustment: () => t('Ajuste/estorno', 'Adjustment/reversal'),
  unknown: () => '—',
}

export const TYPE_LABELS: Record<EventType, () => string> = {
  'cashbook.income': () => t('Entrada manual', 'Manual inflow'),
  'cashbook.expense': () => t('Saída manual', 'Manual outflow'),
  'sale.recorded': () => t('Venda', 'Sale'),
  'customer.advance': () => t('Adiantamento de cliente', 'Customer advance'),
  'receivable.settled': () => t('Recebimento', 'Receipt'),
  'purchase.recorded': () => t('Compra', 'Purchase'),
  'payable.settled': () => t('Pagamento', 'Payment'),
  'payroll.accrued': () => t('Folha apropriada', 'Payroll accrued'),
  'payroll.paid': () => t('Salário pago', 'Salary paid'),
  'freight.posted': () => t('Frete', 'Freight'),
  'treasury.deposit': () => t('Depósito (tesouraria)', 'Deposit (treasury)'),
  'treasury.transfer_internal': () => t('Transferência interna', 'Internal transfer'),
  'treasury.payment': () => t('Pagamento (tesouraria)', 'Payment (treasury)'),
  'fee.confirmed': () => t('Taxa', 'Fee'),
  'payable.created': () => t('Conta a pagar criada', 'Payable created'),
  'receivable.created': () => t('Conta a receber criada', 'Receivable created'),
  adjustment: () => t('Ajuste', 'Adjustment'),
}

export const CLASS_LABELS = {
  asset: () => t('Ativo', 'Asset'),
  liability: () => t('Passivo', 'Liability'),
  equity: () => t('Patrimônio', 'Equity'),
  revenue: () => t('Receita', 'Revenue'),
  expense: () => t('Despesa', 'Expense'),
} as const

export const SUBTYPE_LABELS: Record<string, () => string> = {
  group: () => t('Grupo (não recebe lançamentos)', 'Group (no postings)'),
  cash: () => t('Caixa', 'Cash'),
  usdc_wallet: () => t('USDC em carteira', 'USDC in wallet'),
  usdc_gateway: () => t('USDC no Gateway', 'USDC in Gateway'),
  receivable: () => t('Contas a receber', 'Receivables'),
  customer_advance: () => t('Adiantamentos de clientes', 'Customer advances'),
  unallocated_receipt: () => t('Recebimentos a classificar', 'Unallocated receipts'),
  supplier_advance: () => t('Adiantamentos a fornecedores', 'Supplier advances'),
  inventory: () => t('Estoque', 'Inventory'),
  payable: () => t('Contas a pagar', 'Payables'),
  payroll_payable: () => t('Folha a pagar', 'Payroll payable'),
  tax_payable: () => t('Impostos a recolher', 'Taxes payable'),
  equity: () => t('Patrimônio líquido', 'Owner equity'),
  opening: () => t('Saldos iniciais/conciliação', 'Opening/reconciliation'),
  revenue_sales: () => t('Receita de vendas', 'Sales revenue'),
  revenue_services: () => t('Receita de serviços', 'Service revenue'),
  revenue_other: () => t('Outras receitas', 'Other revenue'),
  cogs: () => t('Custo das mercadorias', 'Cost of goods sold'),
  expense_operating: () => t('Despesa operacional', 'Operating expense'),
  expense_payroll: () => t('Despesa de folha', 'Payroll expense'),
  expense_freight: () => t('Frete e logística', 'Freight and logistics'),
  expense_fees: () => t('Taxas de gateway/processamento', 'Gateway/processing fees'),
  expense_network: () => t('Taxas de rede (gas)', 'Network (gas) fees'),
  expense_tax: () => t('Impostos e tributos', 'Taxes and levies'),
}
