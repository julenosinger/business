// Civil dates belong to the company. Technical timestamps remain UTC instants.
export const deviceTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
let activeZone = deviceTimeZone()
const formats = new Map<string, Intl.DateTimeFormat>()

function formatter(zone: string): Intl.DateTimeFormat {
  let cached = formats.get(zone)
  if (!cached) {
    cached = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    formats.set(zone, cached)
  }
  return cached
}

export function validTimeZone(zone: string): boolean {
  try { formatter(zone); return !!zone } catch { return false }
}

export function setBusinessZone(zone?: string): void {
  activeZone = zone && validTimeZone(zone) ? zone : deviceTimeZone()
}

export function businessDate(value: string | Date = new Date(), zone = activeZone): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return ''
  const pieces = formatter(validTimeZone(zone) ? zone : deviceTimeZone()).formatToParts(instant)
  const part = (type: string) => pieces.find((p) => p.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
