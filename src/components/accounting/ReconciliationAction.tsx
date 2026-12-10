import { LegacyCogsReview } from './LegacyCogsReview'
import { SupplierFundingReview } from './SupplierFundingReview'
import {getCircleFeeComponents} from '@/lib/gateway-fee-details'
import { gatewayBurnFee, readFeeReceipts, type FeeReceipts } from '@/lib/accounting/gateway-burn-fee'
import { PayrollReview } from './PayrollReview'
import { attributable } from '@/lib/payroll-payment'
import type { TreasuryOp } from '@/lib/types'
import { arcGasPlan, type GasSource } from '@/lib/accounting/arc-fee'
import type { DepositReceipt } from '@/lib/gateway-deposit-proof'
import { chargeBreakdown } from '@/lib/payment-tag'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Modal, Field, inputCls } from '../ui'
import { useCommittedStore as useStore } from '@/lib/committed-store'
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
  if (item.reason === 'sale_cogs_review') {
    const sale = data.sales.find(s => s.id === refs.saleId)
    if (sale) return <LegacyCogsReview sale={sale} />
  }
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
  const split = req && chargeBreakdown(req)
  const op = data.treasuryOps.find(o => o.id === refs.opId)
  if (op && ['supplier_funding_mismatch','supplier_payment_unallocated','supplier_evidence_reused'].includes(item.reason))
    return <SupplierFundingReview op={op} />
  const salary=data.accounts.find(a=>a.id===(refs.accountId ?? op?.accountId) && a.source==='payroll')
  if (salary || op?.kind==='spend' && op.status==='confirmed' && !attributable(data,op)) return <PayrollReview account={salary} op={op}/>
  const onchain = item.reason !== 'economic_mismatch' && !difference && !ship && ((req?.txHash && req.paymentRail === 'gateway_direct') || op?.txHash)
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
        {split && <p>{t('Cotação / solicitado / creditado','Quote / requested / credited')} · {[split.quoted,split.requested,split.received].map(v=>v?.toString() ?? '—').join(' / ')} µUSDC</p>}
        {(split?.tag || split?.historicalCandidate) && <p>{split.tag ? t('Identificador gerado pelo ERP','ERP-generated payment tag') : t('Valor compatível com a marca histórica da cobrança','Amount consistent with the historical payment tag')} · {(split.tag ?? split.historicalCandidate)?.toString()} µUSDC</p>}
        <Field label={t('Conta de crédito documentada', 'Documented credit account')}><select className={inputCls} value={credit} onChange={e=>setCredit(e.target.value as typeof credit)}><option value="">—</option>
          {data.ledger.chart.filter(a => a.active && (!(split?.tag || split?.historicalCandidate) || ['customer_refund','revenue_other'].includes(a.subtype ?? '')) && differenceCategories.some(c=>c===a.subtype)).map(a=><option key={a.code} value={a.subtype}>{a.code} · {a.name[getLang()]}</option>)}</select></Field></>}
      {(difference || date) && <Field label={t('Documento e motivo da autorização', 'Document and reason for authorization')}><input className={inputCls} value={document} onChange={e=>setDocument(e.target.value)} /></Field>}
      {refs.txHash && <p className="break-all">{refs.txHash}</p>}
      {req?.depositEvidence && <p>{req.depositEvidence.receivedMinor} µUSDC · {req.depositEvidence.blockNumber} · {receiptJournalMatches(data, req) ? t('Baixa lançada', 'Settlement posted') : t('Lançamento pendente', 'Posting pending')}</p>}
      {onchain && <p>{t('Consultar o recibo finalizado e validar o evento Gateway, a identidade e o valor.', 'Read the finalized receipt and verify the Gateway event, identity and amount.')}</p>}
      <Button disabled={!eligible || busy} onClick={() => void run()}>{busy ? t('Verificando…','Checking…') : onchain ? title : t('Autorizar recuperação', 'Authorize recovery')}</Button>
    </div></Modal></>
}

