/**
 * 日志文件的日期口径：**本机本地日历日**，不是 UTC。正时区在本地凌晨启动时，UTC 还在前一天；
 * 按 UTC 命名会把当天的日志写进昨天的文件，排障时误判成「日志缺失」。
 */
export function localLogDate(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, '0')
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  return `${year}-${month}-${day}`
}

const DAILY_LOG = /-(\d{4})-(\d{2})-(\d{2})\.jsonl$/

/** 文件名末尾的本地日期；不是 `*-YYYY-MM-DD.jsonl` 或日期不合法时返回 undefined。 */
export function logDateOfName(name: string): string | undefined {
  const match = DAILY_LOG.exec(name)
  if (match === null) return undefined
  const [, year, month, day] = match
  const parsed = new Date(Number(year), Number(month) - 1, Number(day))
  const formatted = localLogDate(parsed)
  return formatted === `${year}-${month}-${day}` ? formatted : undefined
}

/** 是否是日志清理认得的按天文件（只认日期在文件名末尾的 JSONL）。 */
export function isDailyLogFile(name: string): boolean {
  return logDateOfName(name) !== undefined
}
