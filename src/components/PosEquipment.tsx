import { Printer, Scale } from 'lucide-react'
import { PillTabs } from '@/components/ds/PillTabs'
import { Button, Modal } from '@/components/ui'
import { openNote, printTestNote } from '@/lib/note'
import { RECEIPT_PAPERS, type ReceiptPaper } from '@/lib/pos-equipment'
import { t } from '@/lib/i18n'

export function paperLabel(paper: ReceiptPaper): string {
  return paper === 'a4' ? 'A4' : paper + ' mm'
}

export function PosEquipment({ paper, onPaper, onClose }: {
  paper: ReceiptPaper
  onPaper: (paper: ReceiptPaper) => void
  onClose: () => void
}) {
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
        <p className="text-sm text-muted">{t('A conexão e a leitura de etiquetas serão habilitadas na etapa de pesagem.', 'Scale connection and label scanning will be available in the weighing phase.')}</p>
      </section>
    </div>
  </Modal>
}