function FeeComponents({op,proof}:{op:TreasuryOp;proof:NonNullable<TreasuryOp['burnFee']>}) {
  const [parts,setParts]=useState<Awaited<ReturnType<typeof getCircleFeeComponents>>>()
  const [busy,setBusy]=useState(false)
  if (!op.transferId) return null
  const read=async()=>{
    setBusy(true);setParts(undefined)
    try {setParts(await getCircleFeeComponents(op,proof))}
    catch {toast.info(t('Detalhamento indisponível ou divergente','Breakdown unavailable or inconsistent'))}
    finally {setBusy(false)}
  }
  return <><Button variant="ghost" disabled={busy} onClick={()=>void read()}>{t('Consultar composição na Circle','Check breakdown with Circle')}</Button>
    {parts && <dl className="text-xs">
      <dt>{t('Taxa-base','Base fee')}</dt><dd>{formatDecimal(parts.base,'USDC')} USDC</dd>
      <dt>{t('Taxa de transferência','Transfer fee')}</dt><dd>{formatDecimal(parts.transfer,'USDC')} USDC</dd>
      <dt>{t('Encaminhamento','Forwarding')}</dt><dd>{formatDecimal(parts.forwarding,'USDC')} USDC</dd>
    </dl>}</>
}

function BurnFeeEvidence({op}:{op:TreasuryOp}) {
  const {checkBurnFee}=useStore()
  const [reads,setReads]=useState<FeeReceipts>()
  const [source,setSource]=useState('')
  const [busy,setBusy]=useState(false)
  const proof=reads && gatewayBurnFee(op,reads)
  if (op.burnFee) return <><p>GatewayBurned · {op.burnFee.feeMinor} µUSDC · {op.burnFee.txHash}</p><FeeComponents key={op.id} op={op} proof={op.burnFee}/></>
  return <div className="my-2 space-y-2">
    <input className={inputCls} aria-label={t('Hash de queima na origem','Source burn hash')} placeholder={t('Hash de queima na origem (opcional na mesma rede)','Source burn hash (optional on same chain)')} value={source} onChange={e=>{setSource(e.target.value);setReads(undefined)}}/>
    <Button variant="ghost" disabled={busy} onClick={()=>void (async()=>{
      setBusy(true);setReads(undefined)
      try { const result=await readFeeReceipts(op,source.trim() || undefined)
        if (!gatewayBurnFee(op,result)) throw Error()
        setReads(result)
      } catch {toast.info(t('Queima ainda sem comprovação. Confira o recibo na origem.','Burn not verified yet. Check the source receipt.'))}
      finally {setBusy(false)}
    })().catch(()=>toast.error(t('Falha ao registrar a operação','Could not record the operation')))}>{t('Verificar taxa Gateway','Verify Gateway fee')}</Button>
    {proof && <><p>GatewayBurned · {proof.feeMinor} µUSDC · {proof.txHash}</p>
      <FeeComponents key={op.id} op={op} proof={proof}/>
      <p>{t('Débito 5130 · crédito 1020','Debit 5130 · credit 1020')}</p>
      <Button disabled={busy} onClick={()=>void (async()=>{
        if (!reads) return
        setBusy(true)
        try {
          if (await checkBurnFee(op.id,reads)) toast.success(t('Taxa verificada e registrada','Fee verified and recorded'))
          else toast.info(t('Confira a titularidade, o período e possíveis lançamentos anteriores','Check ownership, period and prior postings'))
        } finally {setBusy(false)}
      })().catch(()=>toast.error(t('Falha ao registrar a operação','Could not record the operation')))}>{t('Registrar taxa comprovada','Record verified fee')}</Button></>}
  </div>
}

