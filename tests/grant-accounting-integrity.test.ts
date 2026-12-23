import { test, expect } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { EventDraft } from '../src/lib/accounting/types'
import type { CurrencyCode } from '../src/lib/types'
GlobalRegistrator.register()
const {emptyData} = await import('../src/lib/store')
const {openingCandidates,recoverOpening} = await import('../src/lib/accounting/opening-stock')
const {buildReconciliation} = await import('../src/lib/accounting/reconcile-center')
const {closePeriod,postEvent,reverseEntry} = await import('../src/lib/accounting/engine')
const {recordFxRate} = await import('../src/lib/accounting/reviews')
const {financialCashFlow} = await import('../src/lib/accounting/cash-flow')
const {treasuryReportKpis} = await import('../src/lib/accounting/treasury-reports')
const {forwardApi} = await import('../functions/api/[[path]]')
const date = '2026-05-10'
const ctx = {now:date+'T18:00:00Z',actor:{kind:'user' as const,id:'test',role:'owner' as const}}
const period = {from:'2026-05-01',to:'2026-05-31',label:'May'}
function stock() {
  const d=emptyData()
  d.settings.currency='USDC'
  d.products=[{id:'p',name:'Test inventory',environment:'mainnet',stock:4,costCurrency:'USDC',cost:2.125,sku:'SKU',unit:'un',category:'Geral',price:3,minStock:0}]
  d.moves=[{id:'m',productId:'p',environment:'mainnet',kind:'in',qty:4,date,note:'Entrada de estoque'}]
  return d
}
test('old manual intake offers documentary recovery, tolerates refresh and never changes physical history', () => {
  const d=stock()
  expect(buildReconciliation(d).find(r=>r.reason==='inventory_difference')).toMatchObject({amount:8.5,refs:{moveId:'m'}})
  expect(recoverOpening(d,'m','2.125','USDC','',ctx)).toBe(d)
  expect(recoverOpening(d,'m','2.125','USDC','doc',{...ctx,actor:{...ctx.actor,role:'auditor'}})).toBe(d)
  const fixed = recoverOpening(d,'m','2.125','USDC','Synthetic opening schedule',ctx)
  expect(fixed.ledger.journal).toHaveLength(1)
  expect(fixed.products).toBe(d.products)
  expect(fixed.moves).toBe(d.moves)
  const restored=JSON.parse(JSON.stringify(fixed))
  expect(recoverOpening(restored,'m','2.125','USDC','Synthetic opening schedule',ctx)).toBe(restored)
  expect(buildReconciliation(restored).some(i=>i.reason==='inventory_difference')).toBe(false)
  fixed.products=[{...d.products[0],stock:3}]
  expect(buildReconciliation(fixed).find(i=>i.reason==='inventory_difference')?.amount).toBe(-2.125)
})
test('ambiguous manual history, closed periods and reversed openings cannot be replayed', () => {
  const d=stock()
  d.products[0].stock=8
  expect(openingCandidates(d)).toHaveLength(0)
  d.products[0].stock=4
  const closed={...d,ledger:closePeriod(d.ledger,'2026-05','mainnet',ctx).ledger}
  expect(recoverOpening(closed,'m','2.125','USDC','source',ctx)).toBe(closed)
  const f=recoverOpening(d,'m','2.125','USDC','source',ctx)
  const rev=reverseEntry(f.ledger,f.ledger.journal[0].id,'Document retracted',ctx)
  expect(rev.ok).toBe(true)
  const reversed={...f, ledger:rev.ledger}
  expect(recoverOpening(reversed,'m','2.125','USDC','source',ctx)).toBe(reversed)
  expect(buildReconciliation(reversed).some(r=>r.reason==='inventory_difference')).toBe(true)
})
const draft = (currency:CurrencyCode, key:string, payload:EventDraft['payload']):EventDraft => ({
  orgId:stock().ledger.orgId,idempotencyKey:key,type:'adjustment',environment:'mainnet',source:{module:'adjustment',recordId:key},
  currency,accountingDate:date,occurredAt:ctx.now,confirmation:'confirmed',amountMinor:'1250',payload:{reason:'Synthetic input',...payload}
})
test('cash projection keeps currencies separate and nets internal transfers and linked reversals', () => {
  const d=stock()
  for(const [key,cur,credit] of [['e','EUR','revenue_other'],['b','BRL','revenue_other'],['internal','USDC','usdc_gateway']] as const){
    const r=postEvent(d.ledger,{...draft(cur,key,{debit:'cash',credit}),orgId:d.ledger.orgId},ctx)
    expect(r.ok).toBe(true)
    d.ledger=r.ledger
  }
  expect(financialCashFlow(d,period).journal.get('EUR')?.inflow).toBe(1250n)
  expect(financialCashFlow(d,period).journal.has('USDC')).toBe(false)
  d.ledger=reverseEntry(d.ledger,d.ledger.journal[0].id,'Return',ctx).ledger
  expect(financialCashFlow(d,period).journal.get('EUR')).toEqual({inflow:1250n,outflow:1250n})
  expect(financialCashFlow(d,period).journal.get('BRL')?.inflow).toBe(1250n)
  d.ledger.journal.at(-1)!.lines[0].amountMinor='1249'
  expect(buildReconciliation(d).some(r=>r.key.startsWith('reversal:') && r.state==='mismatch')).toBe(true)
})
test('income statement uses a dated rate for the original salary currency and reports missing FX', () => {
  const d=stock()
  d.settings.currency='EUR'
  const salary={...draft('BRL','salary',{accountId:'test-salary',month:'2026-05'}),type:'payroll.accrued' as const,orgId:d.ledger.orgId}
  d.ledger=postEvent(d.ledger,salary,ctx).ledger
  expect(d.ledger.journal.length).toBe(1)
  const rate=(from:CurrencyCode,value:string)=>recordFxRate(d.ledger,{from,to:'EUR',rate:value,source:'Synthetic dated quote',at:ctx.now},ctx).ledger
  d.ledger=rate('USDC','0.8')
  expect(treasuryReportKpis(d,'mainnet',period).unconverted).toEqual([{code:'BRL',amount:12.5}])
  d.ledger=rate('BRL','0.2')
  expect(treasuryReportKpis(d,'mainnet',period).opex).toBe(2.5)
  expect(treasuryReportKpis(d,'mainnet',period).unconverted).toEqual([])
})
test('grant Preview requires a dedicated origin even when a production backend is configured', async()=>{
  const req=new Request('https://example.pages.dev/api/health')
  const res=await forwardApi({request:req,env:{CF_PAGES_BRANCH:'work/erp-2.0.1a.3.3-grant-readiness',GBOS_BACKEND_ORIGIN:'https://production.invalid'}},()=>{throw Error('unexpected forwarding')})
  expect(res.status).toBe(503)
  expect((await res.json()).error).toBe('backend_not_configured')
})

test('an unassigned refund movement needs a uniquely linked cancellation in the same environment', () => {
  const d=stock()
  const item={productId:'p',name:'Fixture',qty:1,price:3,cost:2.125}
  d.sales=[{id:'s',date,canceledAt:date,environment:'mainnet',customerName:'Fixture',items:[item],method:'cash',total:3,cogs:2.125}]
  d.moves.unshift({id:'sold',productId:'p',kind:'out',qty:1,date,note:'Sale s',environment:'mainnet'})
  d.moves.unshift({id:'refund',productId:'p',kind:'in',qty:1,date,note:'Sale s canceled',environment:'unassigned'})
  expect(openingCandidates(d).map(m=>m.id)).toEqual(['m'])
  d.sales[0].environment='testnet'
  expect(openingCandidates(d)).toHaveLength(0)
})

test('net margin retains four financial decimal places in the active locale', async () => {
  const {marginPercent}=await import('../src/lib/format')
  expect(marginPercent(17.4321).replace(/[^0-9]/g,'')).toBe('174321')
})
