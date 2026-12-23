import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { LogIn, LogOut, RefreshCw, ShieldCheck } from 'lucide-react'
import { changeErpSession, erpOrigin, readErpSession, SessionError, UnconfiguredBackend, type ErpIdentity, type SessionProblem } from '@/lib/erp-session'
import { t, useLang } from '@/lib/i18n'
import { Button, inputCls, Modal } from './ui'

// Only the first identity lookup is pending. An anonymous or failed response is conclusive.
const InitialLookup = createContext(false)
export const useInitialErpLookup = () => useContext(InitialLookup)
const Identity = createContext<string | null>(null)
export const useErpView = () => useContext(Identity)
const channelName = 'estockmerge:erp-session:v1'

function explanation(code: SessionProblem) {
  return {
    credentials: t('Senha do ERP incorreta.', 'Incorrect ERP password.'),
    limited: t('Muitas tentativas. Aguarde um minuto.', 'Too many attempts. Wait a minute.'),
    unavailable: t('Não foi possível verificar a sessão. Confira a conexão.', 'Could not verify the session. Check your connection.'),
    denied: t('Acesso recusado. Confira a empresa e as permissões.', 'Access denied. Check the organization and permissions.'),
    cookie: t('O navegador não manteve a sessão. Verifique os cookies.', 'Your browser did not retain the session. Check cookies.'),
    signout: t('Saída não confirmada. Verifique a sessão antes de sair.', 'Sign-out not confirmed. Verify your session before leaving.'),
    changed: t('A sessão mudou em outra aba. Confira a conta ativa.', 'The session changed in another tab. Check the active account.'),
  }[code]
}

export function EnterpriseShell({ children }: { children: ReactNode }) {
  return erpOrigin(location.origin) ? <Account>{children}</Account> : <>{children}</>
}

const Header = createContext<ReactNode>(null)
export function ErpAccountButton() {
  return useContext(Header)
}

