import { ConnectKitButton } from 'connectkit'
import { Button } from './ui'
import { t } from '@/lib/i18n'

export function PayrollFundingWarning({ expected, connected }: { expected: string | null; connected?: string }) {
  return (
    <div role="alert" className="space-y-1 rounded-xl bg-warn/10 p-3 text-sm text-warn">
      <p>{expected
        ? t('Conecte o depositante institucional desta empresa para pagar a folha.', 'Connect this company’s institutional depositor to pay payroll.')
        : t('Configure o depositante institucional da empresa em Configurações para pagar a folha.', 'Set the company’s institutional depositor in Settings to pay payroll.')}</p>
      <p className="break-all">{t('Esperada', 'Expected')} · {expected ?? t('Não configurada', 'Not configured')}</p>
      <p className="break-all">{t('Conectada', 'Connected')} · {connected ?? t('Desconectada', 'Disconnected')}</p>
      <ConnectKitButton.Custom>{({ show }) =>
        <Button variant="ghost" onClick={() => show?.()}>{t('Trocar ou reconectar carteira', 'Switch or reconnect wallet')}</Button>
      }</ConnectKitButton.Custom>
    </div>
  )
}
