import { expect, open, test } from 'nsh/test'

/*
 * 代码审查整页：左列表、中详情三标签、右信息栏、评论发送、合并菜单、发送给 agent。
 */

test('code review page', async () => {
  const app = await open('./src/spikes/pr-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('重构审查面板的统计来源')), { timeout: 10000 })

  const list = app.texts().join(' | ')
  expect(list).toContain('代码审查')
  expect(list).toContain('时间线封条改成可折叠')
  expect(list).toContain('议题')

  await app.press('id:pr-row-12')
  await app.waitUntil(() => app.texts().some((text) => text.includes('统计只留一份来源')), { timeout: 5000 })
  const detail = app.texts().join(' | ')
  expect(detail).toContain('已开启')
  expect(detail).toContain('poietica #12')
  expect(detail).toContain('refactor/review-stats → main')
  expect(detail).toContain('评论 1')
  expect(detail).toContain('可以合并')
  expect(detail).toContain('已批准')

  await app.press('label:改动')
  await app.waitUntil(() => app.texts().some((text) => text.includes('6 个文件有改动')), { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('+128')

  await app.press('label:时间线')
  await app.waitUntil(() => app.texts().some((text) => text.includes('动态')), { timeout: 5000 })

  await app.type('id:pr-comment', '收到，我改一下。')
  await app.press('id:pr-comment-send')
  await app.waitUntil(() => app.texts().some((text) => text.includes('收到，我改一下。')), { timeout: 5000 })

  await app.press('label:合并 pull request')
  await app.waitUntil(() => app.texts().some((text) => text.includes('压缩并合并')), { timeout: 5000 })
  await app.press('text:压缩并合并')
  await app.waitUntil(() => app.texts().join(' | ').includes('squash'), { timeout: 5000 })

  await app.press('text:发送给 agent')
  await app.waitUntil(() => app.texts().some((text) => text.includes('请审查这个 pull request')), { timeout: 5000 })
}, 60_000)
