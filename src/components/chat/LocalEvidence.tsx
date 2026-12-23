import { businessDate } from '@/lib/business-date'
import { formatDecimal } from '@/lib/accounting/money'
import { outstandingProjection } from '@/lib/reporting-fx'
import { accountsForEnvironment, lowStockForEnvironment } from '@/lib/selectors'
import { t } from '@/lib/i18n'
import type { AppData } from '@/lib/types'
import type { ToolReport } from '@/lib/business-tools'
import { currentScope } from '@/lib/ai-profile'

// This local drill-down never becomes part of a report payload or chat history.
export function LocalEvidence({data,r}:{data:AppData;r:ToolReport}){
  const {workspace,org,tool,currency}=r.input
  if(r.source!=='browser_snapshot'||workspace!==currentScope(data)||org!==data.ledger.orgId||currency!==data.settings.currency)return null
  const today=businessDate(r.generatedAt,data.settings.accountingTimeZone)
  const details:string[]=[]
  if(tool==='inventory'){
    for(const p of lowStockForEnvironment(data,'mainnet')) details.push([p.name,p.sku,p.stock+' '+p.unit,t('Mínimo','Minimum')+' '+p.minStock,p.id].join(' · '))
  } else if(['finance','sales','procurement'].includes(tool)){
    for(const a of accountsForEnvironment(data.accounts,'mainnet')){
      if(a.status!=='open'||a.canceledAt||a.source==='payroll')continue
      if(tool==='sales'&&(a.kind!=='receivable'||a.source!=='sale'))continue
      if(tool==='procurement'&&(a.kind!=='payable'||a.source!=='purchase'))continue
      const {completeMinor}=outstandingProjection(data,[a],today)
      if(completeMinor===0n)continue
      details.push([a.dueDate,a.dueDate<today?t('Vencida','Overdue'):t('Em aberto','Open'),
        a.kind==='receivable'?t('A receber','Receivable'):t('A pagar','Payable'),a.contactName,
        completeMinor===null?t('Valor pendente','Amount unresolved'):formatDecimal(completeMinor,currency)+' '+currency,a.id].join(' · '))
    }
    details.sort()
  }
  return <aside className="my-3 space-y-2 break-words text-xs text-muted">
    <p>{data.settings.company} · {today} · {t('Detalhes apenas neste navegador','Details only in this browser')}</p>
    {tool==='finance'&&<p>{t('O fluxo previsto considera apenas saldos em aberto por vencimento, na cotação documentada de hoje. Exclui atrasados. Recebíveis menos exigíveis não abrange todo o capital de giro.','Scheduled flows include only open amounts by due date at today’s documented rate. Overdue amounts are excluded. Receivables less payables is a partial working capital indicator.')}</p>}
    {tool==='accounting'&&<p>{t('Balanço por moeda original. Giro = CMV escriturado dividido pela média do estoque contábil inicial e final.','Balance sheet by original currency. Turnover uses posted COGS divided by average opening and closing book inventory.')}</p>}
    {tool==='treasury'&&<p>{t('O histórico não comprova o saldo disponível. Confira o depositante na Tesouraria.','History cannot establish an available balance. Check the depositor in Treasury.')}</p>}
    {!!details.length&&<details><summary>{tool==='inventory'?t('Estoque baixo','Low stock'):t('Títulos em aberto sem folha','Open items excluding payroll')} ({details.length})</summary>
      <ul className="max-h-60 overflow-auto">{details.map((s,i)=><li className="border-b border-line py-2" key={i}>{s}</li>)}</ul></details>}
  </aside>
}
