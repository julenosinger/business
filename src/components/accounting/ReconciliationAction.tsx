import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Modal, Field, inputCls } from '../ui'
import { useStore } from '@/lib/store'
import { getLang, t } from '@/lib/i18n'
import { buildTxExplorerUrl } from '@/onchain-facts'
import { readDepositReceipt } from '@/lib/gateway-operation-proof'
import { deliveryReady, differenceCategories, differencePlan, receiptPeriodPlan } from '@/lib/accounting/operational-recovery'
import { formatDecimal } from '@/lib/accounting/money'
import { planReconciliation } from '@/lib/accounting/reconcile-missing'
import type { ReconItem } from '@/lib/accounting/reconcile-center'
import { receiptJournalMatches } from '@/lib/accounting/direct-receipt'

export function ReconciliationAction({item, review}: {item: ReconItem; review: () => void}) {
  const {data, verifyAndSettle, recoverGatewayCredit, recoverOperationalItem} = useStore()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [document, setDocument] = useState('')
  const [credit, setCredit] = useState<typeof differenceCategories[number] | ''>('')
  if (item.state === 'matched' || item.resolved || item.group === 'fees') return null
  const refs = item.refs
  if (refs.moveId) return <Button variant="ghost" onClick={() => {
    const section = window.document.getElementById('opening-' + refs.moveId)
    section?.scrollIntoView({block:'center'})
    section?.querySelector('input')?.focus()
  }}>{t('Recuperar abertura de estoque', 'Recover opening stock')}</Button>
  const ship = data.shipments.find(s => s.id === refs.shipmentId)
  const receipt = data.receipts.find(r => r.id === refs.receiptId)
  const date = item.reason === 'receipt_date_mismatch' && receipt ? receiptPeriodPlan(data, receipt.id) : undefined
  const req = data.requests.find(r => r.id === refs.requestId)
  const difference = item.reason === 'unallocated_receipt'
  const plan = difference && req ? differencePlan(data, req.id) : undefined
  const op = data.treasuryOps.find(o => o.id === refs.opId)
  const onchain = !difference && !ship && ((req?.txHash && req.paymentRail === 'gateway_direct') || op?.txHash)
  const missing = (item.reason === 'purchase_missing' || item.reason === 'sale_missing' || item.reason === 'settlement_missing') &&
    planReconciliation(data).find(p => (p.key === item.key || (!!refs.accountId && p.key.startsWith('settlement:' + refs.accountId + ':'))) && p.status === 'ready' && p.drafts.every(e=>e.confirmation === 'confirmed'))
  const title = ship ? t('Sincronizar remessa', 'Synchronize shipment') : difference ? t('Classificar diferença financeira', 'Classify receipt difference')
    : item.reason === 'receipt_date_mismatch' ? t('Revisar competência contábil', 'Review posting date') : onchain ? t('Verificar on-chain', 'Verify on-chain')
    : missing ? t('Recuperar lançamento contábil', 'Recover ledger entry') : ''
  if (!title) return <Button variant="ghost" onClick={review}>{t('Revisar', 'Review')}</Button>
  const eligible = ship ? deliveryReady(data, ship)
    : difference ? !!plan && !plan.classified && !!credit && document.trim().length >= 3
    : receipt ? !!date && !date.closed && document.trim().length >= 3 : !!onchain || !!missing
  const run = async () => {
    setBusy(true)
    try {
      let ok = false
      if (ship) ok = await recoverOperationalItem({kind:'delivery', id:ship.id})
      else if (date) ok = await recoverOperationalItem({kind:'date', id:date.receipt.id, document})
      else if (plan && credit) ok = await recoverOperationalItem({kind:'difference', id:plan.request.id, document, credit})
      else if (onchain && req?.txHash) {
        const read = await readDepositReceipt(req.chainId, req.txHash)
        const result = await recoverGatewayCredit(req.id, req.txHash, buildTxExplorerUrl(req.chainId, req.txHash), read)
        if (result.ok) {
          toast.info(t('Crédito verificado. Consulte a situação do lançamento na conciliação.', 'Credit verified. Check the ledger status in reconciliation.'))
          setOpen(false)
          return
        }
      } else if (onchain && op) {
        const out = await verifyAndSettle(op.id, true)
        if (out.ok && out.status === 'confirmed') {
          toast.info(t('Transação comprovada on-chain. Consulte o estado da baixa.', 'Transaction verified on-chain. Check the allocation status.'))
          setOpen(false)
          return
        }
      } else if (missing) {
        ok = await recoverOperationalItem({ kind: 'journal', id: missing.key })
      }
      if (ok) { toast.success(t('Recuperação registrada.', 'Recovery recorded.')); setOpen(false) }
      else toast.info(t('Sem alteração. Confira as evidências e o estado atual.', 'No change. Check the evidence and current status.'))
    } catch { toast.error(t('Verificação indisponível. Tente novamente.', 'Verification unavailable. Retry.')) }
    finally { setBusy(false) }
  }
  const receiptIds = ship ? data.receipts.filter(r => r.shipmentId === ship.id).map(r => r.id).join(', ') : ''
  return <><Button variant="ghost" onClick={() => setOpen(true)}>{title}</Button>
    <Modal open={open} onClose={() => setOpen(false)} title={title}><div className="space-y-3 text-sm">
      <p>{item.label} · {[refs.purchaseId, refs.accountId, refs.journalId, refs.opId, refs.requestId].filter(Boolean).join(' · ')}</p>
      {ship && <><p>{ship.recipientName} · {receiptIds} · {ship.status}</p>
        <p>{t('Quantidade prevista / aceita', 'Expected / accepted')} · {ship.items.reduce((n,i)=>n+i.qty,0)} / {data.receipts.filter(r=>r.shipmentId===ship.id).flatMap(r=>r.lines).reduce((n,l)=>n+l.acceptedQty,0)}</p>
        <p>{eligible ? t('Registrar a entrega no histórico da remessa. Impacto no estoque e no financeiro: zero.', 'Record delivery in shipment history. Inventory and financial impact: zero.') : t('A conferência integral ainda requer revisão.', 'Full receipt still requires review.')}</p></>}
      {item.reason === 'receipt_date_mismatch' && <p>{date ? date.entry.accountingDate + ' → ' + date.date + ' · ' + formatDecimal(BigInt(date.event.amountMinor), date.event.currency) + ' ' + date.event.currency : t('Origem ambígua', 'Ambiguous source')} · {date?.closed ? t('Período encerrado', 'Closed period') : t('Estorno e relançamento nas mesmas contas', 'Reversal and repost to the same accounts')}</p>}
      {difference && <><p>{plan ? formatDecimal(plan.delta, 'USDC') : item.amount?.toFixed(6)} USDC · {t('Débito 2300', 'Debit 2300')} · {plan?.entry.id}</p>
        <Field label={t('Conta de crédito documentada', 'Documented credit account')}><select className={inputCls} value={credit} onChange={e=>setCredit(e.target.value as typeof credit)}><option value="">—</option>
          {data.ledger.chart.filter(a => a.active && differenceCategories.some(c=>c===a.subtype)).map(a=><option key={a.code} value={a.subtype}>{a.code} · {a.name[getLang()]}</option>)}</select></Field></>}
      {(difference || date) && <Field label={t('Documento e motivo da autorização', 'Document and reason for authorization')}><input className={inputCls} value={document} onChange={e=>setDocument(e.target.value)} /></Field>}
      {refs.txHash && <p className="break-all">{refs.txHash}</p>}
      {req?.depositEvidence && <p>{req.depositEvidence.receivedMinor} µUSDC · {req.depositEvidence.blockNumber} · {receiptJournalMatches(data, req) ? t('Baixa lançada', 'Settlement posted') : t('Lançamento pendente', 'Posting pending')}</p>}
      {onchain && <p>{t('Consultar o recibo finalizado e validar o evento Gateway, a identidade e o valor.', 'Read the finalized receipt and verify the Gateway event, identity and amount.')}</p>}
      <Button disabled={!eligible || busy} onClick={() => void run()}>{busy ? t('Verificando…','Checking…') : onchain ? title : t('Autorizar recuperação', 'Authorize recovery')}</Button>
    </div></Modal></>
}
