import { chatWorkspace } from '@/lib/chat'
import { analysisContext } from '@/lib/agent-context'
import { currentScope } from '@/lib/ai-profile'
import { kpis, stockValue } from '@/lib/selectors'
import { createRoot } from 'react-dom/client'
import {review, type EnterpriseAction} from '@/lib/enterprise/actions'
import { confirmEnterprise, CommittedStoreProvider, useCommittedStore } from '@/lib/committed-store'
import { readState } from '@/lib/erp-persistence'
function Register() {
  const store = useCommittedStore()
  const d = store.data
  const chat = chatWorkspace(currentScope(d), d.ledger.orgId)
  Object.assign(window, {
    register: store,
    reviewImport:async(action:EnterpriseAction)=>{const head=await readState();return review(head,currentScope(head.data),action)},
    confirmEnterprise,
    readState,
    chat,
    syntheticContext: (includeBusinessData = false) =>
      analysisContext(
        d,
        { mode: 'general', agent: 'general', model: '', provider: 'default', instructions: '' },
        includeBusinessData ? ['sales', 'obligations', 'ledger', 'inventory', 'intelligence'] : [],
      ),
    metrics: () => {
      const date = d.sales[0].date
      const k = kpis(d, { from: date, to: date, label: 'synthetic period' })
      return { revenue: k.revenue, cogs: k.cogs, inventory: stockValue(d) }
    },
  })
  return (
    <main>
      <h1>Synthetic cashier</h1>
      {store.data.sales.length} sales
    </main>
  )
}
createRoot(document.getElementById('root')!).render(
  <CommittedStoreProvider>
    <Register />
  </CommittedStoreProvider>,
)
