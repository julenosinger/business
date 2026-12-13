import type { Plan } from '@/lib/enterprise/actions'
import type { Impact } from '@/lib/enterprise/impact'
import { t } from '@/lib/i18n'

export function ActionImpact({plan}:{plan:Plan}){
  const {changes,obligations,journal,order,pending}=JSON.parse(plan.effects) as Impact
  const product=(p:Impact['changes'][number]['to'])=>[
    p.sku,p.name,p.stock+' '+p.unit,t('Preço','Price')+' '+p.price+' '+plan.currency,
    t('Custo','Cost')+' '+p.cost+' '+(p.basis??t('moeda pendente','currency pending'))
  ].join(' · ')
  return <section className="my-2 max-h-60 space-y-1 overflow-auto break-words rounded-lg border border-line p-3 text-xs" data-review-effects="">
    <strong>{t('Efeitos previstos antes da confirmação','Expected effects before confirmation')}</strong>
    {order&&<p>{order.party} · {order.product} · {order.quantity} × {order.price} {plan.currency} · {order.due}</p>}
    <p>{t('Produtos','Products')} · {changes.length}</p>
    {changes.map(({from,to},i)=><p key={i}>{from?product(from):t('Novo','New')} → {product(to)}</p>)}
    <p>{t('Obrigações','Obligations')} · {obligations.length}</p>
    {obligations.map((a,i)=><p key={i}>{a.kind==='payable'?t('A pagar','Payable'):t('A receber','Receivable')} · {a.party} · {a.amount} {a.currency??'?'} · {a.due}</p>)}
    <p>{t('Linhas no Razão','Ledger lines')} · {journal.length}</p>
    {journal.map((l,i)=><p key={i}>{l.date} · {l.side==='debit'?t('Débito','Debit'):t('Crédito','Credit')} {l.account} · {l.amount} {l.currency}</p>)}
    {pending&&<p>{t('CMV pendente de comprovação.','COGS pending documentation.')}</p>}
  </section>
}
