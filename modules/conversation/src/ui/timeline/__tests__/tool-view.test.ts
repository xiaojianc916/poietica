import { describe, expect, test } from 'bun:test'
import type { ToolRow } from '../model'
import { facetsOf, toolDiffStatOf } from '../tool-view'

function editRow(overrides: Partial<ToolRow> = {}): ToolRow {
  return {
    kind: 'tool',
    key: 'tool-1',
    turn: 1,
    toolCallId: 'call-1',
    name: 'apply_patch',
    state: 'done',
    ...overrides,
  }
}

describe('编辑工具的文件改动解析', () => {
  test('单文件结果从 details 的 path 与前后文本生成补丁和统计', () => {
    const row = editRow({
      input: { input: '*** Begin Patch\n*** End Patch' },
      output: {
        details: {
          path: 'docs/readme.md',
          oldText: 'a\nb\n',
          newText: 'a\nc\n',
          diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
        },
      },
    })
    const facets = facetsOf(row)

    expect(facets.diffs).toHaveLength(1)
    expect(facets.diffs[0]?.path).toBe('docs/readme.md')
    expect(facets.diffs[0]?.added).toBe(1)
    expect(facets.diffs[0]?.removed).toBe(1)
    expect(facets.diffs[0]?.patch).toContain('@@ -1,2 +1,2 @@')
    expect(toolDiffStatOf(row)).toEqual({ added: 1, removed: 1 })
  })

  test('多文件结果按文件拆成独立改动，汇总统计为各文件之和', () => {
    const row = editRow({
      name: 'edit',
      input: { input: 'patch' },
      output: {
        details: {
          diff: 'combined',
          perFileResults: [
            { path: 'src/a.ts', oldText: 'x\n', newText: 'y\n' },
            { path: 'src/b.md', oldText: 'm\nn\n', newText: 'm\n' },
          ],
        },
      },
    })
    const facets = facetsOf(row)

    expect(facets.diffs.map((file) => file.path)).toEqual(['src/a.ts', 'src/b.md'])
    expect(facets.diffs.map((file) => ({ added: file.added, removed: file.removed }))).toEqual([
      { added: 1, removed: 1 },
      { added: 0, removed: 1 },
    ])
    expect(facets.diffs[0]?.patch).toContain('--- src/a.ts')
    expect(facets.diffs[1]?.patch).toContain('--- src/b.md')
    expect(facets.patch).toBeNull()
    expect(toolDiffStatOf(row)).toEqual({ added: 1, removed: 2 })
  })

  test('快照被裁剪的文件仍按原始 diff 生成补丁与统计', () => {
    const row = editRow({
      output: {
        details: {
          perFileResults: [
            { path: 'src/kept.ts', oldText: 'a\n', newText: 'b\n' },
            { path: 'src/pruned.ts', diff: '@@ -1,2 +1,2 @@\n keep\n-drop\n+++counter\n', snapshotsPruned: true },
          ],
        },
      },
    })
    const facets = facetsOf(row)

    expect(facets.diffs.map((file) => file.path)).toEqual(['src/kept.ts', 'src/pruned.ts'])
    const pruned = facets.diffs[1]
    expect(pruned?.added).toBe(1)
    expect(pruned?.removed).toBe(1)
    expect(pruned?.patch.startsWith('--- src/pruned.ts\n+++ src/pruned.ts\n@@')).toBe(true)
  })

  test('未列入已知集合的工具采用输入在上、输出在下的 flow 面板', () => {
    const row = editRow({
      name: 'goal',
      input: { action: 'create', objective: '完成解谜游戏' },
      output: 'Goal: 完成解谜游戏\nStatus: active',
    })
    const facets = facetsOf(row)

    expect(facets.shape).toBe('flow')
    expect(facets.request).toContain('"action": "create"')
    expect(facets.response).toContain('Goal: 完成解谜游戏')
  })

  test('运行中的单文件编辑从输入参数推导改动', () => {
    const row = editRow({
      name: 'edit',
      state: 'running',
      input: { path: 'README.md', oldText: '# old\n', newText: '# new\n' },
    })
    const facets = facetsOf(row)

    expect(facets.diffs).toHaveLength(1)
    expect(facets.diffs[0]?.path).toBe('README.md')
    expect(toolDiffStatOf(row)).toEqual({ added: 1, removed: 1 })
  })
})
