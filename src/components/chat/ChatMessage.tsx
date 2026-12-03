import { useState } from 'react'
import { Copy } from 'lucide-react'
import { validReport, validInput } from '@/lib/business-tools'
import { ResultView } from './BusinessToolsPanel'
import { Markdown } from './Markdown'
import { clsx } from 'clsx'
import { Bot, Loader2, RefreshCw, User } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { ChatMessage as Msg } from '@/lib/chat'

/** Mensagem do chat. `system` é um aviso do app (ex.: indisponibilidade), não uma resposta de IA. */
export function ChatMessage({ message, onRetry, now }: { message: Msg; onRetry?: () => void; now?: number }) {
  const [copied, setCopied] = useState(false)
  const isUser = message.role === 'user'
  const isSystem = message.role === 'system'
  const responding = message.status === 'responding'
  const isFailure = message.status === 'error' || message.status === 'unavailable' || message.status === 'cancelled'

  return (
    <div className={clsx('flex w-full min-w-0 gap-3', isUser ? 'justify-end' : 'justify-start')}>
      {!isUser ? (
        <span
          className={clsx(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            isSystem || isFailure ? 'bg-warn/15 text-warn' : 'bg-violet/15 text-violet',
          )}
        >
          <Bot size={16} />
        </span>
      ) : null}
      <div className="flex min-w-0 max-w-[85%] flex-col gap-1.5 sm:max-w-[75%]">
        <div
          className={clsx(
            'min-w-0 whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm text-pretty [overflow-wrap:anywhere]',
            isUser
              ? 'rounded-br-md bg-accent text-accent-ink'
              : isSystem || isFailure
                ? 'rounded-bl-md border border-warn/30 bg-warn/10 text-warn'
                : 'rounded-bl-md border border-line bg-fill/5 text-ink',
          )}
        >
          {responding && message.text ? message.text : responding ? (
            <span className="flex items-center gap-2 text-subtle">
              <Loader2 size={14} className="animate-spin" />
              {t('Pensando…', 'Thinking…')}
            </span>
          ) : message.role === 'assistant' && message.status === 'done' ? (
            <Markdown text={message.text} />
          ) : (
            message.text
          )}
        </div>
        {message.status==='done' && message.receipt?.provider==='june' && <div className="min-w-0 break-words text-xs text-muted">
          June · {message.receipt.model} · {message.receipt.id}
          {message.receipt.verifiedReport && validInput(message.receipt.verifiedReport.input) && validReport(message.receipt.verifiedReport,message.receipt.verifiedReport.input,'server_verified') && <details><summary>{t('Evidências consultadas no servidor','Evidence read from server')}</summary><ResultView r={message.receipt.verifiedReport} now={now??Date.parse(message.at)}/></details>}
          {message.report && validInput(message.report.input) && validReport(message.report,message.report.input,'browser_snapshot') && <details className="mt-2"><summary>{t('Fontes e evidências do navegador','Browser sources and evidence')}</summary><ResultView r={message.report} now={now??Date.parse(message.at)}/></details>}
        </div>}
        {message.role === 'assistant' && message.status === 'done' && (
          <button
            className="flex items-center gap-1 text-xs text-muted"
            onClick={() =>
              void navigator.clipboard
                .writeText(message.text)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }
          >
            <Copy size={12} />
            {copied ? t('Copiado', 'Copied') : t('Copiar', 'Copy')}
          </button>
        )}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-accent hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <RefreshCw size={12} /> {t('Tentar novamente', 'Try again')}
          </button>
        ) : null}
      </div>
      {isUser ? (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
          <User size={16} />
        </span>
      ) : null}
    </div>
  )
}
