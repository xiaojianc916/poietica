import type { Controls, ModelRef, Posture } from '@poietica/runtime-protocol'
import { availabilityOf } from '../session/plan-goal'
import { readSetting, type SettingsScope } from '../settings-access'
import type { OmpModelLike, RegistryPort } from './model-helpers'
import { aliasOf, ENABLED_MODELS_PATH, enabledMatcher, stringArrayOf } from './model-helpers'

function labelOfLevel(level: string): string {
  return level.charAt(0).toUpperCase() + level.slice(1)
}

const DEFAULT_THINKING_PATH = 'defaultThinkingLevel'

function globalThinkingDefault(root: SettingsScope): string | null {
  const value = readSetting(root, DEFAULT_THINKING_PATH)
  return typeof value === 'string' && value !== '' ? value : null
}

function inLadder(level: string | null | undefined, levels: readonly string[]): string | null {
  return level === null || level === undefined || !levels.includes(level) ? null : level
}

export const THINKING_ORDER: readonly string[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

export function clampToLadder(level: string | null | undefined, levels: readonly string[]): string | null {
  if (level === null || level === undefined || level === '' || levels.length === 0) return null
  const ladder = new Set(levels)
  if (ladder.has(level)) return level
  const rank = THINKING_ORDER.indexOf(level)
  if (rank >= 0) {
    for (let i = rank; i >= 0; i -= 1) {
      const candidate = THINKING_ORDER[i]!
      if (ladder.has(candidate)) return candidate
    }
  }
  return levels[0] ?? null
}

function levelsOf(model: OmpModelLike | undefined): readonly string[] {
  return model?.thinking?.efforts ?? []
}

export function draftControlsOf(input: {
  readonly registry: RegistryPort
  readonly root: SettingsScope
  readonly current: ModelRef | null
  readonly posture: Posture
  readonly thinking: string | null
  readonly hidden?: readonly string[]
}): Controls {
  const matcher = enabledMatcher(stringArrayOf(readSetting(input.root, ENABLED_MODELS_PATH)))
  const available = input.registry.available().filter((model) => matcher({ provider: model.provider, id: model.id }))
  const hidden = new Set(input.hidden ?? [])
  const fallback = available.find((model) => !hidden.has(aliasOf(model))) ?? available[0]

  const found = input.current === null ? undefined : input.registry.find(input.current.provider, input.current.id)
  const current = input.current ?? (fallback === undefined ? null : { provider: fallback.provider, id: fallback.id })
  const owned = input.current === null ? fallback : found
  const levels = levelsOf(owned)

  const declared = owned?.thinking?.defaultLevel ?? globalThinkingDefault(input.root)
  const requested = input.thinking === null || input.thinking === '' ? null : input.thinking
  const currentThinking =
    requested !== null
      ? owned === undefined
        ? requested
        : clampToLadder(requested, levels)
      : inLadder(declared, levels)

  return {
    model: {
      current,
      choices: available.map((model) => ({
        ref: { provider: model.provider, id: model.id },
        label: model.name ?? model.id,
        reasoning: model.reasoning === true,
        images: model.input?.includes('image') === true,
      })),
    },
    thinking: {
      current: currentThinking,
      choices: levels.map((level) => ({ id: level, label: labelOfLevel(level) })),
    },
    posture: input.posture,
    planMode: false,
    goal: null,
    available: availabilityOf(input.root),
    context: null,
  }
}

export function draftAliasOf(model: ModelRef | null): string | null {
  return model === null ? null : aliasOf(model)
}
