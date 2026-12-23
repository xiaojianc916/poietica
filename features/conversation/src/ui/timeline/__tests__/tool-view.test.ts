import { describe, expect, test } from 'bun:test'
import type { ToolRow } from '../model'
import { facetsOf, toolDiffStatOf } from '../tool-view'

function toolRow(name: string, input: unknown, output?: unknown): ToolRow {
  return {
    kind: 'tool',
    key: 'turn:1:tool:1',
    turn: 1,
    toolCallId: 'call-1',
    name,
    state: 'done',
    input,
    ...(output === undefined ? {} : { output }),
  }
}

describe('toolDiffStatOf', () => {
  test('按编辑工具的逐文件结果统计增删行', () => {
    const row = toolRow(
      'edit',
      { path: 'src/a.ts' },
      {
        details: {
          perFileResults: [{ path: 'src/a.ts', oldText: 'one\ntwo\nthree\n', newText: 'one\nTWO\nthree\nfour\n' }],
        },
      },
    )
    expect(toolDiffStatOf(row)).toEqual({ added: 2, removed: 1 })
  })

  test('按 unified patch 统计增删行', () => {
    const patch = 'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n keep\n'
    expect(toolDiffStatOf(toolRow('apply_patch', { input: patch }))).toEqual({ added: 1, removed: 1 })
  })
})

describe('facetsOf', () => {
  test('带 ANSI 颜色的命令输出保持原文，不包代码围栏', () => {
    const output = '\u001b[31merror\u001b[0m: failed'
    const facets = facetsOf(toolRow('bash', { command: 'run' }, output))
    expect(facets.response).toBe(output)
  })
})
