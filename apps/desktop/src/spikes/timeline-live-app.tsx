import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 动态转录夹具：真实 ThreadSession + 可逐事件推进的假 Core。只用于 NSH 测试复现发送、思考流、工具展开与异常停止。
 * 产品界面的固定像素基准仍归 thread-app.tsx；这里多一条顶部调试条用来触发事件。
 */

const THREAD = 'live-thread'

function basePage() {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't0',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '先读一下旧问题',
        attachmentIds: [] as string[],
        steps: [
          {
            stepId: 's0',
            state: 'completed',
            frames: [{ kind: 'text', frameId: 'old-reply', role: 'assistant', text: '旧回答在这里。' }],
          },
        ],
      },
    ],
    interactions: [],
    hasMoreOlder: false,
  }
}

type Listener = (params: unknown) => void

class LiveCore {
  readonly listeners = new Map<string, Set<Listener>>()
  seq = 0
  page = basePage()
  submissions: unknown[] = []
  lastSubmit: { readonly clientTurnId: string; readonly text: string } | null = null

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
    this.emit('timeline.events', { threadId: THREAD, agentId: 'main', epoch: 1, seq: this.seq, events })
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: this.page, submissions: [] }
    }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    if (method === 'turns.submit') {
      const input = params as { clientTurnId: string; text: string; attachmentIds?: readonly string[] }
      this.lastSubmit = { clientTurnId: input.clientTurnId, text: input.text }
      const submission = {
        clientTurnId: input.clientTurnId,
        threadId: THREAD,
        text: input.text,
        origin: 'user',
        status: 'pending',
        turnId: null,
        error: null,
        rev: 1,
        createdAt: Date.now(),
        attachments: (input.attachmentIds ?? []).map((id, index) => ({
          id,
          name: index === 0 ? 'notes.pdf' : 'chart.png',
          mime: index === 0 ? 'application/pdf' : 'image/png',
          kind: index === 0 ? 'file' : 'image',
          size: 1024,
          previewUrl: null,
        })),
        skills: [],
      }
      this.emit('submissions.changed', { threadId: THREAD, submission })
      return { submission }
    }
    if (method === 'attachments.get') {
      const { attachmentId } = params as { attachmentId?: string }
      if (attachmentId === 'hist-img') {
        return {
          id: 'hist-img',
          name: 'history.png',
          mime: 'image/png',
          kind: 'image',
          size: 68,
          previewUrl: null,
          sha256: 'hist-sha',
        }
      }
      return { id: 'hist-1', name: 'history.pdf', mime: 'application/pdf', kind: 'file', size: 42, previewUrl: null }
    }
    throw new Error(`live fixture: ${method}`)
  }
}

