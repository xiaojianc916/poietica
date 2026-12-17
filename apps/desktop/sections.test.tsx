import { expect, open, test } from 'nsh/test'

/*
 * 通用页两组贡献：模型角色（默认行 + 按用途指定折叠）与 Python 运行时（缺席 → 安装 → 就绪）。
 */

test('general sections', async () => {
  const app = await open('./src/spikes/sections-app.tsx')
  await app.setViewport(760, 800)

  await app.waitUntil(() => app.texts().some((text) => text.includes('按用途指定')), { timeout: 10000 })
  expect(app.texts().join(' | ')).not.toContain('跟随默认模型')

  await app.press('id:model-roles-toggle')
  await app.waitUntil(() => app.texts().some((text) => text.includes('跟随默认模型')), { timeout: 5000 })
  const expanded = app.texts().join(' | ')
  expect(expanded).toContain('跟随默认模型')
  expect(expanded).toContain('自动（DeepSeek V4）')

  await app.press('id:model-role-smol')
  await app.waitUntil(() => app.texts().some((text) => text.includes('DeepSeek V4')), { timeout: 5000 })
  await app.press('text:DeepSeek V4 >> nth=1')
  await app.waitUntil(() => app.texts().join(' | ').includes('smol=deepseek/deepseek-v4'), { timeout: 5000 })

  await app.waitUntil(() => app.texts().some((text) => text.includes('Python 内核')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('还没有可用的系统 Python')
  await app.press('text:安装')
  await app.waitUntil(() => app.texts().join(' | ').includes('Python 安装成功'), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('已就绪（Python 3.15.2）')
}, 60_000)

test('python busy spinner rotates', async () => {
  const app = await open('./src/spikes/sections-app.tsx')
  await app.setViewport(760, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('Python 内核')), { timeout: 10000 })
  await app.press('id:fixture-python-busy')
  await app.waitUntil(() => app.texts().some((text) => text.includes('下载中')), { timeout: 5000 })
  await app.wait(300)
  const before = await app.screenshot('.artifacts/pixel/nsh-python-busy-a.png')
  await app.wait(450)
  const after = await app.screenshot('.artifacts/pixel/nsh-python-busy-b.png')
  expect(Array.from(before).join(',')).not.toBe(Array.from(after).join(','))
}, 60_000)
