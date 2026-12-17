import { expect, open, test } from 'nsh/test'

/* 会话层斜杠命令：命令表加载与刷新、末轮失败状态、命令输出（通知与失败回填）。 */

test('thread session command state and output', async () => {
  const app = await open('./src/spikes/slash-session-app.tsx')
  await app.setViewport(520, 300)

  await app.waitUntil(() => app.texts().includes('compact,retry,rename'), { timeout: 5000 })
  expect(app.texts()).toContain('ready')
  expect(app.texts()).toContain('error')
  expect(app.texts()).toContain('true')

  await app.press('id:probe-run-rename')
  await app.waitUntil(() => app.texts().includes('success|/rename|已生成标题'), { timeout: 5000 })

  await app.press('id:probe-run-deploy')
  await app.waitUntil(() => app.texts().includes('info|/deploy|第一行\n第二行'), { timeout: 5000 })

  await app.press('id:probe-run-bad')
  await app.waitUntil(() => app.texts().includes('error|/bad|当前模型不支持慢速模式'), { timeout: 5000 })

  await app.press('id:probe-add-command')
  await app.waitUntil(() => app.texts().includes('compact,retry,rename,deploy'), { timeout: 5000 })
}, 60_000)
