import {
  SideSession,
  type SideTopicView,
  type SideTurnView,
  ThreadSession,
} from '@poietica/feature-conversation/ui-nsh'
import { AuxiliaryChatPanel } from '@poietica/feature-conversation/ui-nsh/auxiliary'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 辅助对话夹具：假 Core 推 side.topic / side.delta / side.notice，验证流式拼接、停止、重问与放进输入框。 */

interface AskParams {
  readonly threadId: string
  readonly question: string
  readonly topicId: string | null
}

class FakeSideCore {
  readonly topics: SideTopicView[] = []
  readonly asks: { question: string; topicId: string | null }[] = []
  readonly #listeners = new Map<string, Set<(params: unknown) => void>>()
  #seq = 0

  constructor() {
    this.topics.push({
      id: 't0',
      leafId: null,
      turns: [{ question: '旧问题', answer: '旧答案', status: 'complete', createdAt: 1, updatedAt: 2, error: null }],
    })
    this.#seq = 1
  }

  on(method: string, listener: (params: unknown) => void): () => void {
    const set = this.#listeners.get(method) ?? new Set()
    set.add(listener)
    this.#listeners.set(method, set)
    return () => set.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params)
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    switch (method) {
      case 'side.list':
        return { topics: this.#clone() } as T
      case 'side.ask':
        return { topic: this.#ask(params as AskParams) } as T
      case 'side.cancel':
        return { cancelled: this.#cancel() } as T
      case 'side.subscribe':
      case 'side.unsubscribe':
        return {} as T
      default:
        return {} as T
    }
  }

  pushDelta(delta: string): void {
    const found = this.#running()
    if (found === undefined) return
    const turn = found.topic.turns[found.index] as SideTurnView
    this.emit('side.delta', {
      threadId: 'thread-1',
      topicId: found.topic.id,
      turn: found.index,
      offset: turn.answer.length,
      delta,
      epoch: 1,
      seq: 1,
    })
  }

  finish(answer: string): void {
    const found = this.#running()
    if (found === undefined) return
    const turns = found.topic.turns.map((turn, index) =>
      index === found.index ? { ...turn, answer, status: 'complete' as const, updatedAt: 5 } : turn,
    )
    const topic = { ...found.topic, turns }
    this.topics.splice(this.topics.indexOf(found.topic), 1, topic)
    this.emit('side.topic', { threadId: 'thread-1', topic })
  }

  notice(message: string): void {
    this.emit('side.notice', { threadId: 'thread-1', message })
  }

  #clone(): SideTopicView[] {
    return this.topics.map((topic) => ({ ...topic, turns: topic.turns.map((turn) => ({ ...turn })) }))
  }

  #running(): { topic: SideTopicView; index: number } | undefined {
    for (const topic of this.topics) {
      const index = topic.turns.findIndex((turn) => turn.status === 'running')
      if (index >= 0) return { topic, index }
    }
    return undefined
  }

  #ask(params: AskParams): SideTopicView {
    this.asks.push({ question: params.question, topicId: params.topicId })
    const turn: SideTurnView = {
      question: params.question,
      answer: '',
      status: 'running',
      createdAt: 3,
      updatedAt: 3,
      error: null,
    }
    const existing = params.topicId === null ? undefined : this.topics.find((topic) => topic.id === params.topicId)
    if (existing === undefined) {
      const topic: SideTopicView = { id: `t${String(this.#seq++)}`, leafId: null, turns: [turn] }
      this.topics.unshift(topic)
      this.emit('side.topic', { threadId: 'thread-1', topic })
      return topic
    }
    const topic: SideTopicView = { ...existing, turns: [...existing.turns, turn] }
    this.topics.splice(this.topics.indexOf(existing), 1, topic)
    this.emit('side.topic', { threadId: 'thread-1', topic })
    return topic
  }

  #cancel(): boolean {
    const found = this.#running()
    if (found === undefined) return false
    const turns = found.topic.turns.map((turn, index) =>
      index === found.index ? { ...turn, status: 'cancelled' as const, updatedAt: 4 } : turn,
    )
    const topic = { ...found.topic, turns }
    this.topics.splice(this.topics.indexOf(found.topic), 1, topic)
    this.emit('side.topic', { threadId: 'thread-1', topic })
    return true
  }
}

function AuxiliaryChatApp() {
  const core = new FakeSideCore()
  const side = new SideSession(core)
  const session = new ThreadSession(core, 'thread-1', { warn: () => undefined })
  const inserted = signal('')
  const asks = signal(0)
  effect(() => () => {
    side.dispose()
    session.dispose()
  })
  const askCount = (): number => core.asks.length
  return (
    <Window
      id="main"
      title="Auxiliary fixture"
      frame="none"
      defaultSize={{ width: 420, height: 760 }}
      restoreBounds={false}
    >
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 4, padding: 4, alignItems: 'center' }}>
          <Probe testID="probe-delta" label="推一截" onPress={() => core.pushDelta('第一截 ')} />
          <Probe testID="probe-finish" label="收口" onPress={() => core.finish('第一截 收口')} />
          <Probe testID="probe-notice" label="提醒" onPress={() => core.notice('话题没能存盘')} />
          <Probe
            testID="probe-count"
            label="计数"
            onPress={() => {
              asks.set(askCount())
            }}
          />
          <Text testID="fixture-inserted" style={{ fontSize: 11, color: '#777777' }}>
            {inserted()}
          </Text>
          <Text testID="fixture-asks" style={{ fontSize: 11, color: '#777777' }}>
            {asks()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <AuxiliaryChatPanel
            session={session}
            side={side}
            onInsert={(_threadId, text) => {
              inserted.set(`inserted:${text}`)
            }}
          />
        </View>
      </View>
    </Window>
  )
}

function Probe(props: { readonly testID: string; readonly label: string; readonly onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{ height: 22, paddingHorizontal: 6, justifyContent: 'center', backgroundColor: '#e8e8e8' }}
    >
      <Text style={{ fontSize: 11 }}>{props.label}</Text>
    </View>
  )
}

mount(AuxiliaryChatApp)
