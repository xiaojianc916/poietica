import type { ContextUsage, SessionTokenUsage } from '@poietica/runtime-protocol'

export interface OmpContextUsageLike {
  readonly tokens?: number | undefined
  readonly contextWindow?: number | undefined
}

export interface OmpContextBreakdownLike {
  readonly contextWindow?: number | undefined
  readonly usedTokens?: number | undefined
  readonly thresholdTokens?: number | undefined
  readonly categories?:
    readonly { readonly id?: string | undefined; readonly tokens?: number | undefined }[] | undefined
}

export interface OmpUsageStatisticsLike {
  readonly input?: number | undefined
  readonly output?: number | undefined
  readonly cacheRead?: number | undefined
  readonly cacheWrite?: number | undefined
  readonly totalTokens?: number | undefined
}

function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function count(value: number | undefined): number | undefined {
  const n = finite(value)
  return n === undefined ? undefined : Math.max(0, Math.trunc(n))
}

function tokensOf(breakdown: OmpContextBreakdownLike, id: string): number {
  return finite(breakdown.categories?.find((category) => category.id === id)?.tokens) ?? 0
}

export function toSessionTokenUsage(stats: OmpUsageStatisticsLike | undefined): SessionTokenUsage | null {
  if (stats === undefined) return null
  const input = count(stats.input)
  const output = count(stats.output)
  const cacheRead = count(stats.cacheRead)
  const cacheWrite = count(stats.cacheWrite)
  if (input === undefined || output === undefined || cacheRead === undefined || cacheWrite === undefined) return null
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    total: count(stats.totalTokens) ?? input + output + cacheRead + cacheWrite,
  }
}

export function toContextUsage(
  usage: OmpContextUsageLike | undefined,
  breakdown: OmpContextBreakdownLike | undefined,
  stats?: OmpUsageStatisticsLike | undefined,
): ContextUsage | null {
  const used = finite(usage?.tokens) ?? finite(breakdown?.usedTokens)
  const window = finite(usage?.contextWindow) ?? finite(breakdown?.contextWindow)

  if (used === undefined || window === undefined || window <= 0) {
    return null
  }

  const threshold = count(breakdown?.thresholdTokens)

  return {
    usedTokens: Math.max(0, Math.trunc(used)),
    windowTokens: Math.trunc(window),
    compactionThresholdTokens: threshold === undefined || threshold <= 0 || threshold > window ? null : threshold,
    breakdown:
      breakdown === undefined
        ? null
        : {
            systemPrompt: tokensOf(breakdown, 'systemPrompt'),
            systemContext: tokensOf(breakdown, 'systemContext'),
            systemTools: tokensOf(breakdown, 'systemTools'),
            skills: tokensOf(breakdown, 'skills'),
            messages: tokensOf(breakdown, 'messages'),
          },
    session: toSessionTokenUsage(stats),
  }
}
