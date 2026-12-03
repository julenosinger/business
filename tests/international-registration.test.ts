import { describe, expect, test } from 'bun:test'
import {
  countries,
  countryName,
  changeJurisdiction,
  newRegistration,
  contactRegistration,
  phoneDetails,
  dialCode,
  idTypes,
  cnpjLookupAvailable,
  validRegistration,
} from '../src/lib/registration'
import { docValidForSubmit, maskCnpj } from '../src/lib/documents'
import { findContactDuplicates } from '../src/lib/duplicates'
import { addContactTransition, updateContactTransition } from '../src/lib/save-transitions'
import { lookupCnpj } from '../src/lib/lookup'
import type { AppData, Contact } from '../src/lib/types'

function business(country: string, value = '', type?: string): Contact {
  const registration = newRegistration(country, 'juridica', value)
  if (type) registration.identifiers[0].type = type
  return {
    id: 'old',
    kind: 'customer',
    name: 'Example',
    email: '',
    phone: '',
    wallet: '',
    environment: 'mainnet',
    personType: 'juridica',
    registration,
    doc: value,
  }
}
const address = { country: 'Brazil', street: '', number: '', neighborhood: '', complement: '', state: '', city: '', cep: '' }
const initial = {
  contacts: [],
  accounts: [{ contactId: 'old' }],
  sales: [{ customerId: 'old' }],
  purchases: [{ supplierId: 'old' }],
  settings: { currency: 'USDC' },
} as unknown as AppData

describe('international registration', () => {
  test('all assigned ISO jurisdictions are selectable in both languages independently of calling-code coverage', () => {
    expect(new Set(countries).size).toBe(249)
    for (const code of countries) {
      expect(countryName(code, 'en')).toBeTruthy()
      expect(countryName(code, 'pt')).toBeTruthy()
    }
    expect(countries).toContain('AQ')
    expect(countries).not.toContain('XK')
    expect(countryName('DE', 'en')).toBe('Germany')
    expect(countryName('DE', 'pt')).toBe('Alemanha')
    expect(dialCode('CA')).toBe('+1')
  })
  test('each named jurisdiction offers its identifiers and accepts a registration with no ID', () => {
    const expected: Record<string, string[]> = {
      BR: ['CNPJ'],
      US: ['EIN'],
      GB: ['CRN', 'VAT'],
      PT: ['NIF', 'NIPC'],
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
      AE: ['TRN', 'registration'],
    }
    for (const [country, types] of Object.entries(expected)) {
      for (const type of types) expect(idTypes(country, 'juridica')).toContain(type)
      expect(validRegistration(newRegistration(country, 'juridica'), 'juridica')).toBe(true)
    }
    expect(idTypes('AR', 'fisica')).toContain('CUIL')
    expect(idTypes('BR', 'fisica')).toEqual(['CPF'])
    expect(idTypes('GH', 'juridica')).toEqual(['tax', 'registration', 'business'])
  })
  test('Receita Federal alphanumeric example and numeric CNPJ both pass, changed check digits fail', async () => {
    expect(maskCnpj('12ABC34501DE35')).toBe('12.ABC.345/01DE-35')
    expect(docValidForSubmit('12.ABC.345/01DE-35', 'juridica')).toBe(true)
    expect(docValidForSubmit('12.ABC.345/01DE-36', 'juridica')).toBe(false)
    expect(cnpjLookupAvailable(business('BR', '12.ABC.345/01DE-35').registration!)).toBe(false)
    expect(cnpjLookupAvailable(business('BR', '11.222.333/0001-81').registration!)).toBe(true)
    expect(cnpjLookupAvailable(business('US', '11222333000181').registration!)).toBe(false)
    await expect(lookupCnpj('A11222333000181')).rejects.toThrow('invalid_cnpj')
  })
  test('store rejects invalid scoped documents or mismatched projections, preserves letters and leading zeros', () => {
    const c = business('US', '01-2345678')
    expect(addContactTransition(initial, { ...c, doc: 'other' }, 'mainnet', 'new').result.ok).toBe(false)
    expect(addContactTransition(initial, business('US', 'invalid'), 'mainnet', 'new').result.ok).toBe(false)
    expect(addContactTransition(initial, business('BR', '11111111111111'), 'mainnet', 'new').result.ok).toBe(false)
    const supplied = business('GB', 'SC000001')
    const written = addContactTransition(initial, supplied, 'mainnet', 'new')
    expect(written.result.ok).toBe(true)
    expect(written.nextState.contacts[0].doc).toBe('SC000001')
    expect(written.nextState.settings).toBe(initial.settings)
  })
  test('deduplication includes additional IDs and respects jurisdiction, kind and ID type', () => {
    const c = business('GB', 'SC000001')
    c.registration!.identifiers.push({ type: 'VAT', value: 'GB 001-002' })
    const find = (candidate: Contact) => findContactDuplicates([c], { ...candidate, internalCode: '' }).exact.length
    expect(find(business('GB', 'GB001002', 'VAT'))).toBe(1)
    expect(find(business('FR', 'GB001002', 'VAT'))).toBe(0)
    expect(find(business('GB', 'GB001002', 'registration'))).toBe(0)
    expect(find({ ...c, kind: 'supplier' })).toBe(0)
    expect(find(business('GB', 'SZ000001'))).toBe(0)
  })
  test('legacy edit uses explicit evidence, writes once, preserves the original ID and every financial reference', () => {
    const legacy: Contact = { ...business('BR', '11.222.333/0001-81'), registration: undefined, address }
    const view = contactRegistration(legacy)
    expect(view.countryCode).toBe('BR')
    expect(contactRegistration({ ...legacy, address: undefined }).countryCode).toBe('')
    expect(contactRegistration({ ...legacy, doc: 'ambiguous' }).countryCode).toBe('')
    const state = { ...initial, contacts: [legacy] }
    const update = updateContactTransition(state, legacy.id, { registration: view }, 'mainnet')
    expect(update.result.ok).toBe(true)
    expect(update.nextState.contacts[0].doc).toBe(legacy.doc)
    expect(update.nextState.contacts[0].id).toBe('old')
    expect(JSON.stringify(update.nextState)).toBe(
      JSON.stringify(
        updateContactTransition(
          update.nextState,
          'old',
          { registration: contactRegistration(update.nextState.contacts[0]) },
          'mainnet',
        ).nextState,
      ),
    )
    for (const key of ['sales', 'purchases', 'accounts', 'settings'] as const) expect(update.nextState[key]).toBe(state[key])
    expect(state.contacts[0].registration).toBeUndefined()
  })
  test('jurisdiction and entity changes preserve typed values, unsupported tax formats stay manual', () => {
    const old = newRegistration('GB', 'juridica', '00-α/9')
    const next = changeJurisdiction(old, 'GH', 'juridica')
    expect(next.identifiers[0].value).toBe(old.identifiers[0].value)
    expect(validRegistration(next, 'juridica')).toBe(true)
    expect(old.countryCode).toBe('GB')
    expect(validRegistration({ ...next, countryCode: 'ZZ' }, 'juridica')).toBe(false)
  })
  test('national and international telephone numbers normalize separately from the original', () => {
    expect(phoneDetails('020 7946 0958', 'GB').e164).toBe('+442079460958')
    expect(phoneDetails('+44 20 7946 0958', 'BR').e164).toBe('+442079460958')
    expect(phoneDetails('x', 'GB').valid).toBe(false)
    expect(phoneDetails('', 'AE').valid).toBe(true)
    expect(phoneDetails('123 4567', '').e164).toBeUndefined()
  })
})
