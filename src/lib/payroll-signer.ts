import type { EIP1193Provider } from 'viem'
import { getAccount } from 'wagmi/actions'
import { config } from '@/config'
import type { Store } from './store'
import type { TreasuryOp } from './types'
import { gatewayChainIdOf } from './network'
import { sameAddress } from './payroll-payment'
import { t } from './i18n'

// A forwarded Gateway payroll spend authorizes the burn with EIP-712. Keep read
// access non-interactive and reserve only when the wallet is about to sign.
export async function preparePayrollSigner(
  provider: EIP1193Provider,
  op: Omit<TreasuryOp, 'date' | 'id'>,
  store: Pick<Store, 'salaryApprovalIsCurrent' | 'reserveSalary'>,
  connectorId: string,
  connection: () => { address?: string; connector?: { uid: string } } = () => getAccount(config),
) {
  let reservation: string | undefined
  const check = async () => {
    const [accounts, chain] = await Promise.all([
      provider.request({ method: 'eth_accounts' }),
      provider.request({ method: 'eth_chainId' }),
    ])
    const active = connection()
    if (active.connector?.uid !== connectorId || !sameAddress(active.address, op.wallet) ||
        !sameAddress(accounts[0], op.wallet) || Number(chain) !== gatewayChainIdOf(op.chain))
      throw Error(t('A carteira ou rede mudou. Reconecte a carteira da folha.', 'The wallet or network changed. Reconnect the payroll wallet.'))
    if (!await store.salaryApprovalIsCurrent(op, reservation))
      throw Error(t('Confira o depositante institucional, a obrigação e as transferências em revisão.', 'Check the institutional depositor, the obligation and transfers under review.'))
    return accounts
  }
  await check()
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return check()
    if (method === 'eth_chainId') return provider.request({method})
    if (method !== 'eth_signTypedData_v4' || !Array.isArray(params) ||
        typeof params[0] !== 'string' || !sameAddress(params[0], op.wallet) || typeof params[1] !== 'string')
      throw Error(t('Solicitação de assinatura incompatível com a folha.', 'Signing request does not match payroll.'))
    const [account] = await check()
    if (!reservation) reservation = await store.reserveSalary(op)
    if (!reservation) throw Error(t('Autorização salarial indisponível.', 'Payroll authorization unavailable.'))
    await check()
    const signature = await provider.request({method, params:[account, params[1]]})
    // A wallet prompt can remain open while the operator changes company or account.
    await check()
    return signature
  }
  // Preserve the original receiver for injected and frozen EIP-1193 providers.
  const guarded: EIP1193Provider = {
    request: request as EIP1193Provider['request'],
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  }
  return { provider: guarded, reservation: () => reservation }
}
