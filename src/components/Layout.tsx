import type { ReactNode } from 'react'
import { ConnectKitButton } from 'connectkit'
import { clsx } from 'clsx'
import { Menu, Moon, Sun, Wallet } from 'lucide-react'
import { ErpAccountButton } from './ErpSession'
import { Brand } from '@/components/Brand'
import { MobileDrawer, Sidebar, useSidebarWidth } from '@/components/sidebar/Sidebar'
import { BottomNav } from '@/components/BottomNav'
import { NetworkSelector } from '@/components/NetworkSelector'
import { sidebar, useSidebar } from '@/lib/sidebar'
import { useNav } from '@/lib/nav'
import { pageLabel } from '@/components/sidebar/nav-config'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { shortAddr } from '@/lib/format'
import { t, useLang } from '@/lib/i18n'
import { setTheme, useTheme } from '@/lib/theme'

export function Toggles() {
  const { lang, setLang } = useLang()
  const theme = useTheme()
  return (
    <div className="flex items-center gap-2 max-[359px]:gap-1">
      <div className="inline-flex rounded-xl border border-line p-0.5" role="group" aria-label={t('Idioma', 'Language')}>
        {(['pt', 'en'] as const).map((l) => (
          <button
            key={l}
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            className={clsx('min-h-9 rounded-lg px-2.5 text-xs font-bold uppercase max-[359px]:px-1.5', lang === l ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink')}
          >
            {l}
          </button>
        ))}
      </div>
      <button
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        aria-label={theme === 'dark' ? t('Usar tema claro', 'Use light theme') : t('Usar tema escuro', 'Use dark theme')}
        className="flex size-10 items-center justify-center rounded-xl border border-line text-muted hover:bg-surface-strong"
      >
        {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
      </button>
    </div>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { data } = useStore()
  const { go, page } = useNav()
  // O Chatbot é um workspace de tela cheia: sem margens, sem largura máxima e sem rolagem da página.
  const bleed = page === 'chatbot'
  const { mobileOpen } = useSidebar()
  const width = useSidebarWidth()

  return (
    <div className={bleed ? 'h-dvh overflow-hidden' : 'min-h-dvh'}>
      <Sidebar />
      <MobileDrawer />
      <BottomNav />

      <div className={clsx('min-w-0 transition-[padding-left] duration-200 ease-out motion-reduce:transition-none', bleed && 'flex h-dvh flex-col max-md:!pl-0 max-md:transition-none')} style={{ paddingLeft: width }}>
        <header className="sticky top-0 z-30 flex shrink-0 items-center gap-1.5 border-b border-line bg-bg/80 px-2 py-3 backdrop-blur max-[479px]:flex-wrap sm:gap-3 sm:px-6">
          <button
            type="button"
            aria-label={t('Abrir menu', 'Open menu')}
            aria-haspopup="dialog"
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav"
            onClick={() => sidebar.setMobileOpen(true)}
            className="flex size-10 items-center justify-center rounded-xl border border-line text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 max-[479px]:mr-auto md:hidden"
          >
            <Menu size={18} />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 max-[479px]:order-last max-[479px]:basis-full max-[479px]:px-1">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <Brand compact className="md:hidden [&_img]:size-5" />
                <div className="display truncate text-base font-semibold">{pageLabel(page)}</div>
              </div>
              <div className="truncate text-xs text-subtle">
                {data.settings.company} · {data.settings.branch} · {data.settings.currency}
              </div>
            </div>
            <ErpAccountButton />
          </div>
          <NetworkSelector />
          <Toggles />
          <ConnectKitButton.Custom>
            {({ isConnected, show, address }) => (
              <button
                aria-label={isConnected && address ? shortAddr(address) : t('Conectar carteira', 'Connect wallet')}
                onClick={() => (isConnected ? go('treasury') : show?.())}
                className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-line px-2 sm:px-3 text-sm font-semibold text-ink hover:bg-surface-strong"
              >
                <Wallet size={16} className="text-accent" />
                <span className="hidden sm:inline">{isConnected && address ? <span className="mono text-xs">{shortAddr(address)}</span> : t('Conectar carteira', 'Connect wallet')}</span>
              </button>
            )}
          </ConnectKitButton.Custom>
        </header>
        <main className={bleed ? 'flex min-h-0 w-full flex-1 flex-col' : 'mx-auto w-full max-w-[1400px] px-4 pb-24 pt-6 sm:px-6'}>{children}</main>
      </div>
    </div>
  )
}
