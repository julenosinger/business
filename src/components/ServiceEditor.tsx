import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { Button, Field, Modal, inputCls } from './ui'
import { parseNum } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { CatalogService } from '@/lib/types'

export function ServiceEditor({ service, onClose }: { service?: CatalogService; onClose: () => void }) {
  const { saveService, data } = useStore()
  const [error, setError] = useState(false)
  return <Modal open onClose={onClose} title={service ? t('Editar serviço', 'Edit service') : t('Novo serviço', 'New service')}>
    <form className="space-y-3" onSubmit={uiAction(async event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const field = (key: string) => {
        const value = form.get(key)
        return typeof value === 'string' ? value : ''
      }
      const duration = field('duration').trim()
      const input = {
        name: field('name'),
        category: field('category'),
        description: field('description'),
        price: parseNum(field('price')),
        durationMinutes: duration ? parseNum(duration) : undefined,
        active: form.has('active'),
      }
      if ((await saveService(input, service?.id))) onClose()
      else setError(true)
    })}>
      <Field label={t('Nome do serviço', 'Service name')}>
        <input className={inputCls} type="text" required maxLength={120} name="name" defaultValue={service?.name ?? ''} />
      </Field>
      <Field label={t('Categoria (opcional)', 'Category (optional)')}>
        <input className={inputCls} name="category" maxLength={80} defaultValue={service?.category ?? ''} placeholder={t('Ex. Cabeleireiro ou Reparos', 'E.g. Hair or Repairs')} />
      </Field>
      <Field label={t('Descrição (opcional)', 'Description (optional)')}>
        <textarea className={inputCls} name="description" rows={3} maxLength={500} defaultValue={service?.description ?? ''} />
      </Field>
      <Field label={t('Preço', 'Price') + ' (' + data.settings.currency + ')'}>
        <input className={inputCls} required inputMode="decimal" name="price" defaultValue={service?.price.toString() ?? ''} />
      </Field>
      <Field label={t('Duração em minutos (opcional)', 'Duration in minutes (optional)')}>
        <input className={inputCls} type="number" min={1} step={1} name="duration" defaultValue={service?.durationMinutes?.toString() ?? ''} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={service?.active ?? true} />
        {t('Disponível para venda', 'Available for sale')}
      </label>
      {error && <p role="alert" className="text-sm text-bad">{t('Confira o nome, o preço e a duração do serviço.', 'Check the service name, price, and duration.')}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>{t('Cancelar', 'Cancel')}</Button>
        <Button type="submit">{t('Salvar serviço', 'Save service')}</Button>
      </div>
    </form>
  </Modal>
}
