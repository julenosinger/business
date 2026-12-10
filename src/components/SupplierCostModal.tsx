import { uiAction } from '@/lib/ui-action'
import { useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button, Field, Modal, inputCls } from '@/components/ui'
import { parseNum } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useNetwork } from '@/lib/network'
import { useCommittedStore as useStore } from '@/lib/committed-store'
import { tierValidationError } from '@/lib/supplier-costs'
import type { Contact, Product, SupplierCostTable } from '@/lib/types'

export function SupplierCostModal({ supplier, product, table, onClose }: {
  supplier: Contact
  product: Product
  table?: SupplierCostTable
  onClose: () => void
}) {
  const { data, saveSupplierCostTable } = useStore()
  const currency = data.settings.currency
  const environment = useNetwork()
  const compatible = table?.currency === currency && table.unit === product.unit
  const [rows, setRows] = useState(() => compatible ? table.tiers.map((tier, key) => ({
    key, minQty: String(tier.minQty), unitCost: String(tier.unitCost),
  })) : [])
  const nextKey = useRef(rows.length)
  const tiers = rows.map(row => ({ minQty: parseNum(row.minQty), unitCost: parseNum(row.unitCost) }))
  const error = tierValidationError(tiers)
  const edit = (key: number, field: 'minQty' | 'unitCost', value: string) =>
    setRows(current => current.map(row => row.key === key ? { ...row, [field]: value } : row))
  const save = async () => {
    if ((await saveSupplierCostTable({ environment, productId: product.id, supplierId: supplier.id, unit: product.unit, currency, tiers }))) onClose()
  }

  return <Modal open onClose={onClose} title={t('Faixas de custo', 'Purchase cost tiers')}
    subtitle={`${supplier.name} · ${product.name} · ${currency}/${product.unit}`}>
    <div className="space-y-3">
      {table && !compatible && <p className="text-sm text-warn">{t(
        `A tabela anterior usa ${table.currency}/${table.unit}. Salvar substitui essas faixas pelas novas.`,
        `The previous table uses ${table.currency}/${table.unit}. Saving replaces those tiers with the new ones.`)}</p>}
      {rows.map(row => <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
        <Field label={t('Quantidade mínima', 'Minimum quantity')}>
          <input className={inputCls} inputMode="decimal" value={row.minQty} onChange={e => edit(row.key, 'minQty', e.target.value)} />
        </Field>
        <Field label={t('Custo unitário', 'Unit cost')}>
          <input className={inputCls} inputMode="decimal" value={row.unitCost} onChange={e => edit(row.key, 'unitCost', e.target.value)} />
        </Field>
        <button type="button" aria-label={t('Remover faixa', 'Remove tier')} className="flex size-10 items-center justify-center rounded-lg text-bad hover:bg-bad/10"
          onClick={() => setRows(current => current.filter(item => item.key !== row.key))}><Trash2 size={16} /></button>
      </div>)}
      <Button small variant="ghost" onClick={() => {
        const row = { key: nextKey.current++, minQty: rows.length ? '' : '1', unitCost: '' }
        setRows(current => [...current, row])
      }}><Plus size={14} />{t('Adicionar faixa', 'Add tier')}</Button>
      {error && <p role="status" className="text-xs text-bad">{t(...error)}</p>}
    </div>
    <div className="mt-5 flex justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>{t('Cancelar', 'Cancel')}</Button>
      <Button disabled={!!error || (!rows.length && !table)} onClick={uiAction(save)}>{t('Salvar faixas', 'Save tiers')}</Button>
    </div>
  </Modal>
}
