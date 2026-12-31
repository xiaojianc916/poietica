import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui'
import { effect, mount, signal, Text, View } from 'nsh'

const THREAD_ID = 'bench-thread'
const LAST_TEXT = '最后一条助手回复。'
const TOOL_OUTPUT = 'ok'

interface FakeListener {
  readonly method: string
  readonly listener: (params: unknown) => void
}

interface FakeEvent {
  readonly type: string
  readonly durability: 'ephemeral'
  readonly turnId: string
  readonly stepId: string
  readonly frameId: string
  readonly channel: 'text'
  readonly offset: number
  readonly text: string
}

export function mountThreadBench(turnCount: number): void {
  const LAST_FRAME = `a-${turnCount}`

  function frameSetOf(turn: number): readonly Record<string, unknown>[] {
    const frames: Record<string, unknown>[] = [
      { kind: 'thinking', frameId: `th-${turn}`, text: `第 ${turn} 轮思考：先确认代码路径，再执行测试命令。` },
      {
        kind: 'tool',
        frameId: `tool-${turn}`,
        toolCallId: `tool-${turn}`,
        name: 'bash',
        state: 'done',
        input: { command: `bun test ${turn}` },
        output: TOOL_OUTPUT,
      },
    ]
    if (turn === turnCount) {
      frames.push({ kind: 'text', role: 'assistant', frameId: LAST_FRAME, text: LAST_TEXT })
    } else {
      frames.push({
        kind: 'text',
        role: 'assistant',
        frameId: `a-${turn}`,
        text: `第 ${turn} 轮回复：已检查第 ${turn} 组改动，测试通过，继续下一轮。`,
      })
    }
    return frames
  }

  function pageOf(): Record<string, unknown> {
    const items = Array.from({ length: turnCount }, (_, index) => {
      const turn = index + 1
      return {
        kind: 'turn',
        turnId: `t${turn}`,
        ordinal: turn,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: `第 ${turn} 轮问题：请检查并验证 module-${turn} 的行为。`,
        steps: [
          {
            kind: 'step',
            stepId: `t${turn}.0`,
            turnId: `t${turn}`,
            ordinal: 0,
            state: 'completed',
            frames: frameSetOf(turn),
          },
        ],
      }
    })
    return {
      items,
      interactions: [],
      tasks: [],
      todos: [],
      attachments: [],
      prompts: [],
      meta: {},
      hasMoreOlder: false,
      outline: [],
    }
  }

  class FakeCore {
    #listeners: FakeListener[] = []
    #seq = 0

    request<T>(method: string, _params: unknown = {}): Promise<T> {
      switch (method) {
        case 'timeline.subscribe':
          return Promise.resolve({
            page: pageOf(),
            epoch: 1,
            seq: 0,
            submissions: [],
          } as T)
        case 'controls.get':
          return Promise.resolve({
            model: {
              current: { provider: 'bench', id: 'bench-model' },
              choices: [{ ref: { provider: 'bench', id: 'bench-model' }, label: '基准模型' }],
            },
            thinking: { current: 'medium', choices: [{ id: 'medium', label: '标准' }] },
            posture: 'auto-edit',
            planMode: false,
            goal: null,
            available: { plan: false, goal: false },
            context: null,
          } as T)
        case 'commands.list':
          return Promise.resolve({
            commands: [{ name: 'compact', aliases: [], description: null, hint: null, source: 'builtin' }],
          } as T)
        case 'queue.get':
          return Promise.resolve({
            items: [{ id: 'q1', text: '排队消息', deliverAs: 'followUp', createdAt: 1, attachments: [] }],
          } as T)
        case 'timeline.unsubscribe':
        case 'timeline.catchUp':
          return Promise.resolve({} as T)
        default:
          return Promise.reject(new Error(`FakeCore 未实现 ${method}`))
      }
    }

    on(method: string, listener: (params: unknown) => void): () => void {
      const entry: FakeListener = { method, listener }
      this.#listeners.push(entry)
      return () => {
        this.#listeners = this.#listeners.filter((item) => item !== entry)
      }
    }

    emit(method: string, params: unknown): void {
      for (const entry of this.#listeners) {
        if (entry.method === method) entry.listener(params)
      }
    }

    nextSeq(): number {
      this.#seq += 1
      return this.#seq
    }
  }

  function BenchThread() {
    const core = new FakeCore()
    const session = new ThreadSession(core, THREAD_ID)
    effect(() => {
      void session.start()
      return () => session.dispose()
    })

    const rounds = signal(0)
    let offset = LAST_TEXT.length
    const injectStream = (): void => {
      const round = rounds() + 1
      const events: FakeEvent[] = []
      for (let index = 0; index < 40; index += 1) {
        const text = `片段${round}-${index}`
        events.push({
          type: 'item.delta',
          durability: 'ephemeral',
          turnId: `t${turnCount}`,
          stepId: `t${turnCount}.0`,
          frameId: LAST_FRAME,
          channel: 'text',
          offset,
          text,
        })
        offset += text.length
      }
      core.emit('timeline.events', {
        threadId: THREAD_ID,
        agentId: 'main',
        epoch: 1,
        seq: core.nextSeq(),
        events,
      })
      rounds.set(round)
    }

    return (
      <View style={{ width: 1280, height: 800, flex: 1, flexDirection: 'column' }}>
        <View style={{ height: 32, flexShrink: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }}>
          <Text testID="bench-stream" onPress={injectStream}>
            {() => `注入流式 ${rounds()}`}
          </Text>
          <Text testID="bench-state">
            {() =>
              `就绪 ${session.status()} c${session.controls().length} cmd${session.commands().length} q${session.queue().length}`
            }
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView session={session} title="基准对话" workspaceName="poietica" error={null} />
        </View>
      </View>
    )
  }

  mount(BenchThread)
}
