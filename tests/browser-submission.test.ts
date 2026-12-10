import { expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
GlobalRegistrator.register()
const { hydrateStore, storeCommands } = await import('../src/lib/store')
const { rememberSubmission, pendingSubmissions, recordSubmission } = await import('../src/lib/gateway-submission')
const { forwardApi } = await import('../functions/api/[[path]]')
test('an SDK receipt survives an interrupted local commit and can only recover a pending Treasury record', async () => {
  const ref = { current: hydrateStore(null) }
  const domain = storeCommands(
    ref.current,
    ref,
    (next) => {
      ref.current = next
    },
    () => Promise.resolve(undefined),
    () => {},
  )
  const op = {
    kind: 'spend' as const,
    chain: 'Arc',
    amount: '0.2',
    txHash: '0x' + 'a'.repeat(64),
    accountId: 'synthetic',
    note: 'Fixture',
  }
  const store = {
    ...domain,
    addTreasuryOp: async () => {
      throw new Error('quota')
    },
  } as unknown as Parameters<typeof rememberSubmission>[0]
  await expect(rememberSubmission(store, op)).rejects.toThrow('quota')
  const rows = pendingSubmissions(ref.current)
  expect(rows.length).toBe(1)
  expect(ref.current.treasuryOps).toEqual([])
  const other = { ...ref.current, ledger: { ...ref.current.ledger, orgId: 'different' } }
  expect(pendingSubmissions(other)).toEqual([])
  const target = domain as unknown as typeof store
  await recordSubmission(target, rows[0])
  await recordSubmission(target, rows[0])
  expect(ref.current.treasuryOps).toHaveLength(1)
  expect(ref.current.treasuryOps[0]).toMatchObject({ txHash: op.txHash, status: 'pending' })
  expect(ref.current.ledger.journal).toHaveLength(0)
  expect(ref.current.accounts).toHaveLength(0)
  expect(pendingSubmissions(ref.current)).toEqual([])
})
test('financial branch status is local reports only even if unrelated June bindings exist', async () => {
  const origin = 'https://synthetic.global-business-os-746.pages.dev'
  const status = await forwardApi(
    {
      request: new Request(origin + '/api/copilot/status'),
      env: {
        CF_PAGES_BRANCH: 'work/ai-intelligence-2.3b-financial-integrity',
        AI_PREVIEW_ORIGIN: origin,
        AI_DB: {} as never,
      },
    },
    () => {
      throw Error('external call')
    },
  )
  expect(status.status).toBe(200)
  expect(await status.json()).toMatchObject({ state: 'local_reports_only' })
})
