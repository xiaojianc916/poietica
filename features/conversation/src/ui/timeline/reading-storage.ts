import { Storage, signal } from 'nsh'
import { allReadings, type ListReadingPosition, mergeReadings, type RememberedReading } from './reading-position'

const STORAGE_KEY = 'conversation.readingPositions'
const WRITE_DELAY_MS = 120

export const readingsHydrated = signal(false)

let started = false
let writePending = false

export function startReadingStorage(): void {
  if (started) return
  started = true
  void Storage.getItem(STORAGE_KEY)
    .then((raw) => {
      if (raw !== null && raw !== '') mergeReadings(parseReadings(raw))
    })
    .catch(() => undefined)
    .finally(() => readingsHydrated.set(true))
}

export function persistReadings(): void {
  if (writePending) return
  writePending = true
  setTimeout(() => {
    writePending = false
    const payload = JSON.stringify(Object.fromEntries(allReadings()))
    void Storage.setItem(STORAGE_KEY, payload).catch(() => undefined)
  }, WRITE_DELAY_MS)
}

function parseReadings(raw: string): readonly (readonly [string, RememberedReading])[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const out: (readonly [string, RememberedReading])[] = []
  for (const key of Object.keys(parsed)) {
    const reading = readingOfJSON(Reflect.get(parsed, key))
    if (reading !== null) out.push([key, reading] as const)
  }
  return out
}

function readingOfJSON(value: unknown): RememberedReading | null {
  if (value === null || typeof value !== 'object') return null
  const atEnd = Reflect.get(value, 'atEnd')
  if (typeof atEnd !== 'boolean') return null
  const position = positionOfJSON(Reflect.get(value, 'position'))
  if (position === undefined) return null
  const rawAnchor = Reflect.get(value, 'anchor')
  return {
    atEnd,
    position,
    anchor: typeof rawAnchor === 'string' ? rawAnchor : null,
  }
}

function positionOfJSON(value: unknown): ListReadingPosition | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') return undefined
  const index = Reflect.get(value, 'index')
  const offset = Reflect.get(value, 'offset')
  if (typeof index !== 'number' || !Number.isFinite(index)) return undefined
  if (typeof offset !== 'number' || !Number.isFinite(offset)) return undefined
  return { index, offset }
}
