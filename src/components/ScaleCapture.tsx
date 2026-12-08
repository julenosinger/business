import { useState } from 'react'
import { Scale } from 'lucide-react'
import { Button, Field, inputCls, Modal } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import { locale, t } from '@/lib/i18n'
import { weightQuantityError } from '@/lib/quantity'
import type { Settings } from '@/lib/types'

export function ScaleCapture({ product, stock, price, currency, onClose }: {
  product: string
  stock: number
  price: number
  currency: Settings['currency']
  onClose: () => void
}) {
  const [scenario, setScenario] = useState('stable')
  const [result, setResult] = useState<{ kg: number } | { error: string }>()

  const capture = () => {
    if (scenario === 'disconnected') {
      setResult({ error: t('Balança desconectada.', 'Scale disconnected.') })
      return
    }
    if (scenario === 'unstable') {
      setResult({ error: t('Aguarde uma leitura estável.', 'Wait for a stable reading.') })
      return
    }
    const kg = scenario === 'zero' ? 0 : 0.35
    const error = weightQuantityError(String(kg), stock)
    if (error) {
      setResult({ error: error === 'zero' ? t('O peso deve ser maior que zero.', 'Weight must be greater than zero.')
        : t('O peso excede o estoque disponível.', 'Weight exceeds available stock.') })
      return
    }
    setResult({ kg })
  }

  return <Modal open title={t('Simular captura da balança', 'Simulate scale capture')} subtitle={product}
    icon={<Scale size={20} />} onClose={onClose}>
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('Use a simulação para conferir a leitura. O peso do carrinho é digitado no campo em kg.',
        'Use the simulator to check a reading. Enter the cart weight in the kg field.')}</p>
      <Field label={t('Leitura de teste', 'Test reading')}>
        <select className={inputCls} value={scenario} onChange={event => { setScenario(event.target.value); setResult(undefined) }}>
          <option value="stable">{t('Estável (350 g)', 'Stable (350 g)')}</option>
          <option value="unstable">{t('Instável', 'Unstable')}</option>
          <option value="zero">{t('Peso zero', 'Zero weight')}</option>
          <option value="disconnected">{t('Desconectada', 'Disconnected')}</option>
        </select>
      </Field>
      <Button onClick={capture}>{t('Simular leitura', 'Simulate reading')}</Button>
      {result && ('error' in result
        ? <p role="alert" className="text-sm text-bad">{result.error}</p>
        : <p role="status" className="text-sm text-ok">
          {result.kg.toLocaleString(locale(), { minimumFractionDigits: 3 })} kg · {formatCurrency(result.kg * price, currency)}
        </p>)}
    </div>
  </Modal>
}
