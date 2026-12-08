import { SerialScaleCapture } from '@/components/SerialScaleCapture'
import { SCALE_BAUD_RATES } from '@/lib/serial-scale'
import { useState } from 'react'
import { Printer, Scale } from 'lucide-react'
import { PillTabs } from '@/components/ds/PillTabs'
import { Button, Field, inputCls, Modal } from '@/components/ui'
import { openNote, printTestNote } from '@/lib/note'
import { RECEIPT_PAPERS, type ReceiptPaper } from '@/lib/pos-equipment'
import { isWeightLabelFormat, type WeightLabelFormat } from '@/lib/weight-label'
import { t } from '@/lib/i18n'

export function paperLabel(paper: ReceiptPaper): string {
  return paper === 'a4' ? 'A4' : paper + ' mm'
}

export function PosEquipment({ paper, onPaper, onClose, labelFormat, onLabelFormat, baudRate, onBaudRate }: {
  paper: ReceiptPaper
  onPaper: (paper: ReceiptPaper) => void
  onClose: () => void
  labelFormat: WeightLabelFormat | null
  onLabelFormat: (format: WeightLabelFormat) => boolean
  baudRate: number | null
  onBaudRate: (rate: number | null) => boolean
}) {
  const [prefix, setPrefix] = useState(labelFormat?.prefix ?? '')
  const [skuLength, setSkuLength] = useState(labelFormat?.skuLength ?? 5)
  const [rate, setRate] = useState(baudRate ?? 9600)
  const [serialMessage, setSerialMessage] = useState('')
  const [message, setMessage] = useState('')
  const format = { prefix, skuLength }
  const save = () => {
    if (!isWeightLabelFormat(format)) return
    setMessage(onLabelFormat(format)
      ? t('Formato salvo neste navegador.', 'Format saved in this browser.')
      : t('O navegador bloqueou o salvamento.', 'The browser blocked saving.'))
  }
  return <Modal open title={t('Equipamentos do PDV', 'POS equipment')} onClose={onClose}>
    <div className="space-y-5">
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 font-semibold"><Printer size={17} />{t('Impressora', 'Printer')}</h3>
        <PillTabs label={t('Formato do comprovante', 'Receipt format')} value={paper} onChange={onPaper}
          items={RECEIPT_PAPERS.map(id => ({ id, label: paperLabel(id) }))} />
        <p className="text-sm text-muted">{t('Selecione a impressora e o papel na janela de impressão do navegador.', 'Select your printer and paper in the browser print dialog.')}</p>
        <Button small variant="ghost" onClick={() => openNote(printTestNote(paper))}>{t('Imprimir teste', 'Print test')}</Button>
      </section>
      <section className="space-y-2 border-t border-line pt-4">
        <h3 className="flex items-center gap-2 font-semibold"><Scale size={17} />{t('Balança', 'Scale')}</h3>
        <p className="text-sm text-muted">{t('Configure apenas etiquetas EAN-13 compostas por prefixo, SKU, peso em gramas e dígito verificador, nessa ordem.', 'Configure only EAN-13 labels containing prefix, SKU, weight in grams and check digit, in that order.')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('Prefixo (20 a 29)', 'Prefix (20 to 29)')}>
            <input className={inputCls} inputMode="numeric" maxLength={2} value={prefix} onChange={e => { setPrefix(e.target.value); setMessage('') }} />
          </Field>
          <Field label={t('Dígitos do SKU', 'SKU digits')}>
            <select className={inputCls} value={skuLength} onChange={e => { setSkuLength(Number(e.target.value)); setMessage('') }}>
              {[3, 4, 5, 6, 7].map(length => <option key={length} value={length}>{length}</option>)}
            </select>
          </Field>
        </div>
        <Button small variant="ghost" disabled={!isWeightLabelFormat(format)} onClick={save}>{t('Salvar formato', 'Save format')}</Button>
        {message && <p role="status" className="text-sm text-muted">{message}</p>}
      </section>
      <section className="space-y-3 border-t border-line pt-4">
        <h3 className="font-semibold">{t('Balança serial', 'Serial scale')}</h3>
        <p className="text-sm text-muted">{t(
          'Perfil de texto contínuo, 8N1. A balança deve enviar linhas estáveis como ST,0.350 kg ou ST,350 g, terminadas por CR ou LF.',
          'Continuous text profile, 8N1. The scale must send stable lines such as ST,0.350 kg or ST,350 g, terminated by CR or LF.',
        )}</p>
        <Field label={t('Velocidade da porta (baud)', 'Port speed (baud)')}>
          <select className={inputCls} value={rate} onChange={event => {
            setRate(Number(event.target.value))
            setSerialMessage('')
          }}>
            {SCALE_BAUD_RATES.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button small variant="ghost" onClick={() => setSerialMessage(onBaudRate(rate)
            ? t('Perfil salvo neste navegador.', 'Profile saved in this browser.')
            : t('O navegador bloqueou o salvamento.', 'The browser blocked saving.'))}>
            {t('Salvar perfil serial', 'Save serial profile')}
          </Button>
          {baudRate !== null && <Button small variant="ghost" onClick={() => setSerialMessage(onBaudRate(null)
            ? t('Perfil desativado.', 'Profile disabled.')
            : t('O navegador bloqueou o salvamento.', 'The browser blocked saving.'))}>
            {t('Desativar perfil', 'Disable profile')}
          </Button>}
        </div>
        <SerialScaleCapture key={rate} baudRate={rate} />
        {serialMessage && <p role="status" className="text-sm text-muted">{serialMessage}</p>}
      </section>
    </div>
  </Modal>
}
