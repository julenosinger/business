import { uiAction } from '@/lib/ui-action'
import { toast } from 'sonner'
import { useState } from 'react'
import { Plus, Wrench } from 'lucide-react'
import { ServiceEditor } from '@/components/ServiceEditor'
import { ServicesHeader } from '@/components/ServicesHeader'
import { TCard } from '@/components/ds/Panel'
import { Badge, Button, Empty, Field, inputCls } from '@/components/ui'
import { catalogPrice } from '@/lib/service-pricing'
import { num } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNetwork } from '@/lib/network'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { CatalogService } from '@/lib/types'

export function Services() {
  const { data, saveService } = useStore()
  const network = useNetwork()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [editor, setEditor] = useState<{ service?: CatalogService; network: typeof network } | null>(null)
  const services = data.services.filter(service => service.environment === network)
  const categories = [...new Set(services.flatMap(item => item.category ? [item.category] : []))].sort()
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
  const search = fold(query.trim())
  const matches = services.filter(item =>
    (!category || item.category === category) &&
    (!status || item.active === (status === 'active')) &&
    [item.id, item.name, item.category, item.description].some(value => fold(value ?? '').includes(search)),
  )
  return <div className="space-y-4 sm:space-y-5">
    <ServicesHeader section="services" subtitle={t('Organize os serviços que você oferece e disponibilize-os no PDV.', 'Organize your services and make them available in the POS.')}
      action={<Button onClick={() => setEditor({ network })}><Plus size={16} />{t('Novo serviço', 'New service')}</Button>} />
    <TCard className="p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <Field label={t('Buscar serviços', 'Search services')}>
          <input className={inputCls} value={query} onChange={event => setQuery(event.target.value)} />
        </Field>
        <Field label={t('Categoria', 'Category')}>
          <select className={inputCls} value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">{t('Todas', 'All')}</option>
            {categories.map(value => <option key={value}>{value}</option>)}
          </select>
        </Field>
        <Field label={t('Situação', 'Status')}>
          <select className={inputCls} value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">{t('Todos', 'All')}</option>
            <option value="active">{t('Ativos', 'Active')}</option>
            <option value="inactive">{t('Inativos', 'Inactive')}</option>
          </select>
        </Field>
      </div>
      {matches.length === 0 ? <Empty icon={<Wrench size={22} />} title={services.length ? t('Nenhum serviço encontrado', 'No matching services') : t('Nenhum serviço cadastrado', 'No services yet')} /> :
        <ul className="mt-4 divide-y divide-line">
          {matches.map(service => <li key={service.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0 flex-1 break-words">
              <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{service.name}</h2>
                <Badge tone={service.active ? 'ok' : 'neutral'}>{service.active ? t('Ativo', 'Active') : t('Inativo', 'Inactive')}</Badge></div>
              {service.category && <p className="text-sm text-subtle">{service.category}</p>}
              {service.description && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{service.description}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-right">
                <p className="num font-semibold">{catalogPrice(service, data.settings.currency)}</p>
                {service.durationMinutes && <p className="text-xs text-subtle">{num(service.durationMinutes)} min</p>}
              </div>
              <Button small variant="ghost" onClick={uiAction(async () => {
                if (!await saveService({ ...service, active: !service.active }, service.id))
                  toast.error(t('Não foi possível atualizar o serviço.', 'Could not update service.'))
              })}>{service.active ? t('Desativar', 'Deactivate') : t('Ativar', 'Activate')}</Button>
              <Button small variant="ghost" onClick={() => setEditor({ network, service })}>{t('Editar', 'Edit')}</Button>
            </div>
          </li>)}
        </ul>}
    </TCard>
    {editor?.network === network && <ServiceEditor service={editor.service} onClose={() => setEditor(null)} />}
  </div>
}
