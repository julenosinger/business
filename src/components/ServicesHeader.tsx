import type { ReactNode } from 'react'
import { PageTop } from '@/components/ds/PageTop'
import { PillTabs } from '@/components/ds/PillTabs'
import { t } from '@/lib/i18n'
import { useNav } from '@/lib/nav'

type ServicesSection = 'services' | 'agenda' | 'work-orders'

export function ServicesHeader({ section, subtitle, action }: {
  section: ServicesSection
  subtitle: string
  action: ReactNode
}) {
  const { go } = useNav()
  return <>
    <PageTop title={t('Serviços', 'Services')} subtitle={subtitle} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PillTabs<ServicesSection> label={t('Seções de serviços', 'Service sections')} value={section} onChange={go} items={[
        { id: 'services', label: t('Catálogo', 'Catalog') },
        { id: 'agenda', label: t('Agenda', 'Appointments') },
        { id: 'work-orders', label: t('Ordens de serviço', 'Work orders') },
      ]} />
      {action}
    </div>
    {typeof location !== 'undefined' && location.hostname === 'rc.estockmerge-erp-staging.pages.dev' && (
      <p className="text-xs text-muted">
        {t('Ambiente de teste · Registros locais deste navegador. Use dados fictícios. Baixas administrativas não comprovam pagamentos externos.',
          'Test environment · Records stay in this browser. Use fictional data. Administrative receipts do not verify external payments.')}
      </p>
    )}
  </>
}
