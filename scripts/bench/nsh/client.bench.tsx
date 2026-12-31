// 该文件由 nsh test 壳导入执行，只能经 console 回传工作计数；位置不在测试目录内，按精确路径放开 noConsole。
import { expect, open, test } from 'nsh/test'

interface WorkCounts {
  readonly ops: number
  readonly commits: number
  readonly mountItems: number
  readonly layouts: number
  readonly textMeasures: number
}

interface Counters {
  readonly ops: number
  readonly commits: number
  readonly mountItems: number
  readonly layouts: number
  readonly textMeasures: number
}

const OPEN = { platform: 'windows', width: 1280, height: 800, reducedMotion: true, clock: {} } as const

function countersOf(counts: WorkCounts): Counters {
  return {
    ops: counts.ops,
    commits: counts.commits,
    mountItems: counts.mountItems,
    layouts: counts.layouts,
    textMeasures: counts.textMeasures,
  }
}

function deltaOf(before: WorkCounts, after: WorkCounts): Counters {
  return {
    ops: after.ops - before.ops,
    commits: after.commits - before.commits,
    mountItems: after.mountItems - before.mountItems,
    layouts: after.layouts - before.layouts,
    textMeasures: after.textMeasures - before.textMeasures,
  }
}

function emit(id: string, counters: Counters): void {
  console.log(`POIETICA_BENCH_CASE ${JSON.stringify({ id, counters })}`)
}

test('bench home mount', async () => {
  const app = await open('../../apps/desktop/__poietica_bench_home.tsx', OPEN)
  await app.waitFor('id:home', { timeout: 10000 })
  const counts = app.workCounts()
  expect(counts.mountItems).toBeGreaterThan(0)
  emit('home.mount', countersOf(counts))
})

test('bench sidebar list', async () => {
  const app = await open('../../apps/desktop/__poietica_bench_sidebar.tsx', OPEN)
  await app.waitFor('id:thread-t0', { timeout: 10000 })
  const mount = app.workCounts()
  emit('sidebar.mount', countersOf(mount))

  const beforeScroll = app.workCounts()
  await app.scroll('id:sidebar-content', 800)
  emit('sidebar.scroll', deltaOf(beforeScroll, app.workCounts()))

  const beforeSearch = app.workCounts()
  await app.press('label:搜索对话')
  await app.paste('id:threads-search', { text: '会话 1199' })
  await app.waitFor('text:/会话 1199/', { timeout: 10000 })
  await app.wait(100)
  emit('sidebar.search', deltaOf(beforeSearch, app.workCounts()))
  expect(app.shows('id:thread-t1199')).toBe(true)
})

test('bench thread transcript', async () => {
  const app = await open('../../apps/desktop/__poietica_bench_thread.tsx', OPEN)
  await app.waitFor('id:thread', { timeout: 10000 })
  await app.waitFor('text:/最后一条助手回复/', { timeout: 10000 })
  await app.waitFor('text:/就绪 ready c3 cmd1 q1/', { timeout: 10000 })
  await app.wait(100)
  const mount = app.workCounts()
  emit('thread.mount', countersOf(mount))

  const beforeScroll = app.workCounts()
  await app.scroll('id:thread-list', -1600)
  emit('thread.scroll', deltaOf(beforeScroll, app.workCounts()))

  await app.waitFor('id:thread-to-latest', { timeout: 5000 })
  await app.press('id:thread-to-latest')
  await app.waitFor('id:thread-to-latest', { state: 'gone', timeout: 5000 })

  const beforeStream = app.workCounts()
  for (let round = 1; round <= 4; round += 1) {
    await app.press('id:bench-stream')
    await app.waitFor(`text:/注入流式 ${round}/`, { timeout: 5000 })
  }
  await app.waitFor('text:/片段4-39/', { timeout: 5000 })
  await app.wait(100)
  emit('thread.stream', deltaOf(beforeStream, app.workCounts()))
})

test('bench long thread transcript', async () => {
  const app = await open('../../apps/desktop/__poietica_bench_long_thread.tsx', OPEN)
  await app.waitFor('id:thread', { timeout: 10000 })
  await app.waitFor('text:/最后一条助手回复/', { timeout: 10000 })
  await app.waitFor('text:/就绪 ready c3 cmd1 q1/', { timeout: 10000 })
  await app.wait(100)
  emit('thread.mountLong', countersOf(app.workCounts()))
})
