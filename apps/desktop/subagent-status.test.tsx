import { expect, open, test } from 'nsh/test'

async function launch() {
  const app = await open('./src/spikes/subagent-status-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.layout('id:delegate-a1') !== null, { timeout: 20000 })
  return app
}

test('delegate row opens right dock subagent panel, steers and stops in two presses', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () =>
    app.texts().find((entry) => entry.includes('open:') || entry.includes('steer:') || entry.includes('cancel:')) ?? ''

  expect(text()).toContain('Scout')
  expect(text()).toContain('调研缓存路径')

  await app.press('id:delegate-a1')
  await app.waitUntil(() => app.layout('id:subagent-panel-a1') !== null, { timeout: 5000 })
  await app.waitUntil(() => text().includes('正在检查缓存命中路径。'), { timeout: 5000 })
  expect(calls()).toContain('open:a1')
  expect(app.layout('id:subagent-header-a1')).not.toBeNull()
  expect(app.layout('id:subagent-face-a1')).not.toBeNull()
  expect(text()).toContain('运行中')

  await app.type('id:subagent-steer-field-a1', '先看缓存键')
  await app.waitUntil(() => app.value('id:subagent-steer-field-a1') === '先看缓存键', { timeout: 5000 })
  await app.press('id:subagent-steer-submit-a1')
  await app.waitUntil(() => calls().includes('steer:a1:先看缓存键'), { timeout: 5000 })
  await app.waitUntil(() => app.value('id:subagent-steer-field-a1') === '', { timeout: 5000 })

  await app.press('id:subagent-stop-a1')
  await app.waitUntil(() => text().includes('确认停止'), { timeout: 5000 })
  expect(calls()).not.toContain('cancel:a1')
  await app.press('id:subagent-stop-a1')
  await app.waitUntil(() => calls().includes('cancel:a1'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('已完成'), { timeout: 5000 })
  expect(app.layout('id:subagent-stop-a1')).toBeNull()
  expect(app.layout('id:subagent-steer-dock-a1')).toBeNull()

  await app.waitUntil(() => app.layout('id:status-chip-ended') !== null, { timeout: 5000 })
  await app.press('label:关闭调研缓存路径')
  await app.waitUntil(() => app.layout('id:subagent-panel-a1') === null, { timeout: 5000 })
  await app.press('id:status-chip-ended')
  await app.waitUntil(() => app.layout('id:ended-card') !== null, { timeout: 5000 })
  await app.press('id:agent-row-a1')
  await app.waitUntil(() => app.layout('id:subagent-panel-a1') !== null, { timeout: 5000 })
}, 60_000)

test('status bar chips: todos, running tasks with stop, git files/branch/commit card', async () => {
  const app = await launch()
  const text = () => app.texts().join(' | ')
  const calls = () =>
    app
      .texts()
      .find(
        (entry) =>
          entry.includes('task:') ||
          entry.includes('review:') ||
          entry.includes('branch:') ||
          entry.includes('commit:'),
      ) ?? ''

  expect(app.layout('id:status-chip-todos')).not.toBeNull()
  await app.press('id:status-chip-todos')
  await app.waitUntil(() => app.layout('id:todo-card') !== null, { timeout: 5000 })
  expect(text()).toContain('调研缓存路径')
  expect(text()).toContain('写调研报告')
  await app.keyboard.press('Escape')
  await app.waitUntil(() => app.layout('id:todo-card') === null, { timeout: 5000 })

  expect(text()).toContain('2 运行中')
  await app.press('id:status-chip-running')
  await app.waitUntil(() => app.layout('id:running-card') !== null, { timeout: 5000 })
  expect(text()).toContain('构建缓存索引')
  await app.press('id:background-task-stop-bg-1')
  await app.waitUntil(() => calls().includes('task:bg-1'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('1 运行中'), { timeout: 5000 })
  await app.keyboard.press('Escape')
  await app.waitUntil(() => app.layout('id:running-card') === null, { timeout: 5000 })

  expect(text()).toContain('2 个文件变更')
  expect(text()).toContain('+12')
  expect(text()).toContain('-4')
  await app.press('id:status-chip-git')
  await app.waitUntil(() => app.layout('id:git-card') !== null, { timeout: 5000 })
  expect(text()).toContain('最近一次文件修改')
  expect(text()).toContain('Git · 测试项目')
  expect(text()).toContain('cache.ts')
  expect(text()).toContain('main')
  expect(text()).toContain('+12')

  await app.press('label:打开 src/cache.ts 的改动')
  await app.waitUntil(() => calls().includes('review:file:src/cache.ts'), { timeout: 5000 })

  await app.press('id:status-chip-git')
  await app.waitUntil(() => app.layout('id:git-card') !== null, { timeout: 5000 })
  await app.press('id:git-card-commit-push')
  await app.waitUntil(() => app.layout('id:git-commit-panel') !== null, { timeout: 5000 })
  await app.press('id:git-commit-suggest')
  await app.waitUntil(() => app.value('id:git-commit-message') === '更新 2 个文件', { timeout: 5000 })
  await app.press('id:git-commit-submit')
  await app.waitUntil(() => calls().includes('commit:更新 2 个文件:true:false'), { timeout: 5000 })

  await app.press('id:status-chip-git')
  await app.waitUntil(() => app.layout('id:git-card') !== null, { timeout: 5000 })
  await app.press('id:git-card-branch')
  await app.waitUntil(() => app.layout('id:git-branch-option-feat') !== null, { timeout: 5000 })
  await app.press('id:git-branch-option-feat')
  await app.waitUntil(() => calls().includes('branch:switch:feat'), { timeout: 5000 })
  await app.waitUntil(() => text().includes('feat'), { timeout: 5000 })
}, 60_000)
