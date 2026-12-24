export interface ListReadingPosition {
  readonly index: number
  readonly offset: number
}

export interface RememberedReading {
  readonly atEnd: boolean
  readonly position: ListReadingPosition | null
  readonly anchor: string | null
}

export interface ReadingPlan {
  readonly atEnd: boolean
  readonly index: number
  readonly offset: number
}

const readings = new Map<string, RememberedReading>()

export function readingKeyOf(threadId: string, agentId: string): string {
  return `${threadId}\u0000${agentId}`
}

export function readingOf(key: string): RememberedReading | null {
  return readings.get(key) ?? null
}

function sameReading(left: RememberedReading, right: RememberedReading): boolean {
  return (
    left.atEnd === right.atEnd &&
    left.anchor === right.anchor &&
    left.position?.index === right.position?.index &&
    left.position?.offset === right.position?.offset
  )
}

export function rememberReading(key: string, reading: RememberedReading): boolean {
  const previous = readings.get(key)
  if (previous !== undefined && sameReading(previous, reading)) return false
  readings.set(key, reading)
  return true
}

export function allReadings(): readonly (readonly [string, RememberedReading])[] {
  return [...readings.entries()]
}

export function mergeReadings(entries: readonly (readonly [string, RememberedReading])[]): void {
  for (const [key, reading] of entries) {
    if (!readings.has(key)) readings.set(key, reading)
  }
}

export function readingPlanOf(
  reading: RememberedReading | null,
  rows: readonly { readonly key: string }[],
): ReadingPlan {
  if (reading === null || reading.atEnd || reading.position === null) return { atEnd: true, index: 0, offset: 0 }
  const anchored = reading.anchor === null ? -1 : rows.findIndex((row) => row.key === reading.anchor)
  if (anchored >= 0) return { atEnd: false, index: anchored, offset: reading.position.offset }
  if (rows.length === 0 || reading.position.index >= rows.length) return { atEnd: false, index: 0, offset: 0 }
  return { atEnd: false, index: Math.max(0, reading.position.index), offset: reading.position.offset }
}