function GasEvidence({source,hash}:{source:GasSource;hash:string}) {
  const {data,bookVerifiedGas} = useStore()
  const [read,setRead] = useState<DepositReceipt>()
  const [document,setDocument] = useState('')
  const [busy,setBusy] = useState(false)
  const plan = read && arcGasPlan(data,source,read)
  return <div className="my-2 space-y-1">
    <Button variant="ghost" disabled={busy} onClick={()=>void (async()=>{
      setBusy(true)
      setRead(undefined)
      try {
        const receipt = await readDepositReceipt(5042,hash)
        if (!arcGasPlan(data,source,receipt)) throw Error()
        setRead(receipt)
      } catch { toast.error(t('Gas sem comprovação','Gas could not be verified')) }
      finally {setBusy(false)}
    })().catch(()=>toast.error(t('Falha ao registrar a operação','Could not record the operation')))}>{t('Verificar gas na Arc','Verify Arc gas')}</Button>
    {plan && <><p>{plan.native} USDC · {t('Pagador','Payer')} {plan.payer}</p>
      <p>{plan.booked ? t('Taxa já registrada','Fee already registered') : !plan.owned ? t('Pagador fora do depositante institucional','Payer differs from institutional depositor')
        : plan.minor === undefined ? t('Valor inferior à precisão do razão requer revisão','Sub-micro precision requires review') : t('Comprove quem suportou o custo empresarial','Document who bore the business cost')}</p>
      {plan.eligible && <><Field label={t('Documento do custo empresarial','Business cost document')}><input className={inputCls} value={document} onChange={e=>setDocument(e.target.value)}/></Field>
        <Button disabled={busy || document.trim().length < 3} onClick={()=>void (async()=>{
          if (!read) return
          setBusy(true)
          try { const ok=await bookVerifiedGas(source,read,document)
            if (ok) toast.success(t('Gas lançado no razão','Gas posted to ledger'))
            else toast.info(t('Confira o período e o lançamento existente','Check period and existing entry'))
          } finally {setBusy(false)}
        })().catch(()=>toast.error(t('Falha ao registrar a operação','Could not record the operation')))}>{t('Autorizar despesa de gas','Authorize gas expense')}</Button></>}
    </>}
  </div>
}

/** Posted rows retain access to the verification that supported their allocation. */
export function ReceiptEvidence({ item }: { item: ReconItem }) {
  const {data} = useStore()
  const op = data.treasuryOps.find(o=>o.id===item.refs.opId || (!!item.refs.txHash && (o.burnFee?.txHash===item.refs.txHash || o.txHash===item.refs.txHash)))
  const request = data.requests.find(r=>r.id===item.refs.requestId)
  const receipts = request ? [request] : data.requests.filter(r=>!!item.refs.accountId && r.accountId===item.refs.accountId && r.depositEvidence)
  const spend = op?.receiptEvidence, gateway = spend?.gatewayProof
  if ((!gateway || !spend) && !receipts.some(r=>r.depositEvidence)) return null
  return <details className="max-w-full break-all px-2 text-xs text-muted">
    <summary className="cursor-pointer text-accent">{t('Visualizar evidências','View evidence')}</summary>
    {gateway && spend && <div className="mt-2 space-y-1">
      <p>{op?.kind === 'spend' ? 'GatewayMinter · AttestationUsed' : 'GatewayWallet · Deposited'} · {gateway.contract}</p>
      <p>{t('Depositante','Depositor')} · {gateway.depositor}</p>
      <p>{t('Destino','Destination')} · {spend.to} · {spend.amountMinor} µUSDC</p>
      <p>{t('Rede / bloco / log','Network / block / log')} · {spend.chainId} / {spend.blockNumber} / {gateway.logIndex}</p>
      <p>{spend.txHash}</p>
      {op?.kind==='spend' && <BurnFeeEvidence op={op}/>}
      {op?.reportedFees?.map((f,i)=><p key={i}>{t('Informado pelo SDK, sujeito a comprovação','SDK-reported, subject to verification')} · {f.type} {f.amount} {f.token}</p>)}
      {spend.chainId===5042 && op && <GasEvidence source={{kind:'operation',id:op.id}} hash={spend.txHash}/>}</div>}
    {receipts.map(r=>r.depositEvidence && <div key={r.id} className="mt-2 space-y-1">
      <p>GatewayWallet · Deposited · {r.depositEvidence.contract}</p>
      <p>{t('Depositante','Depositor')} · {r.depositEvidence.depositor}</p>
      <p>{t('Crédito / comercial','Credit / commercial')} · {(/^\d+$/.test(r.depositEvidence.receivedMinor) ? formatDecimal(BigInt(r.depositEvidence.receivedMinor),'USDC') : '—')} USDC / {r.fiatAmount} {data.accounts.find(a=>a.id===r.accountId)?.currency}</p>
      <p>{t('Rede / bloco / log','Network / block / log')} · {r.depositEvidence.chainId} / {r.depositEvidence.blockNumber} / {r.depositEvidence.logIndex}</p>
      <p>{r.depositEvidence.txHash}</p>{r.chainId===5042 && <GasEvidence source={{kind:'request',id:r.id}} hash={r.depositEvidence.txHash}/>}</div>)}
  </details>
}
