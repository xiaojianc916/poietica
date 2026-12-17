import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import type { OmpModel } from '../../omp-context'
import { writeGlobalSetting } from '../../settings-access'
import { clampToLadder, draftControlsOf } from '../draft-controls'
import type { RegistryPort } from '../model-helpers'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-draft-'))
  made.push(dir)
  return dir
}

function registryOf(models: readonly OmpModel[]): RegistryPort {
  return {
    all: () => models,
    available: () => models,
    find: (provider, id) => models.find((m) => m.provider === provider && m.id === id),
    hasConfiguredAuth: () => true,
    hydrateCredentialScopedModelCaches: async () => undefined,
    refreshInBackground: () => undefined,
    refreshProvider: async () => undefined,
  }
}

const MODELS: readonly OmpModel[] = [
  {
    provider: 'anthropic',
    id: 'claude-opus-4-5',
    name: 'Opus',
    reasoning: true,
    contextWindow: 200000,
    input: ['text', 'image'],
    thinking: { efforts: ['low', 'medium', 'high'], defaultLevel: 'medium' },
  },
  { provider: 'openai', id: 'gpt-5', name: 'GPT-5', reasoning: true, input: ['text'] },
]

async function settingsRoot(): Promise<Settings> {
  process.env.PI_CONFIG_DIR = tempDir()
  return await Settings.init()
}

