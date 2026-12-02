import { describe, expect, test } from 'bun:test'
import type { DiffFile } from '@poietica/design-system/diff'
import { waitFor } from '@poietica/test-kit'
import type { GitStatus, ReviewFile } from '../../contract'
import { createReviewStore, type ReviewBase, type ReviewGateway, type ReviewStore } from '../review-store'

const STATUS: GitStatus = {
  ahead: 0,
  behind: 0,
  branch: 'main',
  detachedAt: null,
  isRepo: true,
  staged: [],
  unstaged: [],
  upstream: null,
  upstreamStat: null,
}

interface Fixture {
  readonly gateway: ReviewGateway
  readonly calls: {
    readonly commit: { message: string; stageAll: boolean }[]
    readonly patch: { base: ReviewBase; path: string }[]
    readonly review: ReviewBase[]
    pushes: number
  }
  deferPatch: boolean
  failPatch: boolean
  failReview: boolean
  files: ReviewFile[]
  patch: string
  pending: ((value: string) => void) | null
}

function fixture(): Fixture {
  const held: Fixture = {
    calls: { commit: [], patch: [], pushes: 0, review: [] },
    deferPatch: false,
    failPatch: false,
    failReview: false,
    files: [
      {
        additions: 300,
        binary: false,
        change: 'untracked',
        deletions: 0,
        oldPath: null,
        path: 'new.ts',
      },
    ],
    gateway: {
      commit: async (request) => {
        held.calls.commit.push(request)
        return {}
      },
      push: async () => {
        held.calls.pushes += 1
        return {}
      },
      filePatch: async (base, path) => {
        held.calls.patch.push({ base, path })
        if (held.deferPatch) {
          return new Promise<string>((resolve) => {
            held.pending = resolve
          })
        }
        if (held.failPatch) throw new Error('补丁读不到')
        return held.patch
      },
      review: async (base) => {
        held.calls.review.push(base)
        if (held.failReview) throw new Error('清单读不到')
        return {
          branches: ['main'],
          changes: held.files,
          staged: [],
          status: STATUS,
        }
      },
      watch: async () => async () => undefined,
      workspaceId: 'one',
    },
    patch: 'first',
    pending: null,
  }
  return held
}

function storeOf(gateway: ReviewGateway, report = throwing): ReviewStore {
  return createReviewStore({
    derive: async (patch): Promise<readonly DiffFile[]> => [
      {
        binary: false,
        path: 'new.ts',
        rows: [
          {
            at: 0,
            hidden: [],
            kind: 'added',
            lines: 0,
            number: 1,
            pieces: [{ at: 0, color: null, emphasis: false, text: patch }],
            text: patch,
          },
        ],
        stat: { added: 1, removed: 0 },
      },
    ],
    gateway,
    report,
  })
}

function throwing(code: string, { cause }: { readonly cause: unknown }): void {
  throw new Error(`${code}: ${String(cause)}`)
}

function ready(
  store: ReviewStore,
): Extract<ReturnType<ReviewStore['store']['getState']>['reading'], { phase: 'ready' }> {
  const reading = store.store.getState().reading
  if (reading.phase !== 'ready') throw new Error('清单还没有读好')
  return reading
}

