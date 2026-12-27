const FORMAT = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto', style: 'short' })

const MINUTE_SECONDS = 60
const HOUR_SECONDS = 3_600
const DAY_SECONDS = 86_400
const WEEK_SECONDS = 604_800
const MONTH_SECONDS = 2_592_000
const YEAR_SECONDS = 31_536_000

export function relativeTime(at: number, now: number): string {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return ''
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < MINUTE_SECONDS) return FORMAT.format(-seconds, 'second')
  if (seconds < HOUR_SECONDS) return FORMAT.format(-Math.floor(seconds / MINUTE_SECONDS), 'minute')
  if (seconds < DAY_SECONDS) return FORMAT.format(-Math.floor(seconds / HOUR_SECONDS), 'hour')
  if (seconds < WEEK_SECONDS) return FORMAT.format(-Math.floor(seconds / DAY_SECONDS), 'day')
  if (seconds < MONTH_SECONDS) return FORMAT.format(-Math.floor(seconds / WEEK_SECONDS), 'week')
  if (seconds < YEAR_SECONDS) return FORMAT.format(-Math.floor(seconds / MONTH_SECONDS), 'month')
  return FORMAT.format(-Math.floor(seconds / YEAR_SECONDS), 'year')
}
