import { describe, expect, test } from 'bun:test'
import { modelChoiceGroups } from '../model-groups'

describe('modelChoiceGroups', () => {
  test('magpie 模型按上游供应商分组并去掉重复的供应商后缀', () => {
    const groups = modelChoiceGroups([
      { value: 'magpie/auto/deepseek-v4.1-flash', label: 'Deepseek-V4.1-Flash · routing group' },
      { value: 'magpie/workbuddy/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash · WorkBuddy' },
      { value: 'magpie/workbuddy-ai/deepseek-v4.1-flash-sg', label: 'DeepSeek-V4.1-Flash (SG) · WorkBuddy AI' },
      { value: 'magpie/workbuddy/glm-5.3', label: 'GLM-5.3 · WorkBuddy' },
    ])
    expect(groups.map((group) => [group.key, group.label])).toEqual([
      ['magpie:auto', 'Auto'],
      ['magpie:workbuddy', 'WorkBuddy'],
      ['magpie:workbuddy-ai', 'WorkBuddy AI'],
    ])
    expect(groups[1]?.choices.map((choice) => choice.label)).toEqual(['DeepSeek V4.1 Flash', 'GLM-5.3'])
  })

  test('普通供应商各自成组并保留原始标签', () => {
    const groups = modelChoiceGroups([
      { value: 'anthropic/claude-opus-4-5', label: 'Opus' },
      { value: 'openai/gpt-5', label: 'GPT-5' },
    ])
    expect(groups.map((group) => [group.label, group.choices[0]?.label])).toEqual([
      ['anthropic', 'Opus'],
      ['openai', 'GPT-5'],
    ])
  })
})
