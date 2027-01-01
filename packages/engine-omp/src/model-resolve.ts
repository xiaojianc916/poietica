import {
  filterAvailableModelsByEnabledPatterns,
  resolveSessionModelSelector,
} from '@oh-my-pi/pi-coding-agent/config/model-resolver'
import type { OmpModelLike } from './ports/model-helpers'
import { settingsInstanceOf } from './ports/settings-writes'
import type { SettingsScope } from './settings-access'

export function resolveSessionModel<TModel extends OmpModelLike>(
  registry: { find(provider: string, modelId: string): TModel | undefined; hasConfiguredAuth(model: TModel): boolean },
  selector: string | null,
): TModel | null {
  if (selector === null) {
    return null
  }
  return (resolveSessionModelSelector(registry as never, selector)?.model as TModel | undefined) ?? null
}

export function filterEnabledModels<T extends OmpModelLike>(
  models: readonly T[],
  patterns: readonly string[],
  scope: SettingsScope,
): readonly T[] {
  return filterAvailableModelsByEnabledPatterns(
    models as never,
    [...patterns],
    settingsInstanceOf(scope) as never,
  ) as unknown as readonly T[]
}
