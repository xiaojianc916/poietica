import { describe, expect, test } from 'bun:test'
import { resolveSessionModel } from '../model-resolve'

interface FakeModel {
  readonly provider: string
  readonly id: string
  readonly api: string
  readonly identity: { readonly class: string }
}

const MODELS: readonly FakeModel[] = [
  { provider: 'deepseek', id: 'deepseek-flash', api: 'openai-completions', identity: { class: 'deepseek' } },
  { provider: 'workbuddy-ai', id: 'deepseek-v4.1-flash', api: 'openai-completions', identity: { class: 'deepseek' } },
]

function registryOf(models: readonly FakeModel[], configured: readonly string[]) {
  return {
    find: (provider: string, id: string) => models.find((m) => m.provider === provider && m.id === id),
    hasConfiguredAuth: (model: FakeModel) => configured.includes(model.provider),
  }
}

describe('resolveSessionModel', () => {
  test('交回注册表里那一条实例本身（SDK 要读 identity 等格）', () => {
    const found = resolveSessionModel(registryOf(MODELS, ['deepseek']), 'deepseek/deepseek-flash')

    expect(found).toBe(MODELS[0]!)
    expect(found?.identity.class).toBe('deepseek')
    expect(found?.api).toBe('openai-completions')
  })

  test('没配过凭据的 provider 交回 null（交给 SDK 兜底，不替用户换一条）', () => {
    expect(resolveSessionModel(registryOf(MODELS, ['deepseek']), 'workbuddy-ai/deepseek-v4.1-flash')).toBeNull()
  })

  test('目录里没有、选择器坏、选择器缺席都交回 null', () => {
    const registry = registryOf(MODELS, ['deepseek'])
    expect(resolveSessionModel(registry, 'deepseek/下架了')).toBeNull()
    expect(resolveSessionModel(registry, '不是选择器')).toBeNull()
    expect(resolveSessionModel(registry, null)).toBeNull()
  })

  test('带 thinking 后缀的选择器照样解到同一条实例', () => {
    expect(resolveSessionModel(registryOf(MODELS, ['deepseek']), 'deepseek/deepseek-flash:high')).toBe(MODELS[0]!)
  })
})