describe('审查清单与按需补丁', () => {
  test('清单回到非零统计后不会继续复用旧零值，展开与折叠也不改数字', async () => {
    const held = fixture()
    held.files = [{ ...held.files[0]!, additions: 0 }]
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      expect(ready(store).stat).toEqual({ added: 0, removed: 0 })

      held.files = [{ ...held.files[0]!, additions: 300 }]
      store.refresh()
      await waitFor(() => ready(store).stat.added === 300)

      store.openFile('new.ts')
      await waitFor(() => ready(store).files[0]?.rows.length === 1)
      expect(ready(store).files[0]?.stat).toEqual({ added: 300, removed: 0 })
      expect(ready(store).stat).toEqual({ added: 300, removed: 0 })

      store.toggleFile('new.ts')
      expect(ready(store).files[0]?.stat).toEqual({ added: 300, removed: 0 })
      await waitFor(() => ready(store).files[0]?.rows.length === 0)
    } finally {
      stop()
    }
  })

  test('清单刷新后已展开补丁重读一次；折叠保留缓存，不反复取补丁', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      store.openFile('new.ts')
      await waitFor(() => ready(store).files[0]?.rows[0]?.text === 'first')
      expect(held.calls.patch.map((call) => call.path)).toEqual(['new.ts'])

      store.toggleFile('new.ts')
      store.openFile('new.ts')
      expect(held.calls.patch.map((call) => call.path)).toEqual(['new.ts'])

      held.patch = 'second'
      store.refresh()
      await waitFor(() => ready(store).files[0]?.rows[0]?.text === 'second')
      expect(held.calls.patch.map((call) => call.path)).toEqual(['new.ts', 'new.ts'])
      expect(ready(store).files[0]?.stat).toEqual({ added: 300, removed: 0 })
    } finally {
      stop()
    }
  })

  test('只改草稿或筛选时不换清单对象：卡片靠这一条跳过重渲', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      const before = ready(store).files
      store.setDraft('写到一半')
      store.setQuery('new')
      store.setSplitter('drag')
      expect(ready(store).files).toBe(before)
      expect(held.calls.patch).toEqual([])
    } finally {
      stop()
    }
  })

  test('收起再展开一张卡不换别的卡的对象：折叠回原状时对象身份也回到原样', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      const before = ready(store).files[0]

      store.openFile('new.ts')
      await waitFor(() => ready(store).files[0]?.rows.length === 1)
      expect(ready(store).files[0]).not.toBe(before)

      store.toggleFile('new.ts')
      expect(ready(store).files[0]).toBe(before)
    } finally {
      stop()
    }
  })

  test('比较基准透传到清单与补丁：index 不是 HEAD 的别名', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      expect(held.calls.review.every((base) => base === 'HEAD')).toBe(true)

      store.setBase('index')
      await waitFor(() => held.calls.review.includes('index'))
      expect(store.store.getState().base).toBe('index')

      store.openFile('new.ts')
      await waitFor(() => ready(store).files[0]?.rows.length === 1)
      expect(held.calls.patch).toEqual([{ base: 'index', path: 'new.ts' }])
    } finally {
      stop()
    }
  })

  test('补丁读失败只标记这一份；重开这张卡会重试', async () => {
    const held = fixture()
    held.failPatch = true
    const store = storeOf(held.gateway, () => undefined)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      store.openFile('new.ts')
      await waitFor(() => store.store.getState().patches.get('new.ts') === 'failed')
      expect(ready(store).files[0]?.rows.length).toBe(0)

      held.failPatch = false
      store.toggleFile('new.ts')
      store.openFile('new.ts')
      await waitFor(() => ready(store).files[0]?.rows.length === 1)
      expect(store.store.getState().patches.get('new.ts')).toBeUndefined()
    } finally {
      stop()
    }
  })

  test('折叠全部打断在途补丁后，再展开全部仍会重新取', async () => {
    const held = fixture()
    held.deferPatch = true
    const store = storeOf(held.gateway, () => undefined)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      store.openFile('new.ts')
      await waitFor(() => held.pending !== null)

      store.setAllOpen(false)
      held.deferPatch = false
      held.pending?.('first')
      /* 让在途请求走完「已收起 → 丢弃」那一步，attempted 才会放开这一份。 */
      await new Promise((resolve) => setTimeout(resolve, 0))

      store.setAllOpen(true)
      await waitFor(() => held.calls.patch.length === 2)
      await waitFor(() => ready(store).files[0]?.rows.length === 1)
    } finally {
      stop()
    }
  })

  test('提交只认草稿或自动消息，空消息不会发给 git', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      store.setDraft('修好了')
      store.commit()
      await waitFor(() => held.calls.commit.length === 1)
      expect(held.calls.commit[0]).toEqual({ message: '修好了', stageAll: true })
      await waitFor(() => store.store.getState().draft === '')

      store.commit()
      await waitFor(() => held.calls.commit.length === 2)
      expect(held.calls.commit[1]?.message).toBe('update new.ts')
    } finally {
      stop()
    }
  })

  test('提交并推送先提交再推送；单独的推送不改草稿', async () => {
    const held = fixture()
    const store = storeOf(held.gateway)
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      store.setDraft('同步一下')
      store.commit(true)
      await waitFor(() => held.calls.pushes === 1)
      expect(held.calls.commit[0]).toEqual({ message: '同步一下', stageAll: true })
      expect(held.calls.pushes).toBe(1)

      store.push()
      await waitFor(() => held.calls.pushes === 2)
      expect(held.calls.commit).toHaveLength(1)
    } finally {
      stop()
    }
  })

  test('清单读不到时清空读数，复制命令交回空串并报一次', async () => {
    const held = fixture()
    const codes: string[] = []
    const store = storeOf(held.gateway, (code) => {
      codes.push(code)
    })
    const stop = store.start()
    try {
      await waitFor(() => store.store.getState().reading.phase === 'ready')
      held.failReview = true
      store.refresh()
      await waitFor(() => store.store.getState().reading.phase === 'unreadable')
      expect(await store.applyCommand()).toBe('')
      expect(codes).toContain('GIT_CHANGES_UNREADABLE')
    } finally {
      stop()
    }
  })
})
