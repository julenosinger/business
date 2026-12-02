import { useEffect } from 'react'

/** Keep keyboard navigation inside the active AI dialog and return to its opener on close. */
export function useWorkspaceDialog(open: boolean) {
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    const dialog = () => {
      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
      return dialogs[dialogs.length - 1]
    }
    const controls = () =>
      Array.from(
        dialog()?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]',
        ) ?? [],
      )
    const timer = requestAnimationFrame(() => {
      if (!dialog()?.contains(document.activeElement)) controls()[0]?.focus()
    })
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const items = controls(),
        first = items[0],
        last = items[items.length - 1]
      if (!first || !last) return
      if (
        !dialog()?.contains(document.activeElement) ||
        (e.shiftKey && document.activeElement === first) ||
        (!e.shiftKey && document.activeElement === last)
      ) {
        e.preventDefault()
        const target = e.shiftKey ? last : first
        target.focus()
      }
    }
    document.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(timer)
      document.removeEventListener('keydown', key)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [open])
}
