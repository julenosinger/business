import { useMemo, useState, type ReactNode } from 'react'
import { Button, Field, inputCls } from './ui'
import { maskCnpj, maskCpf } from '@/lib/documents'
import { getLang, t } from '@/lib/i18n'
import {
  changeJurisdiction,
  countries,
  countryName,
  dialCode,
  idTypes,
  idValid,
  newRegistration,
  phoneDetails,
  validRegistration,
  type Registration,
} from '@/lib/registration'
import type { PersonType } from '@/lib/types'

export function idLabel(type: string): string {
  switch (type) {
    case 'tax':
      return t('Identificação fiscal', 'Tax ID')
    case 'registration':
      return t('Número de registro', 'Registration number')
    case 'business':
      return t('Identificador empresarial', 'Business ID')
    case 'CRN':
      return t('Registro empresarial (CRN)', 'Company registration number (CRN)')
    case 'Corporate Number':
      return t('Número corporativo', 'Corporate Number')
    case 'Steuernummer':
      return t('Número fiscal (Steuernummer)', 'Tax number (Steuernummer)')
    case 'VAT':
      return t('Identificação de IVA', 'VAT number')
    default:
      return type
  }
}
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
export function CountryField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [query, search] = useState('')
  const lang = getLang()
  const list = useMemo(
    () =>
      countries
        .map((code) => ({ code, name: countryName(code, lang), dial: dialCode(code) }))
        .sort((a, b) => a.name.localeCompare(b.name, lang)),
    [lang],
  )
  const visible = list.filter(
    (row) => row.code === value || fold(row.code + ' ' + row.name + ' ' + row.dial).includes(fold(query.trim())),
  )
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <Field label={t('Buscar país', 'Search country')}>
        <input
          type="search"
          className={inputCls}
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={t('Nome, ISO ou DDI', 'Name, ISO or calling code')}
        />
      </Field>
      <Field label={t('Jurisdição', 'Jurisdiction')}>
        <select
          aria-label={t('Jurisdição', 'Jurisdiction')}
          className={inputCls + ' min-w-0'}
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            search('')
          }}
        >
          <option value="">{t('Não informada', 'Unspecified')}</option>
          {visible.map((row) => (
            <option key={row.code} value={row.code}>
              {row.name} ({row.code}) {row.dial}
            </option>
          ))}
        </select>
      </Field>
    </div>
  )
}
export function IdentifierFields({
  reg,
  person,
  onChange,
  lookup,
}: {
  reg: Registration
  person: PersonType
  onChange: (reg: Registration) => void
  lookup?: ReactNode
}) {
  const types = idTypes(reg.countryCode, person)
  const update = (i: number, key: 'type' | 'value', value: string) =>
    onChange({ ...reg, identifiers: reg.identifiers.map((id, index) => (i === index ? { ...id, [key]: value } : id)) })
  const unused = types.filter((type) => !reg.identifiers.some((id) => id.type === type))
  return (
    <div className="space-y-3">
      {reg.identifiers.map((id, i) => (
        <div key={i} className="space-y-2">
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <Field label={t('Tipo de identificação', 'Identification type')}>
              <select
                aria-label={t('Tipo de identificação', 'Identification type')}
                data-id-type=""
                className={inputCls}
                value={id.type}
                onChange={(e) => update(i, 'type', e.target.value)}
              >
                {types
                  .filter((type) => type === id.type || unused.includes(type))
                  .map((type) => (
                    <option key={type} value={type}>
                      {idLabel(type)}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={idLabel(id.type)}>
              <input
                data-registration-id=""
                className={inputCls}
                value={id.value}
                onChange={(e) => update(i, 'value', e.target.value)}
                aria-invalid={!idValid(reg.countryCode, id)}
                placeholder={
                  id.type === 'CPF' ? '000.000.000-00' : id.type === 'CNPJ' ? '00.000.000/0000-00' : t('Opcional', 'Optional')
                }
              />
            </Field>
          </div>
          {reg.countryCode === 'BR' && id.value && idValid('BR', id) && (
            <p className="text-xs text-subtle">{id.type === 'CNPJ' ? maskCnpj(id.value) : maskCpf(id.value)}</p>
          )}
          {!idValid(reg.countryCode, id) && (
            <p role="alert" className="text-xs text-bad">
              {t('Confira o formato e os dígitos de', 'Check the format and digits of')} {idLabel(id.type)}.
            </p>
          )}
          {i === 0 && lookup}
          {i > 0 && (
            <Button
              small
              type="button"
              variant="ghost"
              onClick={() => onChange({ ...reg, identifiers: reg.identifiers.filter((_, index) => index !== i) })}
            >
              {t('Remover identificador', 'Remove identifier')}
            </Button>
          )}
        </div>
      ))}
      {unused.length > 0 && (
        <Button
          small
          type="button"
          variant="ghost"
          onClick={() => onChange({ ...reg, identifiers: [...reg.identifiers, { type: unused[0], value: '' }] })}
        >
          {t('Adicionar identificador', 'Add identifier')}
        </Button>
      )}
    </div>
  )
}
export function PhoneField({
  country,
  value,
  onChange,
  label,
  unchanged,
}: {
  country: string
  value: string
  onChange: (value: string) => void
  label: string
  unchanged?: boolean
}) {
  const phone = phoneDetails(value, country)
  return (
    <Field label={label}>
      <input
        type="tel"
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={dialCode(country) || '+…'}
        aria-invalid={!phone.valid && !unchanged}
      />
      {phone.display && <span className="text-xs text-subtle">{phone.display}</span>}
      {!phone.valid && !unchanged && (
        <span role="alert" className="text-xs text-bad">
          {t('Confira o número e o código internacional.', 'Check the number and international calling code.')}
        </span>
      )}
    </Field>
  )
}
export function CompanyRegistration({ value, save }: { value?: Registration; save: (reg: Registration) => void }) {
  const [draft, setDraft] = useState<Registration | null>(null)
  const reg = draft ?? value ?? newRegistration('', 'juridica')
  return (
    <div className="space-y-3 rounded-xl border border-line p-3">
      <CountryField value={reg.countryCode} onChange={(code) => setDraft(changeJurisdiction(reg, code, 'juridica'))} />
      <IdentifierFields reg={reg} person="juridica" onChange={setDraft} />
      {draft && (
        <div className="flex flex-wrap gap-2">
          <Button
            small
            disabled={!validRegistration(reg, 'juridica')}
            onClick={() => {
              save(reg)
              setDraft(null)
            }}
          >
            {t('Salvar identificação', 'Save registration')}
          </Button>
          <Button small variant="ghost" onClick={() => setDraft(null)}>
            {t('Cancelar', 'Cancel')}
          </Button>
        </div>
      )}
    </div>
  )
}
