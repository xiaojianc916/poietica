import { describe, expect, test } from 'bun:test'
import type { ProviderInfo } from '../../contract'
import { catalogDataOf } from '../catalog-read'
import { apiOfProviderType, providerTypeOfApi } from '../model-catalog'

/* 真机事故：编辑已配置的自定义服务商，「API 格式」显示占位符「选择 API 格式…」—— 引擎报回来的
 * ProviderInfo 没有端点，catalog-read 只能把 providerType 写成分类值 custom，表单拿它去对选项表自然对不上。 */

const customProvider: ProviderInfo = {
  id: 'magpie-workbuddy',
  name: 'magpie-workbuddy',
  configured: true,
  custom: true,
  authKind: 'api_key',
  docsUrl: null,
  api: 'openai-completions',
  baseUrl: 'http://127.0.0.1:3425/v1',
}

describe('模型目录快照：自定义服务商的端点回读', () => {
  test('API 格式与 Base URL 原样带到编辑表单的初值上', () => {
    const data = catalogDataOf([customProvider], [], null)
    expect(data.providers[0]).toMatchObject({
      providerType: 'custom',
      wireType: 'openai',
      baseUrl: 'http://127.0.0.1:3425/v1',
    })
  })

  test('内置服务商没有端点：分类照旧，API 格式留空（表单不渲染它）', () => {
    const data = catalogDataOf(
      [{ ...customProvider, id: 'anthropic', custom: false, api: null, baseUrl: null }],
      [],
      null,
    )
    expect(data.providers[0]).toMatchObject({ providerType: 'builtin', wireType: null, baseUrl: null })
  })

  test('旧界面的格式 id 与契约 api 名互查；没有对应 api 的旧档位按默认档写', () => {
    expect(apiOfProviderType('anthropic')).toBe('anthropic-messages')
    expect(apiOfProviderType('openai_responses')).toBe('openai-responses')
    expect(apiOfProviderType('kimi')).toBe('openai-completions')
    expect(providerTypeOfApi('openai-responses')).toBe('openai_responses')
  })
})
