import { useEffect, useReducer } from 'react'
import { useCommittedStore } from '@/lib/committed-store'
import { pendingSubmissions, recordSubmission, submissionChanged } from '@/lib/gateway-submission'
import { uiAction } from '@/lib/ui-action'
import { t } from '@/lib/i18n'
import { Button } from '../ui'

export function SubmissionRecovery() {
  const store = useCommittedStore()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    window.addEventListener(submissionChanged, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(submissionChanged, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  let rows
  try {
    rows = pendingSubmissions(store.data)
  } catch {
    return (
      <p role="alert">
        {t(
          'Comprovante local ilegível. Preserve a cópia para revisão.',
          'Unreadable local receipt. Preserve the copy for review.',
        )}
      </p>
    )
  }
  return (
    <>
      {rows.map((r) => (
        <div key={r.key} className="space-y-2 rounded-xl border border-line p-3">
          <p>
            {t('Envio submetido com registro local pendente', 'Submitted transfer awaiting local recording')} ·{' '}
            {r.op.amount} USDC
          </p>
          <p className="break-all text-xs">{r.op.txHash ?? r.op.transferId}</p>
          <Button variant="ghost" onClick={uiAction(() => recordSubmission(store, r))}>
            {t('Recuperar registro sem reenviar', 'Recover record without resending')}
          </Button>
        </div>
      ))}
    </>
  )
}
