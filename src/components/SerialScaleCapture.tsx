import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { locale, t } from '@/lib/i18n'
import { weightQuantityError } from '@/lib/quantity'
import { readSerialScale, serialScaleApi } from '@/lib/serial-scale'

export function SerialScaleCapture({ baudRate, stock, onApply }: {
  baudRate: number
  stock?: number
  onApply?: (kg: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const [weight, setWeight] = useState<number>()
  const [error, setError] = useState('')
  const capture = useRef<AbortController | null>(null)
  useEffect(() => () => capture.current?.abort(), [])

  const read = async () => {
    if (capture.current) return
    const controller = new AbortController()
    capture.current = controller
    setBusy(true)
    setWeight(undefined)
    setError('')
    try {
      const kg = await readSerialScale(baudRate, controller.signal)
      if (controller.signal.aborted) return
      if (kg === null) setError(t('Nenhuma leitura estável foi recebida.', 'No stable reading was received.'))
      else setWeight(kg)
    } catch {
      if (!controller.signal.aborted) setError(t('Não foi possível ler a porta serial. Confira a conexão e o perfil.', 'Could not read the serial port. Check the connection and profile.'))
    } finally {
      capture.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const exceedsStock = weight !== undefined && stock !== undefined && weightQuantityError(String(weight), stock) !== null
  if (!serialScaleApi()) return <p className="text-sm text-muted">{t('A captura serial requer um navegador compatível com Web Serial.', 'Serial capture requires a browser with Web Serial support.')}</p>

  return <div className="space-y-2">
    <Button small variant="ghost" disabled={busy} onClick={() => void read()}>
      {busy ? t('Aguardando leitura…', 'Waiting for a reading…') : t('Selecionar porta e ler', 'Select port and read')}
    </Button>
    {weight !== undefined && <p role="status" className="text-sm">{weight.toLocaleString(locale(), { minimumFractionDigits: 3 })} kg</p>}
    {(error || exceedsStock) && <p role="alert" className="text-sm text-bad">
      {error || t('O peso excede o estoque disponível.', 'Weight exceeds available stock.')}
    </p>}
    {onApply && weight !== undefined && !exceedsStock &&
      <Button small onClick={() => onApply(weight)}>{t('Aplicar peso', 'Apply weight')}</Button>}
  </div>
}
