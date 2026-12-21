import { useState } from 'react'
import { toast } from 'sonner'
import { uiAction } from '@/lib/ui-action'
import { t } from '@/lib/i18n'
import { validFiles, workBytes } from '@/lib/work-orders'
import type { WorkAttachment } from '@/lib/types'
import { Button, Field, inputCls } from './ui'

// Use the same local, bounded document parser as the Copilot, but keep these bytes with
// the order only. Neither the chat thread nor an external document store receives a copy.
export async function attachWorkFile(file: File): Promise<WorkAttachment> {
  const { extract } = await import('@/lib/enterprise/documents')
  const { id, name, size } = await extract(file)
  const bytes = new Uint8Array(await file.arrayBuffer())
  let content = ''
  for (let i = 0; i < bytes.length; i += 12288) content += btoa(String.fromCharCode(...bytes.subarray(i, i + 12288)))
  return { id, name, size, content }
}

export async function verifiedFile(file: WorkAttachment) {
  if (!validFiles([file])) throw Error('invalid_document')
  const bytes = Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))
  const { sha } = await import('@/lib/enterprise/actions')
  if (bytes.length !== file.size || (await sha(bytes)) !== file.id) throw Error('document_changed')
  return new Blob([bytes], { type: 'application/octet-stream' })
}

export function WorkFiles({
  files,
  change,
  loading,
}: {
  files: WorkAttachment[]
  change?: (next: WorkAttachment[]) => void
  loading?: (value: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  return (
    <div className="space-y-2">
      {change && (
        <Field
          label={t('Anexos locais', 'Local attachments')}
          hint={t(
            'Até 5 arquivos, 2 MB no total. Guardados com a ordem neste navegador.',
            'Up to 5 files, 2 MB total. Saved with this order in this browser.',
          )}
        >
          <input
            type="file"
            className={inputCls}
            accept=".pdf,.txt,.docx,.csv,.xlsx"
            multiple
            disabled={busy}
            onChange={uiAction(async (e) => {
              const picked = Array.from(e.currentTarget.files ?? [])
              e.currentTarget.value = ''
              setBusy(true)
              loading?.(true)
              setError(false)
              try {
                if (
                  picked.length + files.length > 5 ||
                  [...picked, ...files].reduce((s, f) => s + f.size, 0) > workBytes
                )
                  throw Error('limit')
                const next = [...files]
                for (const file of picked) next.push(await attachWorkFile(file))
                if (!validFiles(next)) throw Error('duplicate')
                change(next)
              } catch {
                setError(true)
              } finally {
                setBusy(false)
                loading?.(false)
              }
            })}
          />
        </Field>
      )}
      {busy && <p role="status">{t('Verificando documentos…', 'Checking documents…')}</p>}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {t(
            'Anexo inválido, repetido ou acima do limite. A seleção não foi incluída.',
            'Invalid, duplicate or oversized attachment. Selection was not added.',
          )}
        </p>
      )}
      {files.map((file) => (
        <div className="flex items-center gap-2" key={file.id}>
          <button
            type="button"
            className="break-all text-left text-sm text-sky underline"
            onClick={uiAction(async () => {
              try {
                const link = document.createElement('a')
                link.href = URL.createObjectURL(await verifiedFile(file))
                link.download = file.name.replace(/[\\/]/g, '_')
                link.click()
                setTimeout(() => URL.revokeObjectURL(link.href), 10000)
              } catch {
                toast.error(t('Não foi possível verificar o anexo.', 'Could not verify attachment.'))
              }
            })}
          >
            {file.name}
          </button>
          {change && (
            <Button
              type="button"
              small
              variant="ghost"
              disabled={busy}
              onClick={() => change(files.filter((f) => f.id !== file.id))}
            >
              {t('Remover', 'Remove')}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}
