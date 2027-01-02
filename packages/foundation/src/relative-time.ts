const MINUTE_SECONDS = 60
const HOUR_SECONDS = 3_600
const DAY_SECONDS = 86_400
const WEEK_SECONDS = 604_800
const MONTH_SECONDS = 2_592_000
const YEAR_SECONDS = 31_536_000

export function relativeTime(at: number, now: number): string {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return ''
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < MINUTE_SECONDS) return '刚刚'
  if (seconds < HOUR_SECONDS) return `${Math.floor(seconds / MINUTE_SECONDS)}分钟`
  if (seconds < DAY_SECONDS) return `${Math.floor(seconds / HOUR_SECONDS)}小时`
  if (seconds < WEEK_SECONDS) return `${Math.floor(seconds / DAY_SECONDS)}天`
  if (seconds < MONTH_SECONDS) return `${Math.floor(seconds / WEEK_SECONDS)}周`
  if (seconds < YEAR_SECONDS) return `${Math.floor(seconds / MONTH_SECONDS)}个月`
  return `${Math.floor(seconds / YEAR_SECONDS)}年`
}
