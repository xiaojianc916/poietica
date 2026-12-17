export function localLogDate(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, '0')
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  return `${year}-${month}-${day}`
}

const DAILY_LOG = /-(\d{4})-(\d{2})-(\d{2})\.jsonl$/

export function logDateOfName(name: string): string | undefined {
  const match = DAILY_LOG.exec(name)
  if (match === null) return undefined
  const [, year, month, day] = match
  const parsed = new Date(Number(year), Number(month) - 1, Number(day))
  const formatted = localLogDate(parsed)
  return formatted === `${year}-${month}-${day}` ? formatted : undefined
}

export function isDailyLogFile(name: string): boolean {
  return logDateOfName(name) !== undefined
}
