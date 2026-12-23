import { SubmissionRecovery } from '@/components/treasury/SubmissionRecovery'
import { uiAction } from '@/lib/ui-action'
import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { MotionConfig } from 'framer-motion'
import { toast } from 'sonner'
import { TreasuryModal, type TreasuryMode } from '@/components/TreasuryModal'
import { BatchPayModal } from '@/components/BatchPayModal'
import { ChargeModal } from '@/components/ChargeModal'
import { TreasuryHeader } from '@/components/treasury/TreasuryHeader'
import { KpiCards } from '@/components/treasury/KpiCards'
import { QuickActions } from '@/components/treasury/QuickActions'
import { Analytics } from '@/components/treasury/Analytics'
import { NetworkBalances } from '@/components/treasury/NetworkBalances'
import { ActivityTable } from '@/components/treasury/ActivityTable'
import { PaymentQueue } from '@/components/treasury/PaymentQueue'
import { RequestsCard } from '@/components/treasury/RequestsCard'
import { type Period } from '@/components/treasury/shared'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { useNav, type Intent } from '@/lib/nav'
import { useShareBase } from '@/lib/invoice'
import { useGatewayBalances } from '@/lib/gateway'
import { useNetwork } from '@/lib/network'
import { requestsForNetwork, inFlightIntentEnv, treasuryOpsForNetwork } from '@/lib/treasury-selectors'
import { movementPeriod, treasuryMovements } from '@/lib/treasury-movement'
import { gatewayDirectDepositor } from '@/lib/gateway-direct'
import { t } from '@/lib/i18n'
import { activeJournal } from '@/lib/accounting/obligations'
import { minorFromString } from '@/lib/accounting/money'
import { formatMinorCurrency, usdcRateOf } from '@/lib/format'

