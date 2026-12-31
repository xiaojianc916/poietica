const MAX_DERIVED_CHARS = 60
const MAX_STORED_CHARS = 120
export const PENDING_TITLE = '新对话'

export function deriveTitle(text: string): string {
  const flat = text.replace(/\s+/gu, ' ').trim()
  if (flat === '') return PENDING_TITLE
  const chars = Array.from(flat)
  return chars.length <= MAX_DERIVED_CHARS ? flat : `${chars.slice(0, MAX_DERIVED_CHARS).join('')}…`
}

export function normalizeTitle(title: string): string {
  return Array.from(title.trim()).slice(0, MAX_STORED_CHARS).join('')
}

export const LEAKED_MARKUP_PREFIX = /^<[^>\n]{0,120}>\s*/u

const FORK_SUFFIX_RUN = /(?:（分支(?:\d+)?）)+/gu

const FORK_MARKER = /（分支(?:(\d+))?）/gu

export function forkTitleOf(source: string): string {
  const trimmed = source.trim()
  const runs = [...trimmed.matchAll(FORK_SUFFIX_RUN)]
  const tail = runs.at(-1)
  const attached = tail !== undefined && (tail.index ?? 0) + tail[0].length === trimmed.length ? tail : undefined
  let level = 0
  if (attached !== undefined) {
    for (const marker of attached[0].matchAll(FORK_MARKER)) {
      level = Math.max(level, marker[1] === undefined ? 1 : Number(marker[1]))
    }
  }
  const next = level + 1
  const suffix = next === 1 ? '（分支）' : `（分支${String(next)}）`
  const named = attached === undefined ? trimmed : trimmed.slice(0, attached.index).trimEnd()
  const base = named === '' && attached === undefined ? PENDING_TITLE : named
  const room = MAX_STORED_CHARS - Array.from(suffix).length
  return Array.from(base).slice(0, room).join('') + suffix
}
