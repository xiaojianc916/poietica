import { describe, expect, test } from 'bun:test'
import {
  descriptionOf,
  groupLabelOf,
  isProductSetting,
  labelOf,
  memorySettingOf,
  optionLabelOf,
  ownedElsewhereOf,
  personaSettingOf,
  sectionOf,
} from '../settings-catalog'

describe('settings-catalog', () => {
  test('开放的键按类型与无关名单过滤', () => {
    expect(isProductSetting('compaction.enabled', 'boolean')).toBe(true)
    expect(isProductSetting('read.defaultLimit', 'number')).toBe(true)
    expect(isProductSetting('secrets.enabled', 'boolean')).toBe(true)
    expect(isProductSetting('enabledModels', 'array')).toBe(false)
    expect(isProductSetting('tui.tight', 'boolean')).toBe(false)
    expect(isProductSetting('theme.dark', 'string')).toBe(false)
    expect(isProductSetting('stream.serverUrl', 'string')).toBe(false)
  })

  test('产品已有专属控件的格子仍进目录，但标成 owned', () => {
    expect(isProductSetting('plan.enabled', 'boolean')).toBe(true)
    expect(ownedElsewhereOf('plan.enabled')).toBe(true)
    expect(isProductSetting('defaultThinkingLevel', 'enum')).toBe(true)
    expect(ownedElsewhereOf('defaultThinkingLevel')).toBe(true)
    expect(isProductSetting('browser.headless', 'boolean')).toBe(true)
    expect(ownedElsewhereOf('browser.headless')).toBe(true)
    expect(ownedElsewhereOf('compaction.enabled')).toBe(false)
  })

  test('曾经被前缀误删的格子回到目录里', () => {
    expect(isProductSetting('autolearn.enabled', 'boolean')).toBe(true)
    expect(isProductSetting('advisor.enabled', 'boolean')).toBe(true)
    expect(isProductSetting('ttsr.enabled', 'boolean')).toBe(true)
    expect(isProductSetting('plan.autosave', 'boolean')).toBe(true)
    expect(isProductSetting('display.collapseCompacted', 'boolean')).toBe(true)
    expect(isProductSetting('plan.defaultOnStartup', 'boolean')).toBe(false)
  })

  test('中文标签与说明查不到就回退英文，绝不返回空串', () => {
    expect(labelOf('compaction.enabled', 'Auto-Compact')).toBe('自动压缩')
    expect(labelOf('nope.nope', 'Auto-Compact')).toBe('Auto-Compact')
    expect(descriptionOf('compaction.enabled', 'fallback')).not.toBe('fallback')
    expect(descriptionOf('nope.nope', 'Fallback text')).toBe('Fallback text')
  })

  test('分节中文名：产品名与协议名刻意不译', () => {
    expect(groupLabelOf('Compaction')).toBe('上下文压缩')
    expect(groupLabelOf('LSP')).toBe('LSP')
    expect(groupLabelOf('Mnemopi')).toBe('Mnemopi')
    expect(groupLabelOf('Nope')).toBe('Nope')
  })

  test('选项中文名按 path 与 value 两层查，查不到回退上游 label', () => {
    expect(optionLabelOf('memory.backend', 'hindsight', 'Hindsight')).toBe('Hindsight 远程记忆')
    expect(optionLabelOf('personality', 'none', 'None')).toBe('不使用')
    expect(optionLabelOf('mnemopi.llmMode', 'none', 'None')).toBe('不使用')
    expect(optionLabelOf('memory.backend', 'none', 'None')).toBe('None')
    expect(optionLabelOf('nope.nope', 'x', 'Fallback')).toBe('Fallback')
  })
})

describe('剥离页的归属', () => {
  test('记忆按 omp 的 tab 判', () => {
    expect(memorySettingOf('memory')).toBe(true)
    expect(memorySettingOf('model')).toBe(false)
    expect(memorySettingOf('')).toBe(false)
  })

  test('个性化按 path 名单判，名单外的一格都不是', () => {
    for (const path of [
      'personality',
      'skillful',
      'includeModelInPrompt',
      'includeWorkspaceTree',
      'inlineToolDescriptors',
      'modelRoleStorage',
      'omitThinking',
      'externalThinking',
      'providers.autoThinkingMaxEffort',
      'defaultThinkingLevel',
    ]) {
      expect(personaSettingOf(path)).toBe(true)
    }
    expect(personaSettingOf('temperature')).toBe(false)
    expect(personaSettingOf('tier.openai')).toBe(false)
    expect(personaSettingOf('retry.maxRetries')).toBe(false)
  })

  test('sectionOf：记忆优先，两者互斥，其余为 null', () => {
    expect(sectionOf('memory.backend', 'memory')).toBe('memory')
    expect(sectionOf('mnemopi.bank', 'memory')).toBe('memory')
    expect(sectionOf('personality', 'model')).toBe('persona')
    expect(sectionOf('defaultThinkingLevel', 'model')).toBe('persona')
    expect(sectionOf('temperature', 'model')).toBeNull()
    expect(sectionOf('compaction.enabled', 'context')).toBeNull()
  })

  test('记忆栏里的格子不会同时命中个性化名单', () => {
    for (const path of ['personality', 'skillful', 'defaultThinkingLevel']) {
      expect(sectionOf(path, 'memory')).toBe('memory')
    }
  })
})