function LiveApp() {
  const core = new LiveCore()
  const previewReader = async (attachment: { readonly sha256?: string }): Promise<string | undefined> =>
    Promise.resolve(
      attachment.sha256 === 'hist-sha'
        ? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        : undefined,
    )
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined }, previewReader)
  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  const startTurn = (turnId: string, ordinal: number, prompt: string): void => {
    core.push([
      {
        type: 'run.started',
        durability: 'committed',
        turnId,
        run: { kind: 'turn', turnId, ordinal, state: 'running', origin: { kind: 'user' }, prompt, steps: [] },
      },
    ])
  }
  const frame = (type: string, turnId: string, value: unknown): void => {
    core.push([{ type, durability: 'committed', turnId, frame: value }])
  }
  const delta = (turnId: string, frameId: string, channel: string, offset: number | undefined, text: string): void => {
    core.push([
      {
        type: 'item.delta',
        durability: 'ephemeral',
        turnId,
        frameId,
        channel,
        ...(offset === undefined ? {} : { offset }),
        text,
      },
    ])
  }
  const completeRun = (turnId: string, outcome: string, durationMs?: number): void => {
    core.push([
      {
        type: 'run.completed',
        durability: 'committed',
        runId: turnId,
        outcome,
        ...(durationMs === undefined ? {} : { durationMs }),
      },
    ])
  }

  const thoughtStart = (turnId: string, frameId: string): void => {
    frame('item.started', turnId, { kind: 'thinking', frameId, text: '' })
  }
  const thoughtDone = (turnId: string, frameId: string, text: string): void => {
    frame('item.completed', turnId, { kind: 'thinking', frameId, text })
  }
  const toolStart = (turnId: string, frameId: string, name: string, input: unknown): void => {
    frame('item.started', turnId, { kind: 'tool', frameId, toolCallId: frameId, name, state: 'running', input })
  }
  const toolDone = (turnId: string, frameId: string, name: string, input: unknown, output: unknown): void => {
    frame('item.completed', turnId, { kind: 'tool', frameId, toolCallId: frameId, name, state: 'done', input, output })
  }
  const thought =
    '让我先仔细阅读项目里的布局常量和排版基准，然后再核对侧栏、页头和输入卡的每一处间距，确保这次复刻和原来完全一致，不要留下任何看起来差不多的偏差。'
  const reply = '这是流式回答的第一段，马上还会有第二段。'

  const buttons: readonly (readonly [string, string, () => void])[] = [
    ['live-send', '发送新消息', () => void session.send('新消息')],
    [
      'live-send-attached',
      '发送带附件消息',
      () =>
        void session.send(
          '带附件的问题',
          'turn',
          ['att-1', 'att-2'],
          new Map([
            [
              'att-2',
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            ],
          ]),
        ),
    ],
    [
      'live-start-attached',
      '附件轮开始',
      () => {
        const last = core.lastSubmit
        if (last === null) return
        core.push([
          {
            type: 'run.started',
            durability: 'committed',
            turnId: 't-att',
            run: {
              kind: 'turn',
              turnId: 't-att',
              ordinal: 2,
              state: 'running',
              origin: { kind: 'user' },
              prompt: last.text,
              clientTurnId: last.clientTurnId,
              steps: [],
            },
          },
        ])
      },
    ],
    [
      'live-load-history-attachments',
      '重读带附件历史',
      () => {
        core.page = {
          ...basePage(),
          items: [{ ...basePage().items[0], attachmentIds: ['hist-1', 'hist-img'] }],
        }
        core.emit('core.ready', {})
      },
    ],
    ['live-start', '开始第二轮', () => startTurn('t2', 2, '第二个问题')],
    ['live-thought-start', '思考开始', () => thoughtStart('t2', 'think-2')],
    ['live-thought-delta', '思考写入', () => delta('t2', 'think-2', 'thinking', 0, thought)],
    ['live-thought-done', '思考完成', () => thoughtDone('t2', 'think-2', thought)],
    ['live-tool1', '工具一运行', () => toolStart('t2', 'tool-1', 'bash', { command: 'git status --short' })],
    ['live-tool2', '工具二运行', () => toolStart('t2', 'tool-2', 'read', { file_path: 'AGENTS.md' })],
    [
      'live-tools-done',
      '工具完成',
      () => {
        toolDone('t2', 'tool-1', 'bash', { command: 'git status --short' }, ' M README.md')
        toolDone('t2', 'tool-2', 'read', { file_path: 'AGENTS.md' }, '# 规则')
      },
    ],
    [
      'live-reply-start',
      '回答开始',
      () => frame('item.started', 't2', { kind: 'text', frameId: 'reply-2', role: 'assistant', text: '' }),
    ],
    ['live-reply-one', '回答第一段', () => delta('t2', 'reply-2', 'text', 0, reply)],
    [
      'live-reply-two',
      '回答第二段',
      () => delta('t2', 'reply-2', 'text', reply.length, '\n\n- 第二段带了列表\n- 还有第二项'),
    ],
    [
      'live-reply-done',
      '回答完成',
      () =>
        frame('item.completed', 't2', {
          kind: 'text',
          frameId: 'reply-2',
          role: 'assistant',
          text: `${reply}\n\n- 第二段带了列表\n- 还有第二项`,
        }),
    ],
    ['live-finish', '第二轮完成', () => completeRun('t2', 'completed', 4200)],
    ['live-cancel-start', '开始第三轮', () => startTurn('t3', 3, '会被停掉的问题')],
    [
      'live-cancel-thought',
      '第三轮思考',
      () => {
        thoughtStart('t3', 'think-3')
        delta('t3', 'think-3', 'thinking', 0, '又要跑命令了。')
        thoughtDone('t3', 'think-3', '又要跑命令了。')
      },
    ],
    [
      'live-cancel-tools',
      '第三轮工具',
      () => {
        toolStart('t3', 'tool-3', 'bash', { command: 'echo 第一' })
        toolStart('t3', 'tool-4', 'bash', { command: 'echo 第二' })
      },
    ],
    ['live-cancel', '第三轮被停止', () => completeRun('t3', 'cancelled')],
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
          <ThreadView session={session} title="动态转录测试" workspaceName="poietica" error={null} />
        </View>
      </View>
    </Window>
  )
}

mount(LiveApp)
