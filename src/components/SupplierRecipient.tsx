import { t } from '@/lib/i18n'
import type { Contact } from '@/lib/types'

export function SupplierRecipient({
  candidates,
  selected,
  choose,
  disabled,
}: {
  candidates: Contact[]
  selected?: string
  choose: (id: string) => void
  disabled?: boolean
}) {
  if (!candidates.length) return null
  return (
    <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-line p-2 text-xs">
      <legend className="px-1 font-medium">
        {t('Carteira de fornecedor identificada', 'Supplier wallet detected')}
      </legend>
      <div className="flex flex-wrap gap-2">
        {candidates.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected === c.id}
            className="rounded border border-line px-2 py-1 aria-pressed:text-accent"
            onClick={() => choose(c.id)}
          >
            {t('Vincular a', 'Link to')} {c.name}
          </button>
        ))}
        <button
          type="button"
          className="rounded border border-line px-2 py-1 aria-pressed:text-accent"
          aria-pressed={!selected}
          onClick={() => choose('')}
        >
          {t('Continuar como avulso', 'Continue as ad hoc supplier')}
        </button>
      </div>
    </fieldset>
  )
}
