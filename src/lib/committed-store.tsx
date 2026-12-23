import {freightBill} from './trade-freight'
import type { ReceiptIntent } from './admin-receipts'
import { erpApproval } from './enterprise/erp-approval'
import { impact } from './enterprise/impact'
import { activeJournal } from './accounting/obligations'
import { exportBackup } from './backup'
import { uiAction } from './ui-action'
import { saleIntent } from './store'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { hydrateStore, storeCommands, type Store, type SaleInput, StoreContext } from './store'
import {
  openState,
  readState,
  commitState,
  committedRecoveryCopy,
  legacyKey,
  RevisionConflict,
  type CommittedState,
} from './erp-persistence'
import { getNetwork } from './network'
import { setCurrency } from './format'
import { setBusinessZone } from './business-date'
import { t } from './i18n'
import type { AppData } from './types'

type Command = Exclude<keyof Store, 'data'>
type DurableStore = { data: AppData } & {
  [K in Command]: (...args: Parameters<Store[K]>) => Promise<Awaited<ReturnType<Store[K]>>>
}
const context = createContext<DurableStore | null>(null)
const persistedChannel = 'gbos:erp:committed'
const listeners = new Set<(state: CommittedState) => void>()
function announce(state: CommittedState) {
  // Delivery is advisory. A closed channel or unmounted view cannot undo a committed sale.
  for (const listener of listeners) listener(state)
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(persistedChannel)
      try {
        channel.postMessage(state.revision)
      } finally {
        channel.close()
      }
    } catch {
      /* A returning tab also reloads on focus. */
    }
  }
}
function sameOrganization(a: AppData, b: AppData) {
  return (
    a.ledger.orgId === b.ledger.orgId &&
    a.settings.aiWorkspaceId === b.settings.aiWorkspaceId &&
    (a.ledger.orgId !== 'local' || Boolean(a.settings.aiWorkspaceId) || a.settings.company === b.settings.company)
  )
}
export async function executeCommand<K extends Command>(
  view: CommittedState,
  name: K,
  ...args: Parameters<Store[K]>
): Promise<Awaited<ReturnType<Store[K]>>> {
  const network = getNetwork()
  const run = async () => {
    const base = await readState()
    if (base.generation !== view.generation || getNetwork() !== network || !sameOrganization(base.data, view.data))
      throw Error('organization_changed')
    if (
      (name === 'recordSale' || name === 'submitReceipt') &&
      (base.data.settings.currency !== view.data.settings.currency ||
        base.data.settings.accountingTimeZone !== view.data.settings.accountingTimeZone)
    )
      throw Error('sale_terms_changed')
    setCurrency(base.data.settings.currency)
    setBusinessZone(base.data.settings.accountingTimeZone)
    const destructive =
      name === 'importData' || name === 'resetAll' || name === 'clearSandboxData' || name === 'loadSandboxDemo'
    // Reject stale changes to the same record. Unrelated stock/customer commits may
    // finish between form review and submission and must not invalidate an edit.
    if (view.revision !== base.revision) {
      if (name === 'manageOrder') {
        const req=args[0] as import('./service-costs').CostRequest
        const order=(d:AppData)=>d.workOrders.find(o=>o.id===req.orderId&&o.environment===network)
        // A committed conversion can safely be checked by applyCost for exact
        // replay. All other edits remain subject to the full snapshot check.
        const action = req.action
        const replayId = action.kind === 'post' ? action.id :
          action.kind === 'save' && action.confirm ? action.draft.id : undefined
        const replay = replayId && order(base.data)?.costing?.rows.some(r =>
          r.id === replayId && (r.estimateId || r.serviceFee) && r.state === 'posted')
        const classified = action.kind==='classify' && order(base.data)?.costing?.audit.some(h=>h.id===action.id && h.action==='classify')
        const linked = action.kind==='referenceStock' && order(base.data)?.costing?.audit.some(h=>h.action==='referenceStock' && h.id===action.id)
        if (!replay && !classified && !linked && JSON.stringify(order(view.data))!==JSON.stringify(order(base.data))) return 'stale' as Awaited<ReturnType<Store[K]>>
      }
      if ((name==='settleAccount'||name==='settleAccountPartial') && (typeof args[0]==="string"&&freightBill(base.data,args[0])||base.data.workOrders.some(o=>o.costing?.rows.some(r=>r.accountId===args[0]&&r.state==='posted')))) {
        const bill=(d:AppData)=>d.accounts.find(a=>a.id===args[0])
        if(JSON.stringify(bill(view.data))!==JSON.stringify(bill(base.data))) throw new RevisionConflict('stale_snapshot')
      }
      if (name === 'submitReceipt') {
        const req = args[0] as ReceiptIntent
        const find = (d: AppData) => req.kind === 'advance'
          ? d.workOrders.find(o => o.id === req.id && o.environment === network)
          : d.accounts.find(a => a.id === req.id && a.environment === network)
        const live = find(base.data)
        const replay = live && ('items' in live ? live.advances : live.settlements)
          ?.some(r => r.operationId === req.operationId)
        if (!replay && JSON.stringify(find(view.data)) !== JSON.stringify(live))
          throw new RevisionConflict('stale_snapshot')
      }
      if (name === 'recordSale') {
        const input=args[0] as SaleInput
        if(input.workOrderId && !base.data.sales.some(s=>s.workOrderId===input.workOrderId && s.environment===network)){
          const order=(d: AppData)=>d.workOrders.find(v=>v.id===input.workOrderId && v.environment===network)
          if(JSON.stringify(order(view.data))!==JSON.stringify(order(base.data))) throw new RevisionConflict('stale_snapshot')
        }
      }
      if (name === 'recordOrderAdvance' || name === 'reconcileWorkOrder') {
        const input = args[0] as { id?: string; orderId?: string; saleId?: string }
        const order = (d: AppData) => d.workOrders.find(o => o.id === (input.orderId ?? input.id) && o.environment === network)
        const sale = (d: AppData) => input.saleId && d.sales.find(s => s.id === input.saleId && s.environment === network)
        if (JSON.stringify([order(view.data),sale(view.data)]) !== JSON.stringify([order(base.data),sale(base.data)]))
          throw new RevisionConflict('stale_snapshot')
      }
      const table = name === 'saveService' ? 'services' : name === 'updateEmployee' ? 'employees'
        : name === 'saveWorkOrder' || name === 'moveWorkOrder' ? 'workOrders' : undefined
      const id = name === 'saveService' || name === 'saveWorkOrder' ? args[1] : args[0]
      if (table && (view.data.settings.currency !== base.data.settings.currency ||
          (id && JSON.stringify(view.data[table].find(row => row.id === id)) !==
            JSON.stringify(base.data[table].find(row => row.id === id))))) throw new RevisionConflict('stale_snapshot')
    }
    if (destructive) {
      if (base.revision !== view.revision) throw new RevisionConflict('stale_snapshot')
    }
    const draft = { current: base.data }
    let undo: { before: AppData; message: string } | undefined
    const commands = storeCommands(
      base.data,
      draft,
      (next) => {
        draft.current = next
      },
      (org, update) => {
        if (draft.current.ledger.orgId !== org) return Promise.resolve(undefined)
        const outcome = update(draft.current)
        draft.current = outcome.next
        return Promise.resolve(outcome.value)
      },
      (before, _after, message) => {
        undo = { before, message }
      },
    )
    if (name === 'recordSale') {
      const input = args[0] as SaleInput
      const previous =
        input.intentId && base.data.sales.find((s) => s.environment === network && s.intentId === input.intentId)
      if (previous && previous.intentPayload === saleIntent(input)) {
        return {
          ok: true,
          saleId: previous.id,
          ...(previous.accountId ? { accountId: previous.accountId } : {}),
        } as Awaited<ReturnType<Store[K]>>
      }
    }
    const result = (await Reflect.apply(commands[name], commands, args)) as Awaited<ReturnType<Store[K]>>
    if (getNetwork() !== network) throw Error('environment_changed')
    if (draft.current === base.data) return result
    if (name === 'recordSale' && draft.current.ledger.flags.adapters.sales) {
      const sale = draft.current.sales[0]
      const event = draft.current.ledger.events.find(
        (e) => e.idempotencyKey === 'sale:' + sale.id + ':recorded' && e.environment === sale.environment,
      )
      if (!event || !activeJournal(draft.current.ledger, event)) throw Error('sale_journal_uncommitted')
    }
    const next = await commitState(base, draft.current, destructive)
    announce(next)
    if (undo) {
      const snapshot = undo.before
      toast(undo.message, {
        duration: 8000,
        action: {
          label: t('Desfazer', 'Undo'),
          onClick: () => {
            void commitState(next, snapshot, destructive)
              .then(announce)
              .catch(() => toast.error(t('Há alterações posteriores.', 'Subsequent changes exist.')))
          },
        },
      })
    }
    return result
  }
  // The transaction's revision check also fences interrupted clients and stale undo actions.
  // Web Locks avoid repeating business decisions or an external evidence read under contention.
  if (navigator.locks) return await navigator.locks.request(persistedChannel, run)
  try {
    return await run()
  } catch (err) {
    // Only retry after a failed compare-and-swap. The new head must prove the same
    // receipt or still match the reviewed record. No transfer command is retried.
    if (name === 'submitReceipt' && err instanceof RevisionConflict && err.message === 'stale_state') return await run()
    throw err
  }
}

