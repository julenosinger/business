import { useLayoutEffect, useRef, useState } from 'react'
import { useErpView } from './ErpSession'
import { Button } from './ui'
import { readPreservationHead } from '@/lib/erp-persistence'
import { pendingSubmissions } from '@/lib/gateway-submission'
import { preparePreservation } from '@/lib/preservation'
import { t } from '@/lib/i18n'
import type { AppData } from '@/lib/types'

export function PreservationPanel({ data }: { data: AppData }) {
  const view = useErpView()
  const [copy, setCopy] = useState<Awaited<ReturnType<typeof preparePreservation>>>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [source, setSource] = useState({ data, view })
  const active = useRef<AbortController | null>(null)
  // A link to this section only scrolls. Never read or download a copy on navigation.
  useLayoutEffect(() => {
    if (location.hash !== '#backup') return
    const frame = requestAnimationFrame(() => document.getElementById('backup')?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [])
  useLayoutEffect(() => {
    const controller = new AbortController()
    active.current = controller
    return () => controller.abort()
  }, [data, view])
  if (source.data !== data || source.view !== view) {
    setSource({ data, view })
    setCopy(undefined)
    setConfirmed(false)
    setNotice('')
    setBusy(false)
  }
  async function run(download: boolean) {
    if (busy || (download && (!confirmed || !copy))) return
    const current = active.current
    if (!current || current.signal.aborted) return
    setBusy(true)
    setNotice('')
    try {
      if (!download) {
        setConfirmed(false)
        setCopy(undefined)
        const next = await preparePreservation(data, {
          origin: location.origin,
          read: readPreservationHead,
          pending: pendingSubmissions,
        })
        if (!current.signal.aborted) setCopy(next)
      } else if (copy) {
        await copy.verifyHead()
        if (current.signal.aborted) return
        const url = URL.createObjectURL(new Blob([copy.file], { type: 'application/json' }))
        try {
          const link = document.createElement('a')
          link.href = url
          link.download = 'estockmerge-' + copy.digest.slice(0, 20) + '.json'
          link.click()
          setNotice(
            t(
              'Download solicitado. Confira o SHA-256 do arquivo no destino.',
              'Download requested. Check the file SHA-256 at the destination.',
            ),
          )
          setConfirmed(false)
        } finally {
          URL.revokeObjectURL(url)
        }
      }
    } catch {
      if (current.signal.aborted) return
      setCopy(undefined)
      setConfirmed(false)
      setNotice(
        t(
          'Cópia interrompida. Verifique a empresa local, os registros e as alterações em outras abas. Nenhum arquivo foi validado.',
          'Copy stopped. Check the local company, records and changes in other tabs. No file was validated.',
        ),
      )
    } finally {
      if (!current.signal.aborted) setBusy(false)
    }
  }
  return (
    <section
      id="backup"
      className="mt-5 space-y-3 border-t border-line pt-4 text-sm"
      aria-label={t('Preservação local', 'Local preservation')}
    >
      <h3 className="font-semibold">{t('Cópia para conferência', 'Verification copy')}</h3>
      <p className="text-muted">
        {t('Empresa local neste navegador', 'Local company in this browser')} · {data.settings.company}
      </p>
      <p className="text-muted">
        {t(
          'Pause as operações em todas as abas. Inclui o ERP local e comprovantes pendentes desta empresa. Não inclui conversas, anexos externos, sessões, outras empresas ou bancos do servidor.',
          'Pause work in every tab. Includes local ERP data and pending receipts for this company. Excludes chats, external attachments, sessions, other companies and server databases.',
        )}
      </p>
      <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(false)}>
        {busy ? t('Conferindo…', 'Checking…') : t('Conferir sem alterar', 'Check without changes')}
      </Button>
      {copy && (
        <>
          <details>
            <summary className="cursor-pointer">
              {t('Coleções da revisão', 'Collections at revision')} {copy.manifest.revision}
            </summary>
            <dl className="mt-2 space-y-1 text-xs">
              {copy.manifest.rows.map((row) => (
                <div className="flex justify-between gap-2" key={row.path}>
                  <dt className="break-all">{row.path}</dt>
                  <dd>{row.count ?? t('Não registrado', 'Not recorded')}</dd>
                </div>
              ))}
            </dl>
          </details>
          {copy.manifest.rows.some((row) => row.count === null) && (
            <p>
              {t(
                'Há campos opcionais sem registro. Quantidade desconhecida.',
                'Optional fields were not recorded. Their counts are unknown.',
              )}
            </p>
          )}
          <p className="text-muted">
            {t(
              'Anote o SHA-256 à parte. Ele permite conferir os bytes. A origem exige confirmação independente.',
              'Record the SHA-256 separately. It checks the bytes. Verify origin independently.',
            )}
          </p>
          <code className="block break-all text-xs" data-testid="preservation-digest">
            {copy.digest}
          </code>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {t(
              'Sou autorizado a exportar. Configurei o download para um volume cifrado, sem sincronização. O JSON contém dados confidenciais em claro. Não vou enviá-lo nem restaurá-lo sobre os originais.',
              'I am authorized to export. Downloads go to encrypted storage without sync. This JSON contains confidential plaintext. I will keep it offline and never restore it over the originals.',
            )}
          </label>
          <Button type="button" disabled={!confirmed || busy} onClick={() => void run(true)}>
            {t('Salvar cópia local', 'Save local copy')}
          </Button>
        </>
      )}
      <p role="status" className="text-muted">
        {notice}
      </p>
    </section>
  )
}
