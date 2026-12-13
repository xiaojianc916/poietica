import { color, Icon, TextField } from '@poietica/design-system/nsh'
import type { ThreadSession } from '@poietica/feature-conversation/ui-nsh'
import { signal, Text, View } from 'nsh'

/*
 * 右坞「辅助对话」：omp 的 /btw 侧边提问。拿这条对话此刻的上下文与模型问一句，
 * 不进会话文件、不碰主轮，主轮跑着也能问。
 *
 * 照 features/composer/src/ui/view/auxiliary-composer.tsx 的版式：话题表 + 当前话题的一问一答 + 底部输入药丸。
 * 数据只来自 conversation 契约的 side.*（ask / cancel / list），回答经 side.delta 流出、side.topic 收口。
 */

interface SideTurnView {
  readonly question: string
  readonly answer: string
  readonly status: 'running' | 'complete' | 'cancelled' | 'error' | 'interrupted'
  readonly error: string | null
}

interface SideTopicView {
  readonly id: string
  readonly turns: readonly SideTurnView[]
}

export interface AuxiliaryChatPanelProps {
  /** 当前对话的会话；入口页没有（坞也不出现在入口页）。 */
  readonly session: ThreadSession | null
}

export function AuxiliaryChatPanel(props: AuxiliaryChatPanelProps) {
  const draft = signal('')
  const topics = signal<readonly SideTopicView[]>([])
  const activeTopicId = signal<string | null>(null)
  const sending = signal(false)
  const error = signal<string | null>(null)

  const session = () => props.session
  const threadId = (): string | null => session()?.threadId ?? null

  /* 打开面板时读一次话题表；Core 重启后由外壳整页重取（这里也重读）。 */
  const reload = async (): Promise<void> => {
    const id = threadId()
    if (id === null) return
    try {
      const result = await session()?.call<{ topics: readonly SideTopicView[] }>('side.list', { threadId: id })
      topics.set(result?.topics ?? [])
      error.set(null)
    } catch (cause) {
      error.set(`话题读取失败：${message(cause)}`)
    }
  }
  void reload()

  const ask = async (): Promise<void> => {
    const id = threadId()
    const text = draft().trim()
    if (id === null || text === '' || sending()) return
    sending.set(true)
    try {
      const result = await session()?.call<{ topic: SideTopicView }>('side.ask', {
        threadId: id,
        question: text,
        topicId: activeTopicId(),
      })
      if (result !== undefined) {
        activeTopicId.set(result.topic.id)
        draft.set('')
        await reload()
      }
    } catch (cause) {
      error.set(`提问失败：${message(cause)}`)
    } finally {
      sending.set(false)
    }
  }

  const activeTopic = (): SideTopicView | null => {
    const id = activeTopicId()
    return id === null ? null : (topics().find((topic) => topic.id === id) ?? null)
  }

  return (
    <View testID="auxiliary-chat" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {/* 话题条：每条话题一枚药丸，点它切到那一问。 */}
      <View
        style={{
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          height: 32,
          borderBottomWidth: 1,
          borderBottomColor: color('card-divider'),
        }}
      >
        <Icon name="MessageSquareText" color={color('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>辅助对话</Text>
        <View style={{ flex: 1 }} />
        <View
          testID="auxiliary-new-topic"
          role="button"
          accessibilityLabel="开新话题"
          onPress={() => {
            activeTopicId.set(null)
            draft.set('')
          }}
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 12, paddingVertical: 8, gap: 10 }}>
        <If when={threadId() === null}>
          <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
            打开一条对话后才能侧边提问。
          </Text>
        </If>
        <If when={threadId() !== null && activeTopic() === null}>
          <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
            问一句旁支的问题：不打断主轮，也不写进会话。
          </Text>
        </If>
        <Each of={activeTopic()?.turns ?? []} key={(turn) => `${turn.question}::${turn.status}`}>
          {(turn) => <SideTurn turn={turn()} />}
        </Each>
      </View>

      <If when={error() !== null}>
        <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>{error() ?? ''}</Text>
        </View>
      </If>

      {/* 底部输入药丸：与主输入框同一条度量（28 高、圆角 full、一圈细线）。 */}
      <View style={{ flexShrink: 0, paddingHorizontal: 8, paddingBottom: 8, paddingTop: 4 }}>
        <View
          style={{
            minHeight: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 10,
            paddingRight: 4,
            borderWidth: 1,
            borderColor: color('card-divider'),
            borderRadius: 999,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="auxiliary-input"
              value={draft()}
              placeholder="问一句…"
              onChange={(value: string) => draft.set(value)}
              onSubmit={() => void ask()}
              style={{
                minHeight: 24,
                paddingVertical: 0,
                borderWidth: 0,
                backgroundColor: 'transparent',
                fontSize: 12,
              }}
            />
          </View>
          <View
            testID="auxiliary-send"
            role="button"
            accessibilityLabel="发送"
            onPress={() => void ask()}
            hoverStyle={{ backgroundColor: color('dock-hover') }}
            style={{
              width: 24,
              height: 24,
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: draft().trim() === '' || sending() ? 0.4 : 1,
            }}
          >
            <Icon name="ArrowUp" color={color('foreground')} size={14} />
          </View>
        </View>
      </View>
    </View>
  )
}

function SideTurn(props: { readonly turn: SideTurnView }) {
  return (
    <View style={{ flexDirection: 'column', gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="MessageSquareText" color={color('muted-foreground')} size={14} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18.2, color: color('foreground') }}>
          {props.turn.question}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
        <Icon name="Sparkles" color={color('muted-foreground')} size={14} />
        <Text
          style={{
            flexShrink: 1,
            fontSize: 13,
            lineHeight: 21.45,
            color: props.turn.status === 'error' ? color('destructive') : color('foreground'),
            opacity: props.turn.status === 'cancelled' ? 0.5 : 1,
          }}
        >
          {props.turn.status === 'error' ? (props.turn.error ?? '出错了') : props.turn.answer}
        </Text>
      </View>
      <If when={props.turn.status === 'running'}>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>正在回答…</Text>
      </If>
      <If when={props.turn.status === 'interrupted'}>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>上次没答完。</Text>
      </If>
    </View>
  )
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
