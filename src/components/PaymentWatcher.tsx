import { useEffect, useRef } from 'react'
import { getPublicClient } from 'wagmi/actions'
import type { Hex } from 'viem'
import { transfer as transferEvent } from '@/lib/gateway-deposit-proof'
import { needsReceiptVerification } from '@/lib/accounting/direct-receipt'
import { toast } from 'sonner'
import { config } from '@/config'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { t } from '@/lib/i18n'
import { gatewayDirectRejectionMessage } from '@/lib/gateway-direct'
import type { GatewayChainId } from '@/lib/gateway'
import { Amount } from '@/onchain-money'
import { USDC_DECIMALS, buildTxExplorerUrl, getUsdc } from '@/onchain-facts'

const CHUNK = 2000n
const MAX_CHUNKS_PER_TICK = 5

/**
 * Concilia recebimentos em USDC: procura transferências para a carteira da cobrança, a partir do bloco
 * em que ela foi criada, e baixa a conta quando encontra o valor exato. Roda enquanto o app está aberto.
 */
export function PaymentWatcher() {
  const { data, updateRequest, receiveRequest, recoverGatewayCredit } = useStore()
  const actions = useRef({ updateRequest, receiveRequest, recoverGatewayCredit })
  useEffect(() => { actions.current = { updateRequest, receiveRequest, recoverGatewayCredit } }, [updateRequest, receiveRequest, recoverGatewayCredit])
  const latest = useRef(data)
  const running = useRef(false)

  useEffect(() => {
    latest.current = data
  }, [data])

  const openKey = data.requests
    .filter((r) => r.status === 'open' || needsReceiptVerification(data, r))
    .map((r) => r.id)
    .join(',')

  useEffect(() => {
    if (!openKey) return
    const ctl = new AbortController()

    const scanRequest = async (id: string) => {
      const r = latest.current.requests.find((x) => x.id === id)
      if (!r || r.status === 'canceled') return
      const usdc = getUsdc(r.chainId)
      const client = getPublicClient(config, { chainId: r.chainId as GatewayChainId })
      if (!usdc || !client) return

      const direct = r.paymentRail === 'gateway_direct'
      const head = direct ? (await client.getBlock({ blockTag: 'finalized' })).number : await client.getBlockNumber()
      if (head === null) return
      const confirmDirect = async (hash: Hex) => {
        const [chainId, receipt] = await Promise.all([client.getChainId(), client.getTransactionReceipt({ hash })])
        const block = await client.getBlock({ blockNumber: receipt.blockNumber })
        if (ctl.signal.aborted) return false
        const result = await actions.current.recoverGatewayCredit(r.id, hash, buildTxExplorerUrl(r.chainId, hash),
          { chainId, finalizedThrough: head, receipt, block })
        if (!result.ok && ['invalid_depositor', 'ambiguous_charge', 'storage_unavailable'].includes(result.reason)) throw new Error(result.reason)
        if (!result.ok) console.warn(`[gateway-direct] ${r.id}: ${gatewayDirectRejectionMessage(result.reason)}`)
        return result.ok
      }
      if (r.status === 'paid') {
        if (direct && r.txHash) await confirmDirect(r.txHash as Hex)
        return
      }
      const from = r.scannedTo ? BigInt(r.scannedTo) + 1n : BigInt(r.fromBlock)
      if (from > head) return

      const query = (fromBlock: bigint, toBlock: bigint) =>
        client.getLogs({ address: usdc.address as `0x${string}`, event: transferEvent, args: { to: r.recipient as `0x${string}` }, fromBlock, toBlock })

      let logs: Awaited<ReturnType<typeof query>> = []
      let scannedTo = head
      try {
        logs = await query(from, head)
      } catch {
        // Algumas redes limitam o intervalo de blocos: varre em partes e continua no próximo ciclo.
        let cursor = from
        let chunks = 0
        while (cursor <= head && chunks < MAX_CHUNKS_PER_TICK) {
          const end = cursor + CHUNK - 1n > head ? head : cursor + CHUNK - 1n
          logs = logs.concat(await query(cursor, end))
          cursor = end + 1n
          chunks += 1
        }
        scannedTo = cursor - 1n
      }

      const raw = Amount.parse(r.amount, USDC_DECIMALS).raw
      const taken = new Set(latest.current.requests.filter((x) => x.txHash).map((x) => x.txHash))
      const hits = logs.filter((l) => l.args.value === raw && l.transactionHash && !taken.has(l.transactionHash))
      for (const hit of hits) {
        if (ctl.signal.aborted || !hit.transactionHash) return
        if (direct) {
          if (!await confirmDirect(hit.transactionHash)) continue
        } else {
          await actions.current.receiveRequest(r.id, hit.transactionHash, hit.args.from ?? '', buildTxExplorerUrl(r.chainId, hit.transactionHash))
        }
        toast.success(t(`Pagamento recebido: ${r.description}`, `Payment received: ${r.description}`))
        return
      }
      if (!ctl.signal.aborted) await actions.current.updateRequest(r.id, { scannedTo: scannedTo.toString() })
    }

    const tick = async () => {
      if (running.current || ctl.signal.aborted) return
      running.current = true
      try {
        for (const r of latest.current.requests.filter((x) => x.status === 'open' || needsReceiptVerification(latest.current, x))) {
          if (ctl.signal.aborted) break
          try {
            await scanRequest(r.id)
          } catch {
            // Falha de rede: tenta de novo no próximo ciclo.
          }
        }
      } finally {
        running.current = false
      }
    }

    void tick()
    const timer = setInterval(() => void tick(), 20_000)
    return () => {
      ctl.abort()
      clearInterval(timer)
    }
  }, [openKey])

  return null
}
