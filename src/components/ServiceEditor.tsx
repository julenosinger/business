import { uiAction } from '@/lib/ui-action'
import { useState } from 'react'
import { Button, Field, Modal, inputCls } from './ui'
import { exactAmount } from '@/lib/sale-pricing'
import { EXPONENT } from '@/lib/accounting/money'
import { t } from '@/lib/i18n'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import type { CatalogService } from '@/lib/types'

export function ServiceEditor({ service, onClose }: { service?: CatalogService; onClose: () => void }) {
  const { saveService, data } = useStore()
  const [error, setError] = useState(false)
  const [currency] = useState(service?.currency ?? data.settings.currency)
  const stale = service
    ? !data.services.some((s) => s.id === service.id && JSON.stringify(s) === JSON.stringify(service))
    : currency !== data.settings.currency
  const [saving, setSaving] = useState(false)
  return (
    <Modal
      open
      size="form"
      subtitle={t(
        'Item reutilizável do catálogo. O cliente é escolhido na ordem de serviço.',
        'Reusable catalog item. Select a customer on the work order.',
      )}
      onClose={onClose}
      title={service ? t('Editar serviço', 'Edit service') : t('Novo serviço', 'New service')}
    >
      <form
        className="space-y-3"
        onSubmit={uiAction(async (event) => {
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
            price: exactAmount(field('price'), currency),
            durationMinutes: duration ? Number(duration) : undefined,
            active: form.has('active'),
          }
          if (saving || stale) return
          setSaving(true)
          try {
            if (await saveService(input, service?.id)) onClose()
            else setError(true)
          } finally {
            setSaving(false)
          }
        })}
      >
        <Field label={t('Nome do serviço', 'Service name')}>
          <input
            className={inputCls}
            type="text"
            required
            maxLength={120}
            name="name"
            defaultValue={service?.name ?? ''}
          />
        </Field>
        <Field label={t('Categoria (opcional)', 'Category (optional)')}>
          <input
            className={inputCls}
            name="category"
            maxLength={80}
            defaultValue={service?.category ?? ''}
            placeholder={t('Ex. Cabeleireiro ou Reparos', 'E.g. Hair or Repairs')}
          />
        </Field>
        <Field label={t('Descrição (opcional)', 'Description (optional)')}>
          <textarea
            className={inputCls}
            name="description"
            rows={3}
            maxLength={500}
            defaultValue={service?.description ?? ''}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('Preço unitário', 'Unit price') + ' (' + currency + ')'}
            hint={t(`Até ${EXPONENT[currency]} casas decimais.`, `Up to ${EXPONENT[currency]} decimal places.`)}
          >
            <input
              className={inputCls}
              required
              inputMode="decimal"
              name="price"
              defaultValue={service?.price.toString() ?? ''}
            />
          </Field>
          <Field label={t('Duração em minutos (opcional)', 'Duration in minutes (optional)')}>
            <input
              className={inputCls}
              type="number"
              min={1}
              step={1}
              name="duration"
              defaultValue={service?.durationMinutes?.toString() ?? ''}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={service?.active ?? true} />
          {t('Disponível para venda', 'Available for sale')}
        </label>
        {stale && (
          <p role="alert" className="text-sm text-bad">
            {t('Os dados mudaram. Reabra para revisar.', 'Data changed. Reopen to review.')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-bad">
            {t('Confira o nome, o preço e a duração do serviço.', 'Check the service name, price, and duration.')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('Cancelar', 'Cancel')}
          </Button>
          <Button type="submit" disabled={saving || stale}>
            {t('Salvar serviço', 'Save service')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