export function Treasury() {
  const { address, isConnected } = useAccount()
  const { data, updateRequest, preparePayment, cancelAccount, cancelAccounts } = useStore()
  const { payAccountId, requestPay, intent, requestIntent } = useNav()
  const shareBase = useShareBase()
  const network = useNetwork()
  const supplierRefunds = data.ledger.events.flatMap(event => {
    if (event.type !== 'adjustment' || event.environment !== network ||
        typeof event.payload.supplierRefundId !== 'string' || !activeJournal(data.ledger, event)) return []
    const amount = minorFromString(event.amountMinor)
    return amount === null ? [] : [{ event, amount }]
  }).reverse()
  const institution = gatewayDirectDepositor(data.settings, network)
  const [scope,setScope] = useState('')
  const balanceIdentity = scope || institution || address
  const gw = useGatewayBalances(balanceIdentity as typeof address)
  const operator = useGatewayBalances(address)
  // Histórico isolado por ambiente (rede persistida de cada operação/cobrança, não o estado visual atual).
  const visibleOps = treasuryOpsForNetwork(data.treasuryOps, network)
  const visibleRequests = requestsForNetwork(data.requests, network)
  const [mode, setMode] = useState<TreasuryMode | null>(null)
  const [payId, setPayId] = useState<string | null>(null)
  const [batchIds, setBatchIds] = useState<string[] | null>(null)
  const [chargeOpen, setChargeOpen] = useState(false)
  const [chargeAcc, setChargeAcc] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [period, setPeriod] = useState<Period>(30)

  const [asOf,setAsOf] = useState(()=>new Date())
  useEffect(()=>{
    const update=()=>setAsOf(new Date())
    const refresh=window.setTimeout(update,0)
    const clock=window.setInterval(update,30000)
    return ()=>{window.clearTimeout(refresh);window.clearInterval(clock)}
  },[data.treasuryOps,data.requests])

  // Abre pagamento em lote ou cobrança quando outra tela pediu.
  const [seenIntent, setSeenIntent] = useState<Intent | null>(null)
  if (intent && intent !== seenIntent) {
    setSeenIntent(intent)
    if (intent.kind === 'batch') setBatchIds(intent.ids)
    else {
      setChargeAcc(intent.accountId)
      setChargeOpen(true)
    }
  } else if (!intent && seenIntent) {
    setSeenIntent(null)
  }
  useEffect(() => {
    if (intent) requestIntent(null)
  }, [intent, requestIntent])

  // Abre o pagamento quando outra tela pediu para pagar uma conta em USDC.
  const [seenPay, setSeenPay] = useState<string | null>(null)
  if (payAccountId && payAccountId !== seenPay) {
    setSeenPay(payAccountId)
    setPayId(payAccountId)
    setMode('spend')
  } else if (!payAccountId && seenPay) {
    setSeenPay(null)
  }
  useEffect(() => {
    if (payAccountId) requestPay(null)
  }, [payAccountId, requestPay])

  const account = payId ? (data.accounts.find((a) => a.id === payId) ?? null) : null
  const contactWallet = account
    ? (account.payrollBeneficiary ?? data.contacts.find((c) => c.id === account.contactId)?.wallet ?? data.employees.find((e) => e.id === account.employeeId)?.wallet ?? '')
    : ''

  const openPayables = data.accounts.filter((a) => a.kind === 'payable' && a.status === 'open' && !a.canceledAt && a.environment === network)
  // Fila executável: somente obrigações PREPARADAS para o ambiente atual (escolha explícita persistida).
  // Obrigações não preparadas ficam fora da fila executável (acessíveis em Contas a pagar/receber).
  const preparedQueue = openPayables.filter((a) => a.paymentNetwork === network).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const unpreparedQueue = openPayables.filter((a) => a.paymentNetwork === undefined).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const inFlightIds = new Set(
    preparedQueue.filter((a) => inFlightIntentEnv(a.id, data.treasuryOps) === (network === 'mainnet' ? 'live' : 'test')).map((a) => a.id),
  )
  const rate = usdcRateOf(data.settings)
  const appIsUsdc = data.settings.currency === 'USDC'
  const history = treasuryMovements(visibleOps, visibleRequests, scope || undefined,data.ledger,institution)
  const identities = [...new Set([...visibleOps.map(o=>o.wallet),...visibleRequests.map(r=>r.depositor),institution].filter((a):a is string=>!!a).map(a=>a.toLowerCase()))]
  const movement = movementPeriod(history,period,asOf,data.settings.accountingTimeZone)

  const open = (m: TreasuryMode, id: string | null = null) => {
    setPayId(id)
    setMode(m)
  }
  const close = () => {
    setMode(null)
    setPayId(null)
    if (address && institution && address.toLowerCase() !== institution.toLowerCase()) void operator.refetch()
    void gw.refetch()
  }
  const openCharge = () => {
    setChargeAcc(null)
    setChargeOpen(true)
  }
  const refresh = () => {
    void gw.refetch().then((res) => {
      if (res.isError) toast.error(t('Não foi possível atualizar os saldos agora.', 'Could not refresh balances right now.'))
      else toast.success(t('Saldos atualizados.', 'Balances updated.'))
    })
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-4 sm:space-y-5">
        <TreasuryHeader isConnected={isConnected} address={address} fetching={gw.isFetching} onRefresh={refresh} />

        <SubmissionRecovery />
        {balanceIdentity && <p className="break-all text-xs text-muted">{scope ? t('Saldo do depositante selecionado','Selected depositor balance') : institution ? t('Depositante institucional','Institutional depositor') : t('Saldo da carteira conectada','Connected wallet balance')} · {balanceIdentity}{gw.isFetching ? ' · '+t('Atualizando','Refreshing') : gw.data ? ' · '+t('Última consulta','Last query')+' '+new Date(gw.data.asOf).toLocaleTimeString() : ''}</p>}
        <label className="block text-xs text-muted">{t('Identidade no histórico','History identity')}
          <select className="ml-2 max-w-full rounded border bg-surface p-1" value={scope} onChange={e=>setScope(e.target.value)}>
            <option value="">{t('Todas as identidades registradas (atividade analítica)','All recorded identities (analytical activity)')}</option>
            {identities.map(id=><option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <KpiCards
          connected={!!balanceIdentity}
          loading={gw.isLoading}
          failed={gw.isError}
          onRetry={refresh}
          balances={gw.data}
          rate={rate}
          appIsUsdc={appIsUsdc}
          activityCount={movement.recorded}
          period={period}
        />

        {supplierRefunds.length > 0 && <details className="rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer text-sm font-semibold">{t('Reembolsos de fornecedores confirmados', 'Confirmed supplier refunds')}</summary>
          <ul className="mt-2 divide-y divide-line">
            {supplierRefunds.map(({ event, amount }) => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <span>{String(event.payload.supplierCreditPurchase)} · {event.accountingDate} · {String(event.payload.reason)}</span>
              <b>{formatMinorCurrency(amount, event.currency)}</b>
            </li>)}
          </ul>
        </details>}

        <div className="grid items-stretch gap-4 lg:grid-cols-[1.5fr_1fr] sm:gap-5">
          <div className="order-2 min-w-0 lg:order-1">
            <Analytics movement={movement} period={period} onPeriod={setPeriod} />
          </div>
          <div className="order-1 min-w-0 lg:order-2">
            <QuickActions
              enabled={isConnected}
              onDeposit={() => open('deposit')}
              onSend={() => open('spend')}
              onCrossChain={() => open('spend')}
              onCharge={openCharge}
            />
          </div>
        </div>

        <div className="grid items-stretch gap-4 lg:grid-cols-[1fr_1.45fr] sm:gap-5">
          <NetworkBalances connected={!!balanceIdentity} loading={gw.isLoading} failed={gw.isError} onRetry={refresh} balances={gw.data} />
          <ActivityTable rows={history} zone={data.settings.accountingTimeZone} />
        </div>

        <div className="grid items-stretch gap-4 lg:grid-cols-2 sm:gap-5">
          <PaymentQueue
            queue={preparedQueue}
            unprepared={unpreparedQueue}
            inFlight={inFlightIds}
            picked={picked}
            setPicked={setPicked}
            isConnected={isConnected}
            rate={rate}
            onPay={(id) => open('spend', id)}
            onPrepare={uiAction(async (id) => {
              (await preparePayment(id, network))
              open('spend', id)
            })}
            onCancel={uiAction(cancelAccount)}
            onCancelMany={cancelAccounts}
            onBatch={setBatchIds}
          />
          <RequestsCard
            requests={visibleRequests}
            company={data.settings.company}
            shareBase={shareBase}
            enabled={isConnected}
            onNew={openCharge}
            onCancel={uiAction(async (id) => (await updateRequest(id, { status: 'canceled' })))}
          />
        </div>

        <BatchPayModal
          ids={batchIds}
          balances={operator.data}
          onClose={() => {
            setBatchIds(null)
            setPicked([])
            if (address && institution && address.toLowerCase() !== institution.toLowerCase()) void operator.refetch()
            void gw.refetch()
          }}
        />
        <ChargeModal open={chargeOpen} accountId={chargeAcc} onClose={() => setChargeOpen(false)} />
        <TreasuryModal mode={mode} account={account} balances={operator.data} defaultRecipient={contactWallet} onClose={close} />
      </div>
    </MotionConfig>
  )
}
