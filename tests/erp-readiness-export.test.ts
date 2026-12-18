import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createHash } from 'node:crypto'
import { compare, verify } from '../infra/real-recovery/conferir.mjs'
import { browserEvidence, legacyEvidence } from '../infra/real-recovery/profile.mjs'
import { preparePreservation } from '../src/lib/preservation'
import { postEvent } from '../src/lib/accounting/engine'

GlobalRegistrator.register()
const { emptyData } = await import('../src/lib/store')
const bytes = (data: unknown) => Buffer.from(JSON.stringify(data, null, 2))
const hash = (raw: Buffer) => createHash('sha256').update(raw).digest('hex')
function isolated() {
  const d = emptyData()
  d.settings.company = 'Disposable company'
  delete d.enterpriseReceipts
  const now = '2026-12-01T10:00:00.000Z'
  const result = postEvent(d.ledger, {
    orgId:'local', idempotencyKey:'record-1', type:'cashbook.income', source:{module:'cashbook',recordId:'r'},
    occurredAt:now, accountingDate:now.slice(0,10), currency:'USDC', amountMinor:'364', confirmation:'confirmed',
    environment:'mainnet', payload:{category:'Outras receitas',description:'isolated',cashEntryId:'r'},
  }, {now, actor:{id:'operator',kind:'user'}})
  if (!result.ok) throw Error('fixture')
  d.ledger = result.ledger
  Reflect.set(d,'treasuryOps',[{id:'fixture',kind:'spend',status:'confirmed',receiptEvidence:{txHash:'0x'+'1'.repeat(64)}}])
  return d
}

const previous = (data: unknown) => ({app:'global-business-os',version:1,exportedAt:'2026-12-02T00:00:00.000Z',data})

test('The old owner download can only go into quarantine, with unknown pending and no manufactured provenance', () => {
  const d = isolated()
  const raw = bytes(previous(d))
  const proof = legacyEvidence(raw, hash(raw))
  expect(proof.status).toBe('LEGACY_PARTIAL')
  expect(proof.review).toBe(true)
  expect(Object.keys(proof.counts)).toHaveLength(36)
  expect(proof.counts.pending).toBeNull()
  expect(proof.counts.enterpriseReceipts).toBeNull()
  expect(proof.counts.contacts).toBe(0)
  expect(proof.origin).toBeNull()
  expect(proof.revision).toBeNull()
  expect(JSON.stringify(proof)).not.toContain(d.settings.company)
  expect(() => browserEvidence(raw, hash(raw))).toThrow()
  expect(() => legacyEvidence(raw, '0'.repeat(64))).toThrow()
  for (const modified of [{...previous(d), pending:[]}, previous({...d, sales:undefined}),
    previous({...d,ledger:{...d.ledger,journal:[]}}), previous({...d,contacts:[{id:'x',orgId:'foreign'}]})]) {
    const blob = bytes(modified)
    expect(() => legacyEvidence(blob, hash(blob))).toThrow()
  }
})

test('A two-generation comparison covers every component and refuses cross-origin or backwards heads', async () => {
  const d = isolated()
  const old = bytes(previous(d))
  const a = verify(old,hash(old))
  d.enterpriseReceipts = []
  d.ledger.purchaseOrders = []
  const result = await preparePreservation(d,{
    read:async()=>({generation:1,revision:3,legacy:null,data:structuredClone(d)}),
    pending:()=>[], origin:'https://synthetic.invalid',
  })
  const b = verify(Buffer.from(result.file), result.digest)
  b.exportedAt='2026-12-17T00:00:00.000Z'
  const summary = compare(a,b)
  expect(summary.status).toBe('COMPARE_REVIEW_ONLY')
  expect(Object.keys(summary.components)).toHaveLength(36)
  expect(summary.components.pending).toEqual({before:null,after:0,changed:null})
  expect(summary.components.enterpriseReceipts.changed).toBeNull()
  expect(summary.components['ledger.journal'].changed).toBe(false)
  expect(summary.components['ledger.audit'].changed).toBe(false)
  expect(JSON.stringify(summary)).not.toContain(d.settings.company)
  expect(() => legacyEvidence(Buffer.from(result.file), result.digest)).toThrow()
  const prior=structuredClone(b)
  prior.exportedAt='2026-12-03T00:00:00.000Z'
  for (const patch of [{origin:'https://other.invalid'},{scope:'another'},{generation:2},{revision:4}])
    expect(()=>compare({...prior,head:{...prior.head,...patch}}, b)).toThrow()
  expect(()=>compare({...prior,rows:prior.rows.slice(1)}, b)).toThrow()
  expect(()=>compare(prior,{...a,exportedAt:b.exportedAt})).toThrow()
})
