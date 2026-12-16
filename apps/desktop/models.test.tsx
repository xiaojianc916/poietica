import { expect, open, test } from 'nsh/test'

/*
 * 模型页：默认态（已配置模型 + 供应商卡）、可见性开关、供应商展开（自定义表单与内置认证）、
 * 添加供应商（目录/手动）与移除确认。
 */

test('models page default and interactions', async () => {
  const app = await open('./src/spikes/models-app.tsx')
  await app.setViewport(800, 900)
  await app.setColorScheme('dark')

  await app.waitUntil(() => app.texts().some((text) => text.includes('DeepSeek V4.1 Flash (WorkBuddy)')), {
    timeout: 10000,
  })
  const texts = app.texts().join(' | ')
  expect(texts).toContain('已配置的模型')
  expect(texts).toContain('workbuddy/deepseek-v4.1-flash · 1,000,000 上下文')
  expect(texts).toContain('查看全部模型')
  expect(texts).toContain('magpie-workbuddy')
  expect(texts).toContain('自定义')
  expect(texts).toContain('1 个模型')
  expect(texts).toContain('8 个模型')
  expect(texts).not.toContain('anthropic')

  const shot = await app.screenshot('.artifacts/pixel/nsh-models-dark.png')
  expect(shot.byteLength).toBeGreaterThan(0)

  /* 可见性开关写回：第一行关掉后 hidden 里出现 provider/model 别名。 */
  await app.press('id:model-visible-workbuddy-fast-model')
  await app.waitUntil(() => app.texts().some((text) => text.includes('hidden=workbuddy/fast-model')), {
    timeout: 5000,
  })

  /* 展开自定义服务商：表单与模型表。 */
  await app.press('id:provider-magpie-workbuddy')
  await app.waitUntil(() => app.texts().some((text) => text.includes('API 格式')), { timeout: 5000 })
  const expanded = app.texts().join(' | ')
  expect(expanded).toContain('Base URL')
  expect(expanded).toContain('API Key')
  expect(expanded).toContain('模型 ID')
  expect(expanded).toContain('删除供应商')
  const shotOpen = await app.screenshot('.artifacts/pixel/nsh-models-provider-open.png')
  expect(shotOpen.byteLength).toBeGreaterThan(0)

  /* 添加供应商 → 目录列表（anthropic 可账号登录）。 */
  await app.press('id:models-add-provider')
  await app.waitUntil(() => app.texts().some((text) => text.includes('从目录添加')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('anthropic')
  await app.press('text:anthropic')
  await app.waitUntil(() => app.texts().some((text) => text.includes('返回目录列表')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('账号登录')
  await app.press('text:返回目录列表')
  await app.waitUntil(() => app.layout('id:models-catalog-search') !== null, { timeout: 5000 })

  /* 手动添加：先校验，再填完保存。 */
  await app.press('id:models-add-mode-manual')
  await app.waitUntil(() => app.texts().join(' | ').includes('模型 ID'), {
    timeout: 5000,
  })
  await app.screenshot('.artifacts/pixel/nsh-models-manual.png')
  await app.press('id:provider-form-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('请填写供应商名称')), { timeout: 5000 })

  await app.type('id:provider-form-name', 'acme')
  await app.type('label:模型 1 ID', 'm1')
  await app.type('label:m1上下文长度', '1000')
  await app.press('id:provider-form-submit')
  await app.waitUntil(() => app.texts().some((text) => text.includes('upsert:acme:m1')), { timeout: 5000 })
  await app.waitUntil(
    () => {
      const joined = app.texts().join(' | ')
      return joined.includes('acme') && joined.includes('自定义') && joined.includes('保存')
    },
    { timeout: 5000 },
  )

  /* 关闭新服务商面板，再删除它：确认框 → 确认 → 从列表消失。 */
  await app.press('id:provider-acme')
  await app.waitUntil(() => !app.texts().some((text) => text.includes('删除供应商')), { timeout: 5000 })
  await app.press('id:provider-acme')
  await app.waitUntil(() => app.texts().some((text) => text.includes('删除供应商')), { timeout: 5000 })
  await app.press('text:删除供应商')
  await app.waitUntil(() => app.texts().some((text) => text.includes('删除这个供应商？')), { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => app.texts().some((text) => text.includes('remove:acme')), { timeout: 5000 })
  await app.waitUntil(() => !app.texts().includes('acme'), { timeout: 5000 })

  /* 账号登录：目录里的 anthropic 走「登录」打开登录对话框，取消会发 cancelLogin。 */
  await app.press('id:models-add-provider')
  await app.waitUntil(() => app.texts().some((text) => text.includes('anthropic')), { timeout: 5000 })
  await app.press('label:anthropic')
  await app.waitUntil(() => app.texts().some((text) => text.includes('返回目录列表')), { timeout: 5000 })
  await app.press('text:登录')
  await app.waitUntil(() => app.texts().some((text) => text.includes('登录 Claude')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('正在打开授权页…')), { timeout: 5000 })
  await app.press('text:取消')
  await app.waitUntil(() => app.texts().some((text) => text.includes('startLogin:claude')), { timeout: 5000 })
}, 60_000)
