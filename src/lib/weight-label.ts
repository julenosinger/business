import { gtinCheckDigitValid } from './product'

export interface WeightLabelFormat {
  prefix: string
  skuLength: number
}

const KEY = 'gbos:pos-weight-label'

export function isWeightLabelFormat(value: unknown): value is WeightLabelFormat {
  if (!value || typeof value !== 'object') return false
  const format = value as Partial<WeightLabelFormat>
  return typeof format.prefix === 'string' && /^2\d$/.test(format.prefix) &&
    typeof format.skuLength === 'number' && Number.isInteger(format.skuLength) &&
    format.skuLength >= 3 && format.skuLength <= 7
}

export function loadWeightLabelFormat(): WeightLabelFormat | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return isWeightLabelFormat(value) ? value : null
  } catch {
    return null
  }
}

export function saveWeightLabelFormat(format: WeightLabelFormat): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(format))
    return true
  } catch {
    return false
  }
}

export function parseWeightLabel(raw: string, format: WeightLabelFormat): { sku: string; kg: number } | null {
  const code = raw.trim()
  if (!/^\d{13}$/.test(code) || !code.startsWith(format.prefix) || !gtinCheckDigitValid(code)) return null
  const skuEnd = 2 + format.skuLength
  const grams = Number(code.slice(skuEnd, -1))
  return grams > 0 ? { sku: code.slice(2, skuEnd), kg: grams / 1000 } : null
}
