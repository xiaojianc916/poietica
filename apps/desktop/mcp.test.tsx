import { expect, open, test } from 'nsh/test'

/*
 * MCP 页：已装卡片、开关写回、新建表单、JSON 导入解析、删除确认。
 */

test('mcp page', async () => {
  const app = await open('./src/spikes/mcp-app.tsx')
  await app.setViewport(800, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('poietica-automations')), { timeout: 10000 })

  const initial = app.texts().join(' | ')
  expect(initial).toContain('memory')
  expect(initial).toContain('个人 · 已启用 · 连接状态由会话确认')
  expect(initial).toContain('MCP 2')

  /* 开关写回：memory 停用。 */
  await app.press('id:mcp-enabled-memory')
  await app.waitUntil(() => app.texts().join(' | ').includes('memory:false'), { timeout: 5000 })

  /* 新建表单：填名称与命令后保存。 */
  await app.press('id:mcp-new')
  await app.waitUntil(() => app.layout('id:mcp-form') !== null, { timeout: 5000 })
  await app.type('id:mcp-form-name', 'files')
  await app.type('id:mcp-form-command', 'npx')
  await app.press('text:保存')
  await app.waitUntil(() => app.texts().join(' | ').includes('files:true'), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('files')), { timeout: 5000 })

  /* JSON 导入：粘贴一份配置，勾上要导入的那条。 */
  await app.press('label:导入 JSON')
  await app.waitUntil(() => app.layout('id:mcp-json') !== null, { timeout: 5000 })
  await app.type('id:mcp-json-text', '{"mcpServers":{"imported":{"transport":"stdio","command":"bun"}}}')
  await app.waitUntil(() => app.texts().some((text) => text.includes('选择要导入的服务器（0/1）')), { timeout: 5000 })
  await app.press('label:imported')
  await app.waitUntil(() => app.texts().some((text) => text.includes('选择要导入的服务器（1/1）')), { timeout: 5000 })
  await app.press('text:取消')
  await app.waitUntil(() => app.layout('id:mcp-json') === null, { timeout: 5000 })

  /* 删除：确认后卡片消失。 */
  await app.press('id:mcp-card-memory >> text:删除')
  await app.waitUntil(() => app.texts().some((text) => text.includes('删除 memory？')), { timeout: 5000 })
  await app.press('id:confirm-accept')
  await app.waitUntil(() => app.layout('id:mcp-card-memory') === null, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('MCP 2')
}, 60_000)
