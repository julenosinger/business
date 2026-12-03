/// <reference lib="es2021.intl" />
import codes from 'i18n-iso-countries/codes.json'
import { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js/min'
import { isValidCnpj, isValidCpf } from './documents'
import type { Contact, ContactAddress, PersonType } from './types'

export interface Identifier {
  type: string
  value: string
}
export interface Registration {
  version: 1
  countryCode: string
  identifiers: Identifier[]
}

export interface CompanyIdentity extends Registration {
  phone?: string
  phoneE164?: string
  address?: ContactAddress
}
export const blankAddress: ContactAddress = {
  cep: '',
  street: '',
  number: '',
  complement: '',
  neighborhood: '',
  city: '',
  state: '',
  country: '',
}

// XK is a user-assigned code included by the upstream package.
export const countries = codes.map(([alpha2]) => alpha2).filter((code) => code !== 'XK')
const names = { en: new Intl.DisplayNames(['en'], { type: 'region' }), pt: new Intl.DisplayNames(['pt'], { type: 'region' }) }
export const countryName = (code: string, lang: 'pt' | 'en') => (countries.includes(code) ? names[lang].of(code) || code : '')
const regionCodes = new Map<string, string>()
for (const code of countries) {
  for (const name of [code, countryName(code, 'pt'), countryName(code, 'en')]) regionCodes.set(name.toLowerCase(), code)
}
export function countryFromAddress(value = ''): string {
  return regionCodes.get(value.trim().toLowerCase()) ?? ''
}

const companyTypes: Record<string, string[]> = {
  BR: ['CNPJ'],
  US: ['EIN'],
  GB: ['CRN', 'VAT', 'UTR'],
  PT: ['NIPC', 'NIF'],
  DE: ['Steuernummer', 'VAT'],
  FR: ['SIREN', 'SIRET', 'VAT'],
  ES: ['NIF', 'VAT'],
  CA: ['BN'],
  MX: ['RFC'],
  AR: ['CUIT'],
  CL: ['RUT'],
  CO: ['NIT'],
  IN: ['PAN', 'GSTIN'],
  AU: ['ABN', 'ACN'],
  JP: ['Corporate Number'],
  SG: ['UEN'],
  AE: ['TRN'],
}
const individualTypes: Record<string, string[]> = {
  BR: ['CPF'],
  US: ['EIN'],
  GB: ['UTR', 'VAT'],
  PT: ['NIF'],
  DE: ['Steuernummer', 'VAT'],
  FR: ['SIREN', 'SIRET', 'VAT'],
  ES: ['NIF', 'VAT'],
  CA: ['BN'],
  MX: ['RFC'],
  AR: ['CUIT', 'CUIL'],
  CL: ['RUT'],
  CO: ['NIT'],
  IN: ['PAN', 'GSTIN'],
  AU: ['ABN'],
  AE: ['TRN'],
}
export function idTypes(country: string, person: PersonType): string[] {
  const known = (person === 'juridica' ? companyTypes : individualTypes)[country] ?? []
  return country === 'BR' ? known : [...known, 'tax', 'registration', 'business']
}
export function newRegistration(country: string, person: PersonType, value = ''): Registration {
  return { version: 1, countryCode: country, identifiers: [{ type: idTypes(country, person)[0], value }] }
}

type ContactIdentity = Pick<Contact, 'doc' | 'registration' | 'address' | 'personType'>
export function contactRegistration(contact: ContactIdentity): Registration {
  if (contact.registration?.version === 1) return contact.registration
  // A mailing address can differ from legal domicile. Infer a BR type only with both pieces of evidence.
  const person = contact.personType ?? 'fisica'
  const br =
    countryFromAddress(contact.address?.country) === 'BR' &&
    (person === 'juridica' ? isValidCnpj(contact.doc) : isValidCpf(contact.doc))
  return newRegistration(br ? 'BR' : '', person, contact.doc)
}
export function changeJurisdiction(reg: Registration, country: string, person: PersonType): Registration {
  const types = idTypes(country, person)
  const used = new Set<string>()
  return {
    ...reg,
    countryCode: country,
    identifiers: reg.identifiers.map((id) => {
      const type =
        id.value && reg.countryCode === country && types.includes(id.type)
          ? id.type
          : (types.find((t) => !used.has(t)) ?? types[0])
      used.add(type)
      return { type, value: id.value }
    }),
  }
}

const formats: Record<string, RegExp> = {
  EIN: /^\d{2}-?\d{7}$/,
  BN: /^\d{9}$/,
  'Corporate Number': /^\d{13}$/,
  SIREN: /^\d{9}$/,
  SIRET: /^\d{14}$/,
  ABN: /^\d{11}$/,
  ACN: /^\d{9}$/,
}
export function idValid(country: string, id: Identifier): boolean {
  const value = id.value.trim()
  if (!value) return true
  if (country === 'BR') return id.type === 'CPF' ? isValidCpf(value) : id.type === 'CNPJ' && isValidCnpj(value)
  const rule = formats[id.type]
  return rule ? rule.test(value.replace(/[\s.]/g, '')) : true
}
export function validRegistration(reg: Registration, person: PersonType): boolean {
  if (reg.version !== 1 || (reg.countryCode !== '' && !countries.includes(reg.countryCode))) return false
  const types = idTypes(reg.countryCode, person)
  return (
    reg.identifiers.length > 0 &&
    reg.identifiers.every((id) => types.includes(id.type) && idValid(reg.countryCode, id)) &&
    new Set(reg.identifiers.map((id) => id.type)).size === reg.identifiers.length
  )
}

export function identifierKeys(contact: ContactIdentity): string[] {
  const reg = contactRegistration(contact)
  return reg.identifiers
    .filter((id) => id.value.trim())
    .map((id) => {
      // Opaque manual IDs may contain significant punctuation.
      const known = reg.countryCode && !['tax', 'registration', 'business'].includes(id.type)
      const numericLegacy = !reg.countryCode && /^[\d./\s-]+$/.test(id.value)
      const value = known || numericLegacy ? id.value.replace(/[./\s-]/g, '').toUpperCase() : id.value.trim()
      return JSON.stringify([reg.countryCode, id.type, value])
    })
}

export function cnpjLookupAvailable(reg: Registration): boolean {
  const id = reg.identifiers[0]
  return reg.countryCode === 'BR' && id?.type === 'CNPJ' && /^[\d./-]+$/.test(id.value) && isValidCnpj(id.value)
}
// Postal and subdivision fields stay optional, including for territories.
export const postalExamples: Readonly<Record<string, string>> = {
  BR: '00000-000',
  US: '12345-6789',
  GB: 'SW1A 1AA',
  CA: 'K1A 0B1',
  PT: '1000-001',
  FR: '75001',
  DE: '10115',
  ES: '28001',
  JP: '100-0001',
  AU: '2000',
  IN: '110001',
}
export const dialCode = (country: string) => (isSupportedCountry(country) ? '+' + getCountryCallingCode(country) : '')
export function phoneDetails(raw: string, country: string) {
  if (!raw.trim()) return { valid: true }
  const phone = parsePhoneNumberFromString(raw, {
    defaultCountry: isSupportedCountry(country) ? country : undefined,
    extract: false,
  })
  if (phone?.isPossible()) return { valid: true, e164: phone.number, display: phone.formatInternational() }
  // No numbering plan selected: retain plausible national numbers for manual entry.
  return { valid: !dialCode(country) && !raw.trim().startsWith('+') && /^[()\d .-]+$/.test(raw) && /\d/.test(raw) }
}
