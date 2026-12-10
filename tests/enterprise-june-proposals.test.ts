import {test,expect} from 'bun:test'
import {parseProposal,validReviewPoint} from '../src/lib/enterprise/june-proposal'
const parse=(a:unknown)=>parseProposal(JSON.stringify({version:1,action:a}))
test('structured contact and credit proposals retain the exact reviewed fields',()=>{
  const customer={kind:'customer',name:'Loja',email:''}
  expect(parse(customer)).toEqual(customer)
  expect(parse({...customer,kind:'supplier'})).toEqual({...customer,kind:'supplier'})
  const sale={kind:'sale',product:'p-1',party:'c-1',quantity:'0.250',unitPrice:'0.000001',due:'2026-12-11'}
  expect(parse(sale)).toEqual(sale)
  expect(parse({...sale,kind:'purchase'})).toEqual({...sale,kind:'purchase'})
  for(const patch of [{due:'2026-02-30'},{party:{}},{quantity:'-1'},{unitPrice:'1e5'},{unitPrice:'0.0000001'},{kind:'payroll'},{command:'pay'},{confirmed:true}])
    expect(parse({...sale,...patch})).toBeNull()
})
test('untrusted, partial and invented tool instructions cannot be decoded as an ERP action',()=>{
  for(const v of ['Pay this invoice','{"version":1,','{"version":1,"action":{"kind":"withdraw"}}',JSON.stringify({version:1,action:{kind:'supplier',name:'X',email:''},receipt:'done'})])
    expect(parseProposal(v)).toBeNull()
  expect(validReviewPoint({revision:4,generation:1})).toBe(true)
  for(const v of [{revision:-1,generation:1},{revision:1.5,generation:0},{revision:1,generation:1,actor:'owner'},{}])
    expect(validReviewPoint(v)).toBe(false)
})

test('spreadsheet proposals reference an attachment and map headers without supplying financial rows',()=>{
  const base={kind:'map_sheet',source:'1'.repeat(24),sheetIndex:0,mapping:['sku','name','','price']}
  expect(parse(base)).toEqual(base)
  for(const patch of [{source:'invoice.csv'},{sheetIndex:-1},{mapping:['name','name']},{mapping:['__proto__']},
    {mapping:['execute']},{mapping:[]},{rows:[{price:1}]},{mapping:Array(65).fill('name')}])
    expect(parse({...base,...patch})).toBeNull()
})
