import { weightInGrams } from './quantity'

export const SCALE_BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const
const KEY = 'gbos:pos-serial-scale'

export function loadScaleBaudRate(): number | null {
  try {
    const value = Number(localStorage.getItem(KEY))
    return SCALE_BAUD_RATES.some(rate => rate === value) ? value : null
  } catch {
    return null
  }
}

export function saveScaleBaudRate(rate: number | null): boolean {
  try {
    if (rate === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(rate))
    return true
  } catch {
    return false
  }
}

interface ScalePort {
  open(options: { baudRate: number }): Promise<void>
  readonly readable: ReadableStream<Uint8Array> | null
  close(): Promise<void>
}

export function serialScaleApi() {
  return (navigator as Navigator & { serial?: { requestPort(): Promise<ScalePort> } }).serial
}

export function parseStableScaleLine(line: string): number | null {
  const match = /^ST,\s*(\d+(?:[.,]\d{1,3})?)\s*(kg|g)$/i.exec(line.trim())
  if (!match) return null
  const value = Number(match[1].replace(',', '.'))
  const kg = match[2].toLowerCase() === 'kg' ? value : value / 1000
  return kg > 0 && weightInGrams(kg) !== null ? kg : null
}

export async function readSerialScale(baudRate: number, signal: AbortSignal): Promise<number | null> {
  const serial = serialScaleApi()
  if (!serial) throw new Error('serial unavailable')
  const port = await serial.requestPort()
  signal.throwIfAborted()
  await port.open({ baudRate })
  try {
    signal.throwIfAborted()
    if (!port.readable) throw new Error('port unreadable')
    const reader = port.readable.getReader()
    const stop = () => { void reader.cancel().catch(() => {}) }
    const timeout = setTimeout(stop, 6000)
    signal.addEventListener('abort', stop, { once: true })
    try {
      const decoder = new TextDecoder()
      let buffer = ''
      let discard = false
      while (!signal.aborted) {
        const chunk = await reader.read()
        if (chunk.done) break
        for (const character of decoder.decode(chunk.value, { stream: true })) {
          if (character === '\n' || character === '\r') {
            const kg = discard ? null : parseStableScaleLine(buffer)
            if (kg !== null) return kg
            buffer = ''
            discard = false
          } else if (buffer.length < 128) buffer += character
          else discard = true
        }
      }
      return null
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', stop)
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  } finally {
    await port.close()
  }
}
