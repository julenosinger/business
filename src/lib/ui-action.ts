import { toast } from 'sonner'
import { t } from './i18n'

/** React does not await event handlers. Terminate the command at this UI boundary. */
export function uiAction<A extends unknown[]>(command: (...args: A) => Promise<unknown>) {
  return (...args: A): void => {
    void command(...args).catch(() => {
      toast.error(
        t(
          'Operação interrompida. Confira o histórico antes de tentar novamente.',
          'Operation interrupted. Check the history before retrying.',
        ),
      )
    })
  }
}