function Account({ children }: { children: ReactNode }) {
  useLang()
  const [identity, setIdentity] = useState<ErpIdentity | null>()
  const [problem, setProblem] = useState<SessionProblem>()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [verified, setVerified] = useState(false)
  const [localOnly, setLocalOnly] = useState(false)
  const hadSession = useRef(false)
  const busy = useRef(false)
  const epoch = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)
  const password = useRef<HTMLInputElement>(null)
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (busy.current) return
    const id = ++epoch.current
    try {
      const actual = await readErpSession(location.origin)
      if (id !== epoch.current) return
      if (signal?.aborted) return
      setIdentity(actual)
      hadSession.current = !!actual
      setLocalOnly(false)
      setVerified(true)
      if (actual) setOpen(false)
      setProblem(current => current === 'unavailable' && actual ? undefined : current)
    } catch (error) {
      if (id !== epoch.current) return
      if (signal?.aborted) return
      setIdentity(null)
      setVerified(false)
      // An explicitly unconfigured Pages deployment has no online identity.
      // Preserve an existing session-loss alert and never infer authentication.
      const local = error instanceof UnconfiguredBackend
      setLocalOnly(local)
      if (!local || hadSession.current) setProblem('unavailable')
      hadSession.current = false
    }
  }, [])
  useEffect(() => {
    const life = new AbortController()
    const visible = () => { if (!life.signal.aborted && document.visibilityState === 'visible') void refresh(life.signal) }
    // A broadcast can invalidate a view, never supply identity or grant access.
    try {
      channel.current = new BroadcastChannel(channelName)
      channel.current.onmessage = () => { setIdentity(null); setVerified(false); void refresh() }
    } catch { /* Focus and expiry checks work without BroadcastChannel. */ }
    const connection = channel.current
    queueMicrotask(visible)
    const timer = window.setInterval(visible, 60000)
    window.addEventListener('pageshow', visible)
    window.addEventListener('focus', visible)
    document.addEventListener('visibilitychange', visible)
    return () => {
      life.abort()
      connection?.close()
      channel.current = null
      clearInterval(timer)
      window.removeEventListener('pageshow', visible)
      window.removeEventListener('focus', visible)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])
  async function change(intent: Parameters<typeof changeErpSession>[1]) {
    if (busy.current) return
    busy.current = true
    ++epoch.current
    setPending(true)
    setProblem(undefined)
    let failed = false
    const perform = () => changeErpSession(location.origin, intent)
    try {
      const actual = await (navigator.locks ? navigator.locks.request(channelName, perform) : perform())
      setIdentity(actual)
      hadSession.current = !!actual
      setLocalOnly(false)
      setVerified(true)
      setOpen(false)
    } catch (error) {
      failed = true
      setProblem(error instanceof SessionError ? error.code : intent.action === 'logout' ? 'signout' : 'unavailable')
    } finally {
      busy.current = false
      setPending(false)
      if (failed) void refresh()
      if (!failed) channel.current?.postMessage('check')
    }
  }
  const title = t('Entrar no ERP', 'Sign in to ERP')
  const label = localOnly ? t('Sessão indisponível. Dados neste navegador. Verificar novamente.', 'Session unavailable. Data on this browser. Check again.') : identity ? t('Sair', 'Sign out') : verified ? title : t('Verificar sessão do ERP', 'Check ERP session')
  const Icon = identity ? LogOut : verified ? LogIn : RefreshCw
  const button = (
    <button type="button" aria-label={label} title={identity ? label + ' · ' + identity.org : label}
      disabled={pending} onClick={() => {
        setProblem(undefined)
        if (identity) void change({ action: 'logout', view: identity.view })
        else if (!verified) void refresh()
        else setOpen(true)
      }}
      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line px-2 text-xs font-semibold text-ink hover:bg-surface-strong disabled:opacity-60 sm:px-3">
      <Icon size={16} />
      <span className="hidden max-[479px]:inline lg:inline">{localOnly ? t('Sessão indisponível','Session unavailable') : label}</span>
      <span className="max-[479px]:hidden lg:hidden">{identity ? t('Sair','Exit') : localOnly ? 'Local' : 'ERP'}</span>
    </button>
  )
  return (
    <Identity.Provider value={identity?.view ?? 'anonymous'}>
      <InitialLookup.Provider value={identity === undefined}>
        <Header.Provider value={button}>{children}</Header.Provider>
      </InitialLookup.Provider>
      {problem && !open && <div role="alert" className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-sm rounded-xl border border-line bg-panel p-3 text-sm text-warn">
        {explanation(problem)}
        <button onClick={() => setProblem(undefined)} className="ml-3 underline">{t('Fechar','Close')}</button>
      </div>}
      <Modal open={open} onClose={() => { if (!busy.current) { setOpen(false); setProblem(undefined) } }}
        icon={<ShieldCheck size={22} />} title={title}
        subtitle={t('Uma sessão para o ERP e o Copilot. Os dados deste navegador permanecem separados.', 'One session for the ERP and Copilot. Browser data stays separate.')}>
        <form method="post" onSubmit={event => {
          event.preventDefault()
          if (!password.current || busy.current) return
          const value = password.current.value
          password.current.value = ''
          void change({action:'login', password: value})
        }}>
          <label className="block text-sm font-medium text-ink">{t('Senha do ERP', 'ERP password')}
            <input ref={password} required type="password" autoComplete="current-password" autoFocus
              className={inputCls + ' mt-2'} disabled={pending} />
          </label>
          {problem && <p role="alert" className="mt-3 text-sm text-warn">{explanation(problem)}</p>}
          <Button className="mt-5 w-full" type="submit" disabled={pending}>
            {pending ? t('Verificando…', 'Checking…') : t('Entrar', 'Sign in')}
          </Button>
        </form>
      </Modal>
    </Identity.Provider>
  )
}
