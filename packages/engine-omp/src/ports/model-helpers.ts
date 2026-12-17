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
