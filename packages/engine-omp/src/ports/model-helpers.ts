import type { ModelRef } from '@poietica/runtime-protocol'
import type { OmpModelRegistry, OmpModel as OmpModelShape } from '../omp-context'

export const ENABLED_MODELS_PATH = 'enabledModels'

export interface RegistryPort {
  all(): readonly OmpModelLike[]
  available(): readonly OmpModelLike[]
  find(provider: string, modelId: string): OmpModelLike | undefined
  hasConfiguredAuth(model: OmpModelLike): boolean
  hydrateCredentialScopedModelCaches(): Promise<void>
  refreshInBackground(): void
  refreshProvider(providerId: string): Promise<void>
}

export type OmpModelLike = OmpModelShape

export function registryPortOf(registry: OmpModelRegistry): RegistryPort {
  return {
    all: () => registry.getAll(),
    available: () => registry.getAvailable(),
    find: (provider, modelId) => registry.find(provider, modelId),
    hasConfiguredAuth: (model) => registry.hasConfiguredAuth(model as never),
    hydrateCredentialScopedModelCaches: () => registry.hydrateCredentialScopedModelCaches(),
    refreshInBackground: () => registry.refreshInBackground(),
    refreshProvider: (providerId) => registry.refreshProvider(providerId, 'online'),
  }
}

export function aliasOf(model: { readonly provider: string; readonly id: string }): string {
  return `${model.provider}/${model.id}`
}

export function enabledMatcher(patterns: readonly string[]): (ref: ModelRef) => boolean {
  if (patterns.length === 0) return () => true
  const exact = new Set<string>()
  const globs: Bun.Glob[] = []
  for (const pattern of patterns) {
    if (pattern.includes('*') || pattern.includes('?') || pattern.includes('[')) globs.push(globOf(pattern))
    else exact.add(pattern.toLowerCase())
  }
  return (ref) => {
    const alias = aliasOf(ref)
    if (exact.has(alias.toLowerCase()) || exact.has(ref.id.toLowerCase())) return true
    const bare = ref.id.toLowerCase()
    const full = alias.toLowerCase()
    return globs.some((glob) => glob.match(full) || glob.match(bare))
  }
}

function globOf(pattern: string): Bun.Glob {
  return new Bun.Glob(pattern.toLowerCase())
}

export function stringArrayOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function nextEnabledPatterns(
  patterns: readonly string[],
  available: readonly string[],
  ref: ModelRef,
  enabled: boolean,
): readonly string[] {
  const alias = aliasOf(ref)
  if (enabled) {
    if (patterns.length === 0 || patterns.includes(alias)) return patterns
    return [...patterns, alias]
  }
  const base = patterns.length === 0 ? available.filter((item) => item !== alias) : patterns
  return base.filter((item) => item !== alias)
}

const THINKING_SUFFIX_PATTERN = /:(?:minimal|low|medium|high|xhigh|max|off|auto)$/

export function splitThinkingSuffixes(id: string): { readonly base: string; readonly levels: readonly string[] } {
  const levels: string[] = []
  let base = id
  for (;;) {
    const match = THINKING_SUFFIX_PATTERN.exec(base)
    if (match === null) break
    levels.unshift(match[0].slice(1))
    base = base.slice(0, match.index)
  }
  return { base, levels }
}

export function canonicalModelRef<T extends { readonly provider: string; readonly id: string; readonly name?: string }>(
  ref: { readonly provider: string; readonly id: string },
  models: readonly T[],
): { readonly provider: string; readonly id: string } {
  const { base, levels } = splitThinkingSuffixes(ref.id)
  if (levels.length === 0) return ref
  const baseModel = models.find((model) => model.provider === ref.provider && model.id === base)
  if (baseModel === undefined) return ref
  const literal = models.find((model) => model.provider === ref.provider && model.id === ref.id)
  if (levels.length > 1 || literal === undefined || literal.name === undefined || literal.name === ref.id) {
    return { provider: ref.provider, id: base }
  }
  return ref
}

export function canonicalModels<T extends { readonly provider: string; readonly id: string; readonly name?: string }>(
  models: readonly T[],
): T[] {
  const canonical = new Map<string, T>()
  for (const model of models) {
    const ref = canonicalModelRef(model, models)
    const key = `${ref.provider}/${ref.id}`
    if (ref.id === model.id && !canonical.has(key)) canonical.set(key, model)
  }
  const seen = new Set<string>()
  const result: T[] = []
  for (const model of models) {
    const ref = canonicalModelRef(model, models)
    const key = `${ref.provider}/${ref.id}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(canonical.get(key) ?? (ref.id === model.id ? model : ({ ...model, id: ref.id } as T)))
  }
  return result
}