export function CommittedStoreProvider({ children }: { children: ReactNode }) {
  const [head, setHead] = useState<CommittedState | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const update = (next: CommittedState) => {
      if (active) {
        setHead((old) => (old && old.revision >= next.revision ? old : next))
        setError('')
      }
    }
    const failed = (reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'storage_unavailable')
    }
    const refresh = () => {
      void readState().then(update).catch(failed)
    }
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(persistedChannel) : null
    if (channel) channel.onmessage = refresh
    listeners.add(update)
    const legacyChanged = (event: StorageEvent) => {
      if (!event.key || event.key === legacyKey) refresh()
    }
    window.addEventListener('storage', legacyChanged)
    window.addEventListener('focus', refresh)
    void openState(hydrateStore).then(update).catch(failed)
    void navigator.storage?.persist?.().catch(() => false)
    return () => {
      active = false
      listeners.delete(update)
      channel?.close()
      window.removeEventListener('storage', legacyChanged)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const store = useMemo(() => {
    const cached = new Map<keyof Store, unknown>()
    return (
      head &&
      new Proxy({ data: head.data } as DurableStore, {
        get(target, key: keyof Store) {
          if (typeof key !== 'string' || String(key) === 'then') return undefined
          if (key === 'data') return target.data
          if (cached.has(key)) return cached.get(key)
          const command = async (...args: Parameters<Store[typeof key]>) => {
            try {
              return await executeCommand(head, key, ...args)
            } catch (err) {
              if (key === 'submitReceipt') {
                const reason = err instanceof Error ? err.message : ''
                if (reason === 'organization_changed' || reason === 'environment_changed') return {ok:false, code:'access'}
                return {ok:false, code:err instanceof RevisionConflict || reason === 'sale_terms_changed' ? 'stale' : 'storage'}
              }
              toast.error(
                t(
                  'Gravação indisponível ou estado alterado. Confira os registros antes de repetir.',
                  'Save unavailable or state changed. Review records before retrying.',
                ),
              )
              throw err
            }
          }
          cached.set(key, command)
          return command
        },
      })
    )
  }, [head])
  if (error === 'legacy_writer_conflict')
    return (
      <main role="alert" className="space-y-3 p-6">
        <p>
          {t(
            'Uma aba de uma versão anterior alterou a cópia legada. Feche as abas antigas e exporte as duas versões para revisão.',
            'An older tab changed the legacy copy. Close older tabs and export both versions for review.',
          )}
        </p>
        <button type="button" onClick={uiAction(async () => exportBackup((await committedRecoveryCopy()).data))}>
          {t('Exportar dados confirmados', 'Export committed records')}
        </button>
        <button
          type="button"
          onClick={() => {
            const raw = localStorage.getItem(legacyKey)
            if (raw) exportBackup(hydrateStore(raw))
          }}
        >
          {t('Exportar cópia legada', 'Export legacy copy')}
        </button>
      </main>
    )
  if (error || !head || !store)
    return (
      <main role="status">
        {error
          ? t(
              'Dados locais indisponíveis. Reabra para tentar novamente.',
              'Local records unavailable. Reopen to retry.',
            )
          : t('Abrindo dados locais…', 'Opening local records…')}
      </main>
    )
  setCurrency(head.data.settings.currency)
  setBusinessZone(head.data.settings.accountingTimeZone)
  return <context.Provider value={store}>{children}</context.Provider>
}

