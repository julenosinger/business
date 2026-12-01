import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LedgerDb } from '../server/db'
import { beginDepositSubmission, createCheckoutAttempt, createGatewayCharge, registerDepositSubmission } from '../server/payments'
import { monitorCheckouts } from '../server/checkout-monitor'
import { gatewayOperationProof } from '../src/lib/gateway-operation-proof'
import { depositFixture, institution, operator } from './gateway-proof-fixture'
import type { TreasuryOp } from '../src/lib/types'

const hash = '0x' + '14'.repeat(32)
const deposit: TreasuryOp = {id:'a', kind:'deposit', wallet:institution, chain:'Arc', date:'2026-11-30', amount:'0.4', txHash:hash, note:''}
test('Finality, canonical block hash, wallet credit and a distinct USDC Transfer are all required', () => {
  const proof = depositFixture(hash, institution, institution, '0.4')
  expect(gatewayOperationProof(deposit, 5042, proof).state).toBe('confirmed')
  for (const invalid of [
    {...proof, chainId:1}, {...proof, finalizedThrough:899n}, {...proof, block:{...proof.block, hash:null}},
    {...proof, receipt:{...proof.receipt,logs:proof.receipt.logs.slice(0,1)}},
    depositFixture(hash,operator,institution,'0.4'), depositFixture(hash,institution,operator,'0.4'),
  ]) expect(gatewayOperationProof(deposit, 5042, invalid).state).toBe('pending')
  expect(gatewayOperationProof(deposit,5042,{...proof,receipt:{...proof.receipt,status:'reverted'}}).state).toBe('failed')
})
function submit(db: LedgerDb) {
  const charge = createGatewayCharge(db,'store','mainnet',{description:'Invoice',currency:'USDC',amountDecimal:'0.4',idempotencyKey:'invoice-1'},institution)
  if (!charge.ok) throw Error(charge.reason)
  const attempt = createCheckoutAttempt(db,charge.checkoutToken,operator)
  if (!attempt.ok) throw Error(attempt.reason)
  expect(beginDepositSubmission(db,charge.checkoutToken,attempt.attemptId,operator).ok).toBe(true)
  expect(registerDepositSubmission(db,charge.checkoutToken,attempt.attemptId,hash).ok).toBe(true)
}
test('Submitted checkout survives disk reopen, two SQLite workers commit one proof without a browser', async () => {
  const dir = mkdtempSync(join(tmpdir(),'gbos-checkout-'))
  const path = join(dir,'test.sqlite')
  const first = new LedgerDb(path)
  try { submit(first) } finally { first.db.close() }
  const a = new LedgerDb(path), b = new LedgerDb(path)
  let reads = 0
  const read = async () => { reads++; await Bun.sleep(10); return depositFixture(hash,institution,operator,'0.4') }
  try {
    await monitorCheckouts(a,'other',read)
    expect(reads).toBe(0)
    await Promise.all([monitorCheckouts(a,'store',read),monitorCheckouts(b,'store',read)])
    await monitorCheckouts(b,'store',read)
    expect(reads).toBe(1)
    expect(a.db.query('SELECT state FROM payment_intents').get()).toEqual({state:'ONCHAIN_CONFIRMED'})
    expect(a.db.query('SELECT COUNT(*) AS n FROM automation_effects').get()).toEqual({n:1})
    expect(a.db.query('SELECT attempts, status FROM automation_jobs').get()).toEqual({attempts:1,status:'completed'})
  } finally { a.db.close(); b.db.close(); rmSync(dir,{recursive:true}) }
})
test('Unavailable RPC keeps the checkout submitted and records a durable retry', async () => {
  const db = new LedgerDb()
  try {
    submit(db)
    await monitorCheckouts(db,'store',async () => {throw Error('offline')})
    expect(db.db.query('SELECT state FROM payment_attempts').get()).toEqual({state:'SUBMITTED'})
    expect(db.db.query('SELECT status FROM automation_jobs').get()).toEqual({status:'retryable'})
    expect(db.db.query('SELECT COUNT(*) AS n FROM automation_effects').get()).toEqual({n:0})
  } finally {db.db.close()}
})
test('Server-owned charge posts once on company date and consumes just its reservation', async () => {
  const db = new LedgerDb()
  try {
    submit(db)
    const read = async () => depositFixture(hash,institution,operator,'0.4')
    await monitorCheckouts(db,'store',read,'America/Sao_Paulo')
    await monitorCheckouts(db,'store',read,'America/Sao_Paulo')
    expect(db.db.query('SELECT state FROM payment_reservations').get()).toEqual({state:'CONSUMED'})
    expect(db.db.query('SELECT COUNT(*) AS n FROM settlements').get()).toEqual({n:1})
    const settlement = db.loadLedger('store')?.journal.at(-1)
    expect(settlement?.lines.map(l=>[l.accountCode,l.side,l.amountMinor])).toEqual([['1020','debit','400000'],['1100','credit','400000']])
    expect(db.db.query('SELECT COUNT(*) AS n FROM automation_effects').get()).toEqual({n:2})
  } finally {db.db.close()}
})
