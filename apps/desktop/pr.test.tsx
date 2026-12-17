import { expect, open, test } from 'nsh/test'

test('code review page', async () => {
  const app = await open('./src/spikes/pr-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('重构审查面板的统计来源')), { timeout: 10000 })

  const list = app.texts().join(' | ')
  expect(list).toContain('代码审查')
  expect(list).toContain('时间线封条改成可折叠')
  expect(list).toContain('议题')
  expect(app.layout('label:全部, 3')).not.toBeNull()
  expect(app.layout('label:PR, 2')).not.toBeNull()
  expect(app.layout('label:议题, 1')).not.toBeNull()

  expect(app.layout('id:pr-avatar-12-image')).not.toBeNull()
  expect(app.layout('id:pr-avatar-9-fallback')).not.toBeNull()

  expect(app.layout('id:pr-info')).not.toBeNull()
  await app.setViewport(1000, 700)
  await app.waitUntil(() => app.layout('id:pr-info') === null, { timeout: 5000 })
  await app.screenshot('.artifacts/pixel/nsh-pr-narrow.png')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:pr-info') !== null, { timeout: 5000 })

  await app.type('id:pr-search', 'https://github.com/xiaojianc/poietica/pull/9/files')
  await app.waitUntil(() => app.layout('id:pr-row-9') !== null && app.layout('id:pr-row-12') === null, {
    timeout: 5000,
  })
  expect(app.layout('id:issue-row-5')).toBeNull()
  await app.press('label:清除搜索')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })
  await app.type('id:pr-search', 'https://github.com/other/repo/pull/12')
  await app.waitUntil(() => app.texts().some((text) => text.includes('没有匹配项')), { timeout: 5000 })
  await app.press('label:清除搜索')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })

  await app.press('label:议题, 1')
  await app.waitUntil(() => app.layout('id:issue-row-5') !== null && app.layout('id:pr-row-12') === null, {
    timeout: 5000,
  })
  await app.press('id:issue-row-5')
  await app.waitUntil(() => app.texts().some((text) => text.includes('窗口宽度 1000 时右栏把中间正文压住')), {
    timeout: 5000,
  })
  const issueDetail = app.texts().join(' | ')
  expect(issueDetail).toContain('窄窗下右栏压住正文')
  expect(issueDetail).toContain('poietica #5')
  expect(issueDetail).toContain('已开启')
  expect(issueDetail).toContain('窄窗下确实会挡住。')
  expect(app.layout('id:pr-info')).toBeNull()

  await app.press('label:全部, 3')
  await app.waitUntil(() => app.layout('id:pr-row-12') !== null, { timeout: 5000 })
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

  expect(app.layout('id:pr-detail-avatar-12-image')).not.toBeNull()
  expect(app.layout('id:comment-avatar-c1-image')).not.toBeNull()
  expect(app.layout('id:comment-avatar-c2-fallback')).not.toBeNull()
  await app.screenshot('.artifacts/pixel/nsh-pr.png')
}, 60_000)