describe('draftControlsOf', () => {
  test('默认姿态是 auto-edit，planMode / goal / context 都是空值', async () => {
    const controls = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.posture).toBe('auto-edit')
    expect(controls.planMode).toBe(false)
    expect(controls.goal).toBeNull()
    expect(controls.context).toBeNull()
  })

  test('模型清单来自注册表，reasoning / images 逐条照抄', async () => {
    const controls = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.model.choices.map((c) => `${c.ref.provider}/${c.ref.id}`)).toEqual([
      'anthropic/claude-opus-4-5',
      'openai/gpt-5',
    ])
    expect(controls.model.choices[0]?.reasoning).toBe(true)
    expect(controls.model.choices[0]?.images).toBe(true)
    expect(controls.model.choices[1]?.images).toBe(false)
  })

  test('没有默认模型时，current 取目录里第一条可用模型（胶囊才画得出来）', async () => {
    const controls = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.model.current).toEqual({ provider: 'anthropic', id: 'claude-opus-4-5' })
  })

  test('目录为空时 current 仍是 null（没有可报的，不编一条）', async () => {
    const controls = draftControlsOf({
      registry: registryOf([]),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.model.current).toBeNull()
    expect(controls.model.choices).toEqual([])
  })

  test('显式给的 ref 优先，且目录里找不到时照原样报出去（不换成别的）', async () => {
    const controls = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: { provider: 'openai', id: 'gpt-5' },
      posture: 'auto-edit',
      thinking: null,
    })
    expect(controls.model.current).toEqual({ provider: 'openai', id: 'gpt-5' })

    const gone = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: { provider: 'openai', id: 'gpt-4-下架' },
      posture: 'auto-edit',
      thinking: null,
    })
    expect(gone.model.current).toEqual({ provider: 'openai', id: 'gpt-4-下架' })
  })

  test('思考档位按**当前模型**给；草稿给了就用草稿的', async () => {
    const auto = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })
    expect(auto.thinking.choices.map((c) => c.id)).toEqual(['low', 'medium', 'high'])
    expect(auto.thinking.current).toBe('medium')

    const given = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: 'high',
    })
    expect(given.thinking.current).toBe('high')

    const second = draftControlsOf({
      registry: registryOf(MODELS),
      root: await settingsRoot(),
      current: { provider: 'openai', id: 'gpt-5' },
      posture: 'auto-edit',
      thinking: null,
    })
    expect(second.thinking.choices).toEqual([])
    expect(second.thinking.current).toBeNull()
  })

  test('模型没有声明 defaultLevel 时，档位退到全局 defaultThinkingLevel（与 omp 建会话同一条顺序）', async () => {
    const noDefault: readonly OmpModel[] = [
      {
        provider: 'deepseek',
        id: 'deepseek-flash',
        name: 'DeepSeek-V4.1-Flash',
        reasoning: true,
        input: ['text'],
        thinking: { efforts: ['low', 'high', 'max'] },
      },
    ]
    const controls = draftControlsOf({
      registry: registryOf(noDefault),
      root: await settingsRoot(),
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.thinking.current).toBe('high')

    const root = await settingsRoot()
    writeGlobalSetting(root, 'defaultThinkingLevel', 'max')
    const configured = draftControlsOf({
      registry: registryOf(noDefault),
      root,
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(configured.thinking.current).toBe('max')
  })

  test('全局默认档不在梯子上时按「没有这一档」处置（不报一个夹取后不存在的值）', async () => {
    const sparse: readonly OmpModel[] = [
      {
        provider: 'deepseek',
        id: 'deepseek-flash',
        name: 'DeepSeek-V4.1-Flash',
        reasoning: true,
        thinking: { efforts: ['low', 'max'] },
      },
    ]
    const root = await settingsRoot()
    writeGlobalSetting(root, 'defaultThinkingLevel', 'high')
    const controls = draftControlsOf({
      registry: registryOf(sparse),
      root,
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.thinking.current).toBeNull()
  })

  test('兜底跳过 hidden（用户在「已配置的模型」里关掉的）；显式 ref 不受影响', async () => {
    const root = await settingsRoot()
    writeGlobalSetting(root, 'enabledModels', [])
    const fallback = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: null,
      posture: 'auto-edit',
      thinking: null,
      hidden: ['anthropic/claude-opus-4-5'],
    })
    expect(fallback.model.current).toEqual({ provider: 'openai', id: 'gpt-5' })
    expect(fallback.thinking.choices).toEqual([])

    const explicit = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: { provider: 'anthropic', id: 'claude-opus-4-5' },
      posture: 'auto-edit',
      thinking: null,
      hidden: ['anthropic/claude-opus-4-5'],
    })
    expect(explicit.model.current).toEqual({ provider: 'anthropic', id: 'claude-opus-4-5' })

    const allHidden = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: null,
      posture: 'auto-edit',
      thinking: null,
      hidden: ['anthropic/claude-opus-4-5', 'openai/gpt-5'],
    })
    expect(allHidden.model.current).toEqual({ provider: 'anthropic', id: 'claude-opus-4-5' })
  })

  test('草稿档位按 omp 同一规矩夹到当前模型的梯子上', async () => {
    const root = await settingsRoot()
    const clamped = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: { provider: 'anthropic', id: 'claude-opus-4-5' },
      posture: 'auto-edit',
      thinking: 'max',
    })
    expect(clamped.thinking.current).toBe('high')

    const flat = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: { provider: 'openai', id: 'gpt-5' },
      posture: 'auto-edit',
      thinking: 'max',
    })
    expect(flat.thinking.current).toBeNull()

    const unknown = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: { provider: 'gone', id: 'x' },
      posture: 'auto-edit',
      thinking: 'max',
    })
    expect(unknown.thinking.current).toBe('max')
  })

  test('clampToLadder：在梯子里原样，否则取不超过请求的最高档，再否则取第一档', () => {
    expect(clampToLadder('high', ['low', 'medium', 'high'])).toBe('high')
    expect(clampToLadder('max', ['low', 'medium', 'high'])).toBe('high')
    expect(clampToLadder('xhigh', ['low', 'high', 'max'])).toBe('high')
    expect(clampToLadder('minimal', ['medium', 'high'])).toBe('medium')
    expect(clampToLadder('weird', ['medium', 'high'])).toBe('medium')
    expect(clampToLadder('high', [])).toBeNull()
    expect(clampToLadder(null, ['high'])).toBeNull()
  })

  test('enabledModels 白名单滤掉停用的模型', async () => {
    const root = await settingsRoot()
    writeGlobalSetting(root, 'enabledModels', ['openai/gpt-5'])
    const controls = draftControlsOf({
      registry: registryOf(MODELS),
      root,
      current: null,
      posture: 'auto-edit',
      thinking: null,
    })

    expect(controls.model.choices.map((c) => `${c.ref.provider}/${c.ref.id}`)).toEqual(['openai/gpt-5'])
    expect(controls.model.current).toEqual({ provider: 'openai', id: 'gpt-5' })
  })
})
