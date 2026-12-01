/**
 * Recebimento "Gateway Direto" (sem backend) — FIN integração Circle Gateway.
 *
 * Fluxo isolado do fluxo comercial (que usa `/api/payment-intents`): permite que o comerciante
 * gere uma cobrança USDC e receba o pagamento usando APENAS os contratos + API oficiais do
 * Circle Gateway (via `appKit.unifiedBalance.depositFor` no lado do pagador), sem depender do
 * servidor Bun. A detecção é on-chain (evento `Transfer` para o GatewayWallet com marca única),
 * reutilizando o mecanismo de conciliação do fluxo legado.
 *
 * Nada aqui depende do backend; nenhum segredo vai para o frontend.
 */
import type { Address } from 'viem'
import { gatewayConfigFor, validateBeneficiary } from './gateway-config'
import type { NetworkId } from './network'
import type { GatewayChainId } from './gateway'
import { t } from './i18n'
import type { PaymentRequest, Settings } from './types'

/** Contexto de recebimento direto: contrato GatewayWallet + conta institucional creditada. */
export interface GatewayDirectReceiving {
  environment: NetworkId
  chainId: GatewayChainId
  gatewayWallet: Address
  token: Address
  depositor: Address
}

/**
 * Resolve a conta institucional (depositor) creditada pelo depósito direto Circle Gateway.
 * Usa `treasuryDepositors` com fallback para `treasuryRecipients` — nunca o GatewayWallet nem
 * a carteira conectada. Sem configuração válida, retorna `null` (configuração pendente).
 */
export function gatewayDirectDepositor(
  settings: { treasuryDepositors?: Partial<Record<NetworkId, string>>; treasuryRecipients?: Partial<Record<NetworkId, string>> },
  environment: NetworkId,
): Address | null {
  const candidate = (settings.treasuryDepositors?.[environment] ?? settings.treasuryRecipients?.[environment] ?? '').trim()
  const validation = validateBeneficiary(candidate, environment)
  return validation.ok ? validation.value : null
}

/**
 * Contexto de recebimento direto (destino do depósito = GatewayWallet oficial; conta creditada
 * = depositor institucional). `null` quando o depositor não está configurado.
 */
export function gatewayDirectReceiving(
  settings: { treasuryDepositors?: Partial<Record<NetworkId, string>>; treasuryRecipients?: Partial<Record<NetworkId, string>> },
  environment: NetworkId,
): GatewayDirectReceiving | null {
  const depositor = gatewayDirectDepositor(settings, environment)
  if (!depositor) return null
  const cfg = gatewayConfigFor(environment)
  return {
    environment,
    chainId: cfg.chainId as GatewayChainId,
    gatewayWallet: cfg.gatewayWallet,
    token: cfg.usdcToken,
    depositor,
  }
}

// -----------------------------------------------------------------------------------------------------------
// Verificação de integridade (GATEWAY-DIRECT 1.1)
// -----------------------------------------------------------------------------------------------------------

export type GatewayDirectRejection = 'wrong_rail' | 'wrong_chain' | 'invalid_gateway_wallet' | 'invalid_depositor'

/** Razão de rejeição ao liquidar: integridade + estado + hash/replay. */
export type GatewayDirectSettleReason = GatewayDirectRejection | 'not_found' | 'not_open' | 'invalid_tx' | 'duplicate_tx' | 'no_evidence' | 'ambiguous_charge' | 'storage_unavailable'

export type GatewayDirectSettleResult = { ok: true } | { ok: false; reason: GatewayDirectSettleReason }

/** Campos financeiros IMUTÁVEIS de uma cobrança `gateway_direct` (não podem mudar após a criação). */
export const GATEWAY_DIRECT_IMMUTABLE_FIELDS = ['amount', 'recipient', 'depositor', 'paymentRail', 'chainId', 'chainKey', 'accountId', 'fiatAmount', 'quotedUsdcMinor', 'paymentTag', 'depositAccountingDate', 'depositEvidence', 'txHash', 'paidAt', 'payer', 'explorerUrl'] as const

/**
 * Valida a integridade de uma cobrança `gateway_direct` contra a configuração institucional atual.
 * Confirma: via correta, chain correta, destino = GatewayWallet oficial e depositor configurado e
 * idêntico ao registrado na cobrança. Nunca usa o GatewayWallet/Minter/USDC como depositor.
 */
export function verifyGatewayDirectRequest(
  request: Pick<PaymentRequest, 'paymentRail' | 'chainId' | 'recipient' | 'depositor'>,
  settings: Settings,
  environment: NetworkId,
): { ok: true; depositor: Address } | { ok: false; reason: GatewayDirectRejection } {
  if (request.paymentRail !== 'gateway_direct') return { ok: false, reason: 'wrong_rail' }
  const cfg = gatewayConfigFor(environment)
  if (request.chainId !== cfg.chainId) return { ok: false, reason: 'wrong_chain' }
  if (!request.recipient || request.recipient.toLowerCase() !== cfg.gatewayWallet.toLowerCase()) return { ok: false, reason: 'invalid_gateway_wallet' }
  const depositor = gatewayDirectDepositor(settings, environment)
  if (!depositor) return { ok: false, reason: 'invalid_depositor' }
  if (!request.depositor || request.depositor.toLowerCase() !== depositor.toLowerCase()) return { ok: false, reason: 'invalid_depositor' }
  return { ok: true, depositor }
}

/** Mensagem clara de rejeição (observabilidade do watcher), sem alterar o fluxo feliz. */
export function gatewayDirectRejectionMessage(reason: GatewayDirectSettleReason): string {
  switch (reason) {
    case 'storage_unavailable':
      return t('Persistência indisponível. Tente novamente.', 'Storage unavailable. Retry.')
    case 'wrong_rail':
      return t('Cobrança sem via gateway_direct.', 'Charge without the gateway_direct rail.')
    case 'wrong_chain':
      return t('Rede da cobrança divergente da rede Arc atual.', 'Charge chain differs from the current Arc chain.')
    case 'invalid_gateway_wallet':
      return t('Destino do depósito não é o GatewayWallet oficial.', 'Deposit destination is not the official GatewayWallet.')
    case 'invalid_depositor':
      return t('Conta depositante institucional ausente ou divergente.', 'Institutional depositor account missing or mismatched.')
    case 'not_found':
      return t('Cobrança não encontrada.', 'Charge not found.')
    case 'not_open':
      return t('Cobrança já liquidada ou cancelada.', 'Charge already settled or canceled.')
    case 'invalid_tx':
      return t('Hash de transação inválido.', 'Invalid transaction hash.')
    case 'duplicate_tx':
      return t('Transação já usada em outra cobrança.', 'Transaction already used by another charge.')
    default:
      return t('Pagamento rejeitado.', 'Payment rejected.')
  }
}
