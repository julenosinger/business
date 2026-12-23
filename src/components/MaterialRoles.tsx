import { Plus, Trash2 } from 'lucide-react'
import type { MaterialRole, PartUse, WorkOrderLine } from '@/lib/types'
import { t } from '@/lib/i18n'
import { Button, Field, inputCls } from './ui'

export function modeText(mode?: PartUse['mode'] | 'customer' | 'legacy' | 'service') {
  switch (mode) {
    case 'service':
      return t('Serviço', 'Service')
    case 'included':
      return t('Incluída no serviço', 'Included in service')
    case 'billed':
      return t('Cobrada à parte', 'Charged separately')
    case 'free':
      return t('Sem cobrança', 'Non-billable')
    case 'extra':
      return t('Produto adicional', 'Additional product')
    case 'customer':
      return t('Fornecida pelo cliente', 'Customer-provided')
    default:
      return t('Vínculo não especificado', 'Unspecified relationship')
  }
}

export function MaterialRoles({ roles, set }: { roles: MaterialRole[]; set: (value: MaterialRole[]) => void }) {
  const change = (id: string, patch: Partial<MaterialRole>) =>
    set(roles.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  return (
    <details className="rounded-xl border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-sky">
        {t('Peças e materiais sugeridos', 'Suggested parts & materials')} · {roles.length}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted">
          {t(
            'Descreva o que é necessário por ordem. Escolha a peça compatível só na OS. Nada é reservado.',
            'Describe what is needed per order. Choose a compatible part on the work order. No stock is reserved.',
          )}
        </p>
        {roles.map((r, i) => (
          <fieldset key={r.id} className="space-y-2 rounded-xl bg-fill/5 p-3">
            <legend className="sr-only">
              {t('Sugestão', 'Suggestion')} {i + 1}
            </legend>
            <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
              <Field label={t('Peça ou função', 'Part or role')}>
                <input
                  name="roleName"
                  required
                  className={inputCls}
                  placeholder={t('Ex. Tela compatível', 'E.g. Compatible display')}
                  maxLength={120}
                  value={r.label}
                  onChange={(e) => change(r.id, { label: e.target.value })}
                />
              </Field>
              <Field label={t('Qtd.', 'Qty')}>
                <input
                  name="roleQty"
                  required
                  type="number"
                  min={1}
                  className={inputCls}
                  value={r.qty || ''}
                  onChange={(e) => change(r.id, { qty: Number(e.target.value) })}
                />
              </Field>
            </div>
            <Field label={t('Compatibilidade e substitutos', 'Compatibility and substitutes')}>
              <input
                name="compatibility"
                className={inputCls}
                value={r.compatibility}
                maxLength={300}
                onChange={(e) => change(r.id, { compatibility: e.target.value })}
              />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={r.required}
                  onChange={(e) => change(r.id, { required: e.target.checked })}
                />
                {t('Necessária para aprovação', 'Required for approval')}
              </label>
              <Button
                type="button"
                variant="ghost"
                small
                aria-label={t('Excluir sugestão', 'Remove suggestion')}
                onClick={() => set(roles.filter((v) => v.id !== r.id))}
              >
                <Trash2 size={15} />
              </Button>
            </div>
          </fieldset>
        ))}
        <Button
          type="button"
          small
          variant="subtle"
          onClick={() =>
            set([...roles, { id: crypto.randomUUID(), label: '', qty: 1, required: false, compatibility: '' }])
          }
        >
          <Plus size={15} />
          {t('Adicionar sugestão', 'Add suggestion')}
        </Button>
      </div>
    </details>
  )
}
export function LinePurpose({ item, items }: { item: WorkOrderLine; items: WorkOrderLine[] }) {
  const u = item.use
  const parent = u && u.mode !== 'extra' ? items.find((i) => i.serviceId === u.forService) : undefined
  const x = item.task
  return (
    <div className="text-xs text-muted break-words">
      {item.productId && (
        <p>
          {modeText(u?.mode)}
          {parent && ' · ' + parent.name}
          {u && ' · ' + u.unit}
        </p>
      )}
      {x?.provided.map((p) => (
        <p key={p.id}>
          {modeText('customer')} · {p.qty} × {p.name}
        </p>
      ))}
    </div>
  )
}
