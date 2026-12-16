import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 时间线状态行夹具：真实 ThreadSession + 假 Core。一页里放压缩标记、自动重试帧、错误/告警提示帧，
 * 顶部按钮推进量（重试失败/恢复、压缩开始/收尾），验证原地改写与恢复后撤掉。
 */

const THREAD = 'status-thread'

function basePage() {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '检查状态行',
        attachmentIds: [] as string[],
        steps: [
          {
            stepId: 's0',
            state: 'running',
            frames: [
              { kind: 'text', frameId: 'reply-1', role: 'assistant', text: '先看看压缩与重试。' },
              {
                kind: 'notice',
                frameId: 'retry-1',
                level: 'warning',
                source: 'auto_retry',
                message: '正在重试 1/5',
                detail: { retry: { state: 'running', attempt: 1, maxAttempts: 5, errors: ['连接超时'] } },
              },
              {
                kind: 'notice',
                frameId: 'err-1',
                level: 'error',
                message: '模型 x/y 不可用。可选：a、b、c',
              },
              {
                kind: 'notice',
                frameId: 'warn-1',
                level: 'warning',
                message: '已经接近上下文上限',
              },
              { kind: 'notice', frameId: 'info-1', level: 'info', message: '不应出现的信息' },
            ],
          },
        ],
      },
      {
        kind: 'marker',
        markerId: 'compaction-1',
        marker: 'compaction',
        payload: {
          state: 'completed',
          action: 'context-full',
          tokensBefore: 39900,
          tokensAfter: 23700,
          summary: '## 早先摘要\n\n前两轮的要点。',
        },
      },
      {
        kind: 'marker',
        markerId: 'compaction-2',
        marker: 'compaction',
        payload: { state: 'failed', action: 'handoff', error: '模型拒绝' },
      },
    ],
    interactions: [],
    hasMoreOlder: false,
  }
}

type Listener = (params: unknown) => void

class StatusCore {
  readonly listeners = new Map<string, Set<Listener>>()
  seq = 0
  readonly pushCount = signal(0)

  on(method: string, listener: Listener): () => void {
    const held = this.listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.listeners.set(method, held)
    return () => held.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.listeners.get(method) ?? []) listener(params)
  }

  push(events: readonly unknown[]): void {
    this.seq += 1
    this.pushCount.update((value) => value + 1)
    this.emit('timeline.events', { threadId: THREAD, agentId: 'main', epoch: 1, seq: this.seq, events })
  }

  async request(method: string): Promise<unknown> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: basePage(), submissions: [] }
    }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    throw new Error(`status fixture: ${method}`)
  }
}

function StatusApp() {
  const core = new StatusCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  const retryFrame = (next: { state: string; attempt: number; maxAttempts: number; errors: string[] }) => ({
    kind: 'notice',
    frameId: 'retry-1',
    level: next.state === 'failed' ? 'error' : 'warning',
    source: 'auto_retry',
    message: 'retry',
    detail: { retry: next },
  })

  const buttons: readonly (readonly [string, string, () => void])[] = [
    [
      'status-retry-fail',
      '重试失败',
      () =>
        core.push([
          {
            type: 'notice.raised',
            durability: 'committed',
            turnId: 't1',
            stepId: 's0',
            frame: retryFrame({
              state: 'failed',
              attempt: 5,
              maxAttempts: 5,
              errors: ['连接超时', '连接超时', '证书错误'],
            }),
          },
        ]),
    ],
    [
      'status-retry-recover',
      '重试恢复',
      () =>
        core.push([
          {
            type: 'notice.raised',
            durability: 'committed',
            turnId: 't1',
            stepId: 's0',
            frame: retryFrame({
              state: 'recovered',
              attempt: 5,
              maxAttempts: 5,
              errors: ['连接超时', '连接超时', '证书错误'],
            }),
          },
        ]),
    ],
    [
      'status-compaction-start',
      '压缩开始',
      () =>
        core.push([
          {
            type: 'context.compacted',
            durability: 'committed',
            item: {
              kind: 'marker',
              markerId: 'compaction-live-1',
              marker: 'compaction',
              payload: { state: 'running' },
            },
          },
        ]),
    ],
    [
      'status-compaction-finish',
      '压缩完成',
      () =>
        core.push([
          {
            type: 'context.compacted',
            durability: 'committed',
            item: {
              kind: 'marker',
              markerId: 'compaction-live-1',
              marker: 'compaction',
              payload: { state: 'completed', tokensBefore: 1000, tokensAfter: 500, summary: '收尾摘要' },
            },
          },
        ]),
    ],
  ]

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 900 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 6, flexShrink: 0 }}>
          <Each of={buttons} key={(item) => item[0]}>
            {(button) => (
              <View
                testID={button()[0]}
                role="button"
                onPress={() => button()[2]()}
                style={{ paddingHorizontal: 6, paddingVertical: 3, backgroundColor: '#e8e8e8ff', borderRadius: 4 }}
              >
                <Text style={{ fontSize: 11 }}>{button()[1]}</Text>
              </View>
            )}
          </Each>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView session={session} title="状态行测试" workspaceName="poietica" error={null} />
        </View>
      </View>
    </Window>
  )
}

mount(StatusApp)
