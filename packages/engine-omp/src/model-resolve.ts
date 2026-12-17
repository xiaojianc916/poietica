import { resolveSessionModelSelector } from '@oh-my-pi/pi-coding-agent/config/model-resolver'
import type { OmpModelLike } from './ports/model-helpers'

export function resolveSessionModel<TModel extends OmpModelLike>(
  registry: { find(provider: string, modelId: string): TModel | undefined; hasConfiguredAuth(model: TModel): boolean },
  selector: string | null,
): TModel | null {
  if (selector === null) {
    return null
  }
  return (resolveSessionModelSelector(registry as never, selector)?.model as TModel | undefined) ?? null
}
