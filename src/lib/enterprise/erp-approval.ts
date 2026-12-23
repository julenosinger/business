import { stagingHost } from '../staging-realm'
import { record, validId } from '../ai-contract'
import type { EnterpriseAction } from './actions'

// An ERP-local action has no model request ID. Check the ERP user's current
// grant at review and again before commit. Never submit rows or financial data.
export async function erpApproval(scope: string, kind: EnterpriseAction['kind'], digest: string) {
  if (
    scope.startsWith('~') ||
    scope === 'local' ||
    typeof location === 'undefined' ||
    (!stagingHost() && location.origin !== 'https://estockmerge.com')
  )
    return undefined
  const response = await fetch('/api/ai/approve-local', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-gbos-csrf': '1' },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ scope, kind, digest }),
  })
  if (!response.ok) throw Error('denied')
  const result: unknown = await response.json()
  if (
    !record(result) ||
    result.scope !== scope ||
    result.kind !== kind ||
    result.digest !== digest ||
    !validId(result.actor) ||
    !validId(result.sessionView)
  )
    throw Error('denied')
  return { actor: result.actor, sessionView: result.sessionView }
}