export function useCommittedStore(): DurableStore {
  const durable = useContext(context)
  const domain = useContext(StoreContext)
  if (durable) return durable
  if (!domain) throw Error('missing_store_provider')
  // Embedded synchronous Store adapters return immediately. Await also supports those results.
  return domain as unknown as DurableStore
}

/** Explicit local operator confirmation. The provider has no access to this command. */
export async function confirmEnterprise(plan: import('./enterprise/actions').Plan, authorizeProvider?:()=>Promise<string>) {
  if (plan.provider && !authorizeProvider) throw Error('denied')
  const { stageAction, verifyPlan } = await import('./enterprise/actions')
  const run = async () => {
    const base = await readState()
    const prior = verifyPlan(base, plan)
    if (prior) return prior
    const draft = { current: base.data }
    setCurrency(base.data.settings.currency)
    setBusinessZone(base.data.settings.accountingTimeZone)
    const commands = storeCommands(base.data, draft, next => { draft.current = next },
      () => Promise.reject(Error('denied')), () => { throw Error('denied') })
    const action = JSON.parse(plan.serialized) as import('./enterprise/actions').EnterpriseAction
    const records = stageAction(commands, action, plan.id)
    if (JSON.stringify(impact(base.data,draft.current,action))!==plan.effects) throw Error('stale')
    const live = plan.provider ? undefined : await erpApproval(plan.scope,action.kind,plan.digest)
    if (plan.approval?.actor!==live?.actor || plan.approval?.sessionView!==live?.sessionView) throw Error('denied')
    const providerActor = plan.provider ? await authorizeProvider!() : undefined
    const receipt: import('./enterprise/actions').EnterpriseReceipt = {
      ...(live?{enterpriseActor:live.actor}:{}),
      ...(plan.provider?{providerActor,providerRequest:plan.provider.request}:{}),id:plan.id,scope:plan.scope,actor:plan.actor,environment:'mainnet',revision:base.revision+1,
      generation:base.generation,date:new Date().toISOString(),permission:'copilot.execute',digest:plan.digest,records,action,
    }
    const next = await commitState(base, {...draft.current, enterpriseReceipts:[...(base.data.enterpriseReceipts??[]),receipt]})
    announce(next)
    return receipt
  }
  return navigator.locks ? navigator.locks.request(persistedChannel,run) : run()
}
