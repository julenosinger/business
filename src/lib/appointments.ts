import { isValidIso } from './dates'
import type { AppointmentInput } from './types'

/** Horários civis da empresa. UTC é usado apenas como escala para comparar intervalos. */
export function appointmentTime({ startsAt, durationMinutes }: Pick<AppointmentInput, 'startsAt' | 'durationMinutes'>) {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(startsAt) ||
      !isValidIso(startsAt.slice(0, 10)) || !Number.isSafeInteger(durationMinutes) ||
      durationMinutes < 1 || durationMinutes > 1440) return null
  const start = Date.parse(startsAt + ':00Z')
  return { start, end: start + durationMinutes * 60_000 }
}
