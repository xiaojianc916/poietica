import { describe, expect, test } from 'bun:test'
import { toContextUsage, toSessionTokenUsage } from '../context-usage'

const SDK_USAGE = { tokens: 27_200, contextWindow: 1_000_000, percent: 3 }

const SDK_BREAKDOWN = {
  contextWindow: 1_000_000,
  usedTokens: 27_200,
  categories: [
    { id: 'systemPrompt', tokens: 2_500 },
    { id: 'systemTools', tokens: 3_400 },
    { id: 'systemContext', tokens: 466 },
    { id: 'skills', tokens: 28 },
    { id: 'messages', tokens: 20_806 },
  ],
  freeTokens: 822_800,
  autoCompactBufferTokens: 150_000,
}

const SDK_STATS = {
  input: 12_000,
  output: 3_000,
  cacheRead: 84_000,
  cacheWrite: 4_000,
  totalTokens: 103_000,
  orchestrationInput: 0,
  orchestrationOutput: 0,
  orchestrationCacheRead: 0,
  premiumRequests: 0,
  cost: 0.42,
  subagentCost: 0,
}

describe('omp 的上下文读数 → 引擎端口', () => {
  test('按真实 SDK 的字段名读：tokens / contextWindow，不是 usedTokens / windowTokens', () => {
    expect(toContextUsage(SDK_USAGE, undefined)).toEqual({
      usedTokens: 27_200,
      windowTokens: 1_000_000,
      breakdown: null,
      session: null,
    })
  })

  test('构成逐格对位；omp 的空闲 / 自动压缩缓冲不再转运', () => {
    expect(toContextUsage(SDK_USAGE, SDK_BREAKDOWN)?.breakdown).toEqual({
      systemPrompt: 2_500,
      systemTools: 3_400,
      systemContext: 466,
      skills: 28,
      messages: 20_806,
    })
  })

  test('会话用量逐格对位，total 照 omp 的 totalTokens', () => {
    expect(toContextUsage(SDK_USAGE, SDK_BREAKDOWN, SDK_STATS)?.session).toEqual({
      input: 12_000,
      output: 3_000,
      cacheRead: 84_000,
      cacheWrite: 4_000,
      total: 103_000,
    })
  })

  test('会话用量缺格就整体不报（半份数字算出的命中率是错的）；totalTokens 缺了按四格现加', () => {
    expect(toSessionTokenUsage(undefined)).toBeNull()
    expect(toSessionTokenUsage({ ...SDK_STATS, cacheRead: undefined })).toBeNull()
    expect(toSessionTokenUsage({ ...SDK_STATS, cacheWrite: Number.NaN })).toBeNull()
    expect(toSessionTokenUsage({ ...SDK_STATS, totalTokens: undefined })?.total).toBe(103_000)
  })

  test('窗口未知（没有分母）时整体交 null，不报 0', () => {
    expect(toContextUsage({ tokens: 1_000 }, undefined)).toBeNull()
    expect(toContextUsage({ contextWindow: 200_000 }, undefined)).toBeNull()
    expect(toContextUsage({ tokens: 1_000, contextWindow: 0 }, undefined)).toBeNull()
    expect(toContextUsage(undefined, undefined)).toBeNull()
  })

  test('getContextUsage 缺了退构成里那两格', () => {
    expect(toContextUsage(undefined, SDK_BREAKDOWN)?.usedTokens).toBe(27_200)
    expect(toContextUsage(undefined, SDK_BREAKDOWN)?.windowTokens).toBe(1_000_000)
  })

  test('认不出的分类当 0，不把整份构成作废', () => {
    const usage = toContextUsage(SDK_USAGE, {
      ...SDK_BREAKDOWN,
      categories: [
        { id: 'systemPrompt', tokens: 100 },
        { id: 'brandNewCategory', tokens: 999 },
      ],
    })

    expect(usage?.breakdown?.systemPrompt).toBe(100)
    expect(usage?.breakdown?.messages).toBe(0)
  })

  test('非有限数按缺席处置，不把 NaN 递给屏幕', () => {
    expect(toContextUsage({ tokens: Number.NaN, contextWindow: 1_000 }, undefined)).toBeNull()
    expect(toContextUsage({ tokens: 10, contextWindow: Number.POSITIVE_INFINITY }, undefined)).toBeNull()
  })
})
