import { describe, expect, test } from 'bun:test'
import type { TranscriptPage } from '@poietica/runtime/model'
import { lastTurnOrdinal, type OmpMessage, projectHistoryPage } from '../history'
import { assistant, assistantTexts, prompts, T0, toolCall, toolResult, user } from './fixtures/history'

const done = (message: OmpMessage, completedAt: number): OmpMessage => ({ ...message, completedAt: T0 + completedAt })
const resultAt = (id: string, content: unknown, at: number): OmpMessage => ({
  ...toolResult(id, content),
  timestamp: T0 + at,
})

const NOTICE_TEXT = [
  '<system-notice>',
  '2 background jobs have completed. Resume your work using the results below.',
  '',
  '── Job bg_1 (P="node_modules/.bun/x"; echo "=== buildSessionContext ===") ──',
  '=== buildSessionContext ===',
  'export function buildSessionContext(entries) {',
  '── Job bg_2 (grep -n tree src) ──',
  'src/session/tree.ts:12: export class SessionTree',
  '</system-notice>',
].join('\n')

const asyncResult = (at: number, content: unknown = NOTICE_TEXT): OmpMessage => ({
  role: 'custom',
  customType: 'async-result',
  content,
  display: true,
  attribution: 'agent',
  details: {
    meta: { source: { type: 'report', value: 'background job delivery' } },
    jobs: [
      { jobId: 'bg_1', type: 'bash', status: 'completed' },
      { jobId: 'bg_2', type: 'bash', status: 'completed' },
    ],
  },
  timestamp: T0 + at,
})

const reported: OmpMessage[] = [
  user('omp的会话树有什么用？', 0),
  done(toolCall('c1', 'bash', { command: 'P=node_modules/.bun/x; echo ...', async: true }, 1_000), 2_000),
  resultAt('c1', 'Background job bg_1 started', 2_500),
  done(toolCall('c2', 'bash', { command: 'grep -n tree src', async: true }, 3_000), 4_000),
  resultAt('c2', 'Background job bg_2 started', 4_500),
  user('快点啊', 2_000),
  done(assistant('等两条命令跑完', 6_000), 8_000),
  asyncResult(30_000),
  done(toolCall('c3', 'read', { path: 'src/session/tree.ts' }, 31_000), 32_000),
  resultAt('c3', 'export class SessionTree', 33_000),
  done(assistant('会话树记录每一次分叉……', 34_000), 60_000),
]

function allText(page: TranscriptPage): string {
  return JSON.stringify(page.items)
}

function shape(page: TranscriptPage) {
  return page.items.flatMap((item) =>
    item.kind === 'turn' ? [{ prompt: item.prompt, frames: item.steps.flatMap((s) => s.frames.flatMap(labelOf)) }] : [],
  )
}

type Frame = Extract<TranscriptPage['items'][number], { kind: 'turn' }>['steps'][number]['frames'][number]

function labelOf(f: Frame): string[] {
  if (f.kind === 'tool') return [`tool:${f.name}`]
  if (f.kind !== 'text') return [f.kind]
  return f.role === 'user' && f.origin === undefined ? [] : [`${f.role}:${f.text}`]
}

describe('omp 的系统通知不上屏（R-25）', () => {
  test('截图那一轮：后台任务的完成通知不画成助手正文，插话照旧是插话、只有一轮', () => {
    const page = projectHistoryPage(reported, null)
    expect(page.items.length).toBe(1)
    expect(prompts(page)).toEqual(['omp的会话树有什么用？'])
    expect(assistantTexts(page)).toEqual(['等两条命令跑完', '会话树记录每一次分叉……'])
    const text = allText(page)
    expect(text).not.toContain('background jobs have completed')
    expect(text).not.toContain('buildSessionContext')
    expect(text).not.toContain('system-notice')
    expect(shape(page)[0]?.frames).toEqual([
      'tool:bash',
      'tool:bash',
      'user:快点啊',
      'assistant:等两条命令跑完',
      'tool:read',
      'assistant:会话树记录每一次分叉……',
    ])
    expect(lastTurnOrdinal(reported)).toBe(1)
  })

  test('其他系统通知同样不上屏：受管进程退出、迟到的 LSP 诊断、任何包在 harness 标签里的 custom 正文', () => {
    const notices: OmpMessage[] = [
      {
        role: 'custom',
        customType: 'launch-completion',
        content: 'Supervised process dev exited (code 0)',
        display: true,
        attribution: 'agent',
        timestamp: T0 + 3_000,
      },
      {
        role: 'custom',
        customType: 'lsp-late-diagnostic',
        content: 'Late diagnostics for a.ts: 1 error',
        display: true,
        attribution: 'agent',
        timestamp: T0 + 4_000,
      },
      {
        role: 'custom',
        customType: 'some-future-notice',
        content: '  <system-reminder>\nkeep going\n</system-reminder>',
        display: true,
        attribution: 'agent',
        timestamp: T0 + 5_000,
      },
    ]
    const page = projectHistoryPage(
      [user('跑起来', 0), done(assistant('跑着', 1_000), 2_000), ...notices, done(assistant('好了', 6_000), 7_000)],
      null,
    )
    expect(page.items.length).toBe(1)
    expect(assistantTexts(page)).toEqual(['跑着', '好了'])
    const text = allText(page)
    expect(text).not.toContain('exited')
    expect(text).not.toContain('Late diagnostics')
    expect(text).not.toContain('keep going')
  })
})
