import { color, Icon, points, shadow } from '@poietica/design-system/nsh'
import { ComposerPalette, ModelPicker, type PaletteGroup, type PaletteRow } from '@poietica/feature-composer/ui-nsh'
import { Clipboard, effect, reduceMotion, Scroll, type ScrollRef, type Signal, signal, Text, View } from 'nsh'
import { Input, TextView } from 'nsh/base'
import {
  EMPTY_SIDE_THREAD,
  latestSideTurn,
  runningTopicOf,
  type SideSession,
  type SideThreadView,
  type SideTopicView,
  type SideTurnView,
  selectedTopicOf,
  sideTopicMeta,
  titleOfTopic,
} from './side-session'
import type { ThreadSession } from './timeline/thread-session'

/*
 * 右坞「辅助对话」：omp 的 /btw 侧边提问。拿这条对话此刻的上下文与模型问一句，
 * 不进会话文件、不碰主轮，主轮跑着也能问。
 *
 * 版式照 features/composer/src/ui/view/auxiliary-composer.tsx + auxiliary-composer.css：
 * 问题是一颗靠右的浅底气泡、答案是不带底的正文（TextView）、状态只拿字色说、
 * 底部 40 高的药丸（加号 24 / 输入 14 / 模型思考 / 发送或停止 24），失败与提醒贴着药丸上沿。
 */

const RECENT_LIMIT = 5
const PALETTE_LIMIT = 20
const STICK_SLACK = 24

export interface AuxiliaryChatPanelProps {
  /** 当前对话的会话；入口页没有（坞也不出现在入口页）。 */
  readonly session: ThreadSession | null
  /** 辅助对话的账（按对话分账，由外壳持有）。 */
  readonly side: SideSession
  /** 把一段答案放进主对话的输入框。 */
  readonly onInsert?: (threadId: string, text: string) => void
}

interface ThreadAccessors {
  readonly threadId: () => string | null
  readonly thread: () => SideThreadView
  readonly topic: () => SideTopicView | undefined
  readonly running: () => boolean
  readonly busy: () => boolean
}

export function AuxiliaryChatPanel(props: AuxiliaryChatPanelProps) {
  const side = props.side
  const draft = signal('')
  const paletteOpen = signal(false)
  const scroller = signal<ScrollRef | null>(null)
  const stick = signal(true)
  const session = (): ThreadSession | null => props.session
  const threadId = (): string | null => session()?.threadId ?? null
  const thread = (): SideThreadView => {
    const id = threadId()
    return id === null ? EMPTY_SIDE_THREAD : side.of(id)
  }
  const topic = (): SideTopicView | undefined => selectedTopicOf(thread())
  const running = (): boolean => runningTopicOf(thread()) !== undefined
  const busy = (): boolean => thread().asking || running()
  const canSend = (): boolean => draft().trim() !== '' && !busy()
  const view: ThreadAccessors = { threadId, thread, topic, running, busy }

  trackThread(side, threadId, draft, paletteOpen)
  trackScroll(topic, stick, scroller)

  const openTopic = (topicId: string | null): void => {
    const id = threadId()
    if (id !== null) side.select(id, topicId)
  }
  const retry = (question: string): void => {
    const id = threadId()
    const current = topic()
    if (id !== null && current !== undefined) askQuestion(side, id, question, current.id, draft)
  }
  const insert = (text: string): void => {
    const id = threadId()
    if (id !== null) props.onInsert?.(id, text)
  }

  return (
    <View testID="auxiliary-chat" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <Scroll
        ref={(node) => scroller.set(node)}
        style={{ flex: 1, minHeight: 0 }}
        scrollbar={false}
        onScroll={(event) => {
          const remaining = event.contentSize.height - event.offset.y - event.size.height
          stick.set(remaining <= STICK_SLACK)
        }}
      >
        <AuxiliaryFeed view={view} onOpen={openTopic} onInsert={insert} onRetry={retry} />
      </Scroll>

      {thread().error === null && thread().notice === null ? null : (
        <Notice
          text={() => thread().error ?? thread().notice ?? ''}
          tone={() => (thread().error === null ? 'notice' : 'error')}
          onClose={() => {
            const id = threadId()
            if (id !== null) side.dismiss(id)
          }}
        />
      )}

      <AuxiliaryComposer
        view={view}
        session={session}
        draft={draft}
        paletteOpen={paletteOpen}
        canSend={canSend}
        onSubmit={() => submitQuestion(side, threadId(), draft)}
        onStop={() => {
          const id = threadId()
          if (id !== null) void side.cancel(id)
        }}
        onPick={(row) => {
          const id = threadId()
          if (id === null) return
          paletteOpen.set(false)
          if (row.id === 'side:new') side.select(id, null)
          else if (row.id.startsWith('side:')) side.select(id, row.id.slice('side:'.length))
        }}
      />
    </View>
  )
}

function trackThread(
  side: SideSession,
  threadId: () => string | null,
  draft: Signal<string>,
  paletteOpen: Signal<boolean>,
): void {
  let loadedThread: string | null | undefined
  effect(() => {
    const id = threadId()
    if (id === loadedThread) return
    loadedThread = id
    draft.set('')
    paletteOpen.set(false)
    if (id !== null) void side.load(id)
  })
}

function trackScroll(
  topic: () => SideTopicView | undefined,
  stick: Signal<boolean>,
  scroller: () => ScrollRef | null,
): void {
  let lastTopicId: string | undefined
  let lastStreamKey = ''
  effect(() => {
    const id = topic()?.id
    if (id === lastTopicId) return
    lastTopicId = id
    stick.set(true)
    scroller()?.scrollToEnd({ animated: false })
  })
  effect(() => {
    const current = topic()
    const turn = current === undefined ? undefined : latestSideTurn(current)
    const key =
      current === undefined
        ? ''
        : `${current.id}:${String(current.turns.length)}:${turn?.status ?? ''}:${String(turn?.answer.length ?? 0)}`
    if (key === lastStreamKey) return
    lastStreamKey = key
    if (stick()) scroller()?.scrollToEnd({ animated: false })
  })
}

function submitQuestion(side: SideSession, threadId: string | null, draft: Signal<string>): void {
  if (threadId === null) return
  const question = draft().trim()
  if (question === '') return
  const thread = side.of(threadId)
  if (thread.asking || runningTopicOf(thread) !== undefined) return
  draft.set('')
  askQuestion(side, threadId, question, thread.selected, draft)
}

function askQuestion(
  side: SideSession,
  threadId: string,
  question: string,
  target: string | null,
  draft?: Signal<string>,
): void {
  void side.ask(threadId, question, target).then((asked) => {
    if (!asked && draft !== undefined) draft.update((held) => (held === '' ? question : held))
  })
}

function topicGroups(thread: SideThreadView): readonly PaletteGroup[] {
  const rows: PaletteRow[] = [
    {
      id: 'side:new',
      icon: 'SquarePen',
      label: '新话题',
      detail: '下一问不接着之前的话题',
      checked: thread.selected === null,
    },
    ...thread.topics.slice(0, PALETTE_LIMIT).map((held): PaletteRow => {
      const meta = sideTopicMeta(held)
      return {
        id: `side:${held.id}`,
        icon: 'MessageSquareText',
        label: titleOfTopic(held),
        ...(meta === undefined ? {} : { detail: meta }),
        checked: thread.selected === held.id,
      }
    }),
  ]
  return [{ id: 'side-topics', heading: '话题', rows }]
}

function AuxiliaryFeed(props: {
  readonly view: ThreadAccessors
  readonly onOpen: (topicId: string | null) => void
  readonly onInsert: (text: string) => void
  readonly onRetry: (question: string) => void
}) {
  const { threadId, thread, topic, busy } = props.view
  return (
    <View>
      {threadId() === null ? (
        <Text
          style={{
            paddingVertical: points('cp-stack'),
            paddingHorizontal: points('cp-gutter'),
            fontSize: points('cp-font-caption'),
            lineHeight: points('cp-font-caption') * 1.5,
            color: color('cp-ink-subtle'),
          }}
        >
          打开一条对话后，可以在这里就它随口问一句。
        </Text>
      ) : topic() === undefined ? (
        <SideIntro topics={() => thread().topics} onOpen={(id) => props.onOpen(id)} />
      ) : (
        <SideTopic
          topic={topic as () => SideTopicView}
          busy={busy}
          onBack={() => props.onOpen(null)}
          onInsert={props.onInsert}
          onRetry={props.onRetry}
        />
      )}
    </View>
  )
}

function AuxiliaryComposer(props: {
  readonly view: ThreadAccessors
  readonly session: () => ThreadSession | null
  readonly draft: Signal<string>
  readonly paletteOpen: Signal<boolean>
  readonly canSend: () => boolean
  readonly onSubmit: () => void
  readonly onStop: () => void
  readonly onPick: (row: PaletteRow) => void
}) {
  const { thread, topic, running } = props.view
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: points('cp-inset'), paddingBottom: points('cp-inset') }}>
      <View style={{ position: 'relative', zIndex: 40 }}>
        <If when={props.paletteOpen()}>
          {() => (
            <ComposerPalette
              open
              groups={topicGroups(thread())}
              onPick={props.onPick}
              onClose={() => props.paletteOpen.set(false)}
            />
          )}
        </If>
      </View>
      <View
        testID="auxiliary-composer"
        style={{
          height: points('cp-control-sm') + points('cp-pad-mid') * 2,
          flexDirection: 'row',
          alignItems: 'center',
          gap: points('cp-control-gap'),
          paddingHorizontal: points('cp-inset'),
          borderWidth: 1,
          borderColor: color('cp-edge'),
          borderRadius: 999,
          backgroundColor: color('cp-surface'),
          boxShadow: shadow('sm'),
        }}
      >
        <View
          testID="auxiliary-topics"
          role="button"
          accessibilityLabel="话题"
          accessibilityState={{ expanded: props.paletteOpen() }}
          onPress={() => props.paletteOpen.update((held) => !held)}
          hoverStyle={{ backgroundColor: color('cp-input-hover') }}
          style={{
            width: points('cp-control-sm'),
            height: points('cp-control-sm'),
            flexShrink: 0,
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: props.paletteOpen() ? color('cp-input-hover') : 'transparent',
          }}
        >
          <Icon name="Plus" color={props.paletteOpen() ? color('cp-ink') : color('cp-ink-muted')} />
        </View>

        <Input
          testID="auxiliary-input"
          accessibilityLabel="侧边提问"
          value={props.draft()}
          placeholder={topic() === undefined ? '问问侧边聊天...' : '接着问...'}
          onChange={(event) => props.draft.set(event.value)}
          onSubmit={props.onSubmit}
          style={{
            flex: 1,
            minWidth: 0,
            height: points('cp-control-sm'),
            minHeight: points('cp-control-sm'),
            paddingHorizontal: 0,
            paddingVertical: 0,
            borderWidth: 0,
            backgroundColor: 'transparent',
            color: color('cp-ink'),
            fontSize: points('cp-font-label'),
            lineHeight: 19,
            placeholderColor: color('cp-placeholder'),
            caretColor: color('cp-ink'),
            selectionColor: color('selection-background'),
          }}
          focusStyle={{ borderWidth: 0 }}
        />

        <ModelPicker
          controls={() => props.session()?.controls() ?? []}
          pending={() => props.session()?.controlsPending() ?? false}
          onSelect={(controlId, value) => {
            void props.session()?.selectControl(controlId, value)
          }}
        />

        {running() ? (
          <StopButton onPress={props.onStop} />
        ) : (
          <SendButton active={props.canSend} onPress={props.onSubmit} />
        )}
      </View>
    </View>
  )
}

function StopButton(props: { readonly onPress: () => void }) {
  return (
    <View
      testID="auxiliary-stop"
      role="button"
      accessibilityLabel="停止回答"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-accent-hover') }}
      activeStyle={{ transform: [{ scale: 0.96 }] }}
      style={{
        width: points('cp-control-sm'),
        height: points('cp-control-sm'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: color('cp-accent'),
        boxShadow: `inset 0 1px 0 color-mix(in srgb, ${color('cp-accent-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${color('cp-accent')} 32%, transparent)`,
        cursor: 'pointer',
        transitionProperty: 'background-color, transform',
        transitionDuration: 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name="Square" color={color('cp-accent-foreground')} />
    </View>
  )
}

function SendButton(props: { readonly active: () => boolean; readonly onPress: () => void }) {
  const active = (): boolean => props.active()
  return (
    <View
      testID="auxiliary-send"
      role="button"
      accessibilityLabel="发送"
      accessibilityState={{ disabled: !active() }}
      onPress={props.onPress}
      hoverStyle={active() ? { backgroundColor: color('cp-accent-hover') } : undefined}
      activeStyle={active() ? { transform: [{ scale: 0.96 }] } : undefined}
      style={{
        width: points('cp-control-sm'),
        height: points('cp-control-sm'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active() ? color('cp-accent') : color('cp-accent-idle'),
        boxShadow: active()
          ? `inset 0 1px 0 color-mix(in srgb, ${color('cp-accent-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${color('cp-accent')} 32%, transparent)`
          : 'none',
        cursor: active() ? 'pointer' : 'default',
        transitionProperty: 'background-color, transform',
        transitionDuration: 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name="ArrowUp" color={color('cp-accent-foreground')} />
    </View>
  )
}

function SideIntro(props: {
  readonly topics: () => readonly SideTopicView[]
  readonly onOpen: (topicId: string | null) => void
}) {
  const recent = (): readonly SideTopicView[] => props.topics().slice(0, RECENT_LIMIT)
  return (
    <View
      style={{ paddingVertical: points('cp-stack'), paddingHorizontal: points('cp-gutter'), gap: points('cp-stack') }}
    >
      {props.topics().length === 0 ? null : (
        <View style={{ gap: points('cp-control-gap') }}>
          <Text
            style={{
              fontSize: points('cp-font-micro'),
              lineHeight: points('cp-font-micro') * 1.5,
              color: color('cp-ink-subtle'),
            }}
          >
            最近的话题
          </Text>
          <View>
            <Each of={recent()} key={(topic) => topic.id}>
              {(item) => (
                <View
                  testID={`auxiliary-recent-${item().id}`}
                  role="button"
                  accessibilityLabel={titleOfTopic(item())}
                  onPress={() => props.onOpen(item().id)}
                  hoverStyle={{ backgroundColor: color('cp-hover') }}
                  style={{
                    minHeight: 24,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: points('cp-control-gap'),
                    paddingHorizontal: points('cp-pad-mid'),
                    borderRadius: points('cp-radius-item'),
                  }}
                >
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: points('cp-font-caption'),
                      lineHeight: points('cp-font-caption') * 1.5,
                      numberOfLines: 1,
                      color: color('cp-ink-muted'),
                    }}
                  >
                    {titleOfTopic(item())}
                  </Text>
                  {sideTopicMeta(item()) === undefined ? null : (
                    <Text
                      style={{
                        flexShrink: 0,
                        fontSize: points('cp-font-micro'),
                        lineHeight: points('cp-font-micro') * 1.5,
                        color: color('cp-ink-subtle'),
                      }}
                    >
                      {sideTopicMeta(item()) ?? ''}
                    </Text>
                  )}
                </View>
              )}
            </Each>
          </View>
        </View>
      )}
    </View>
  )
}

function SideTopic(props: {
  readonly topic: () => SideTopicView
  readonly busy: () => boolean
  readonly onBack: () => void
  readonly onInsert: (text: string) => void
  readonly onRetry: (question: string) => void
}) {
  return (
    <View
      style={{ paddingVertical: points('cp-stack'), paddingHorizontal: points('cp-gutter'), gap: points('cp-stack') }}
    >
      <View
        testID="auxiliary-back"
        role="button"
        accessibilityLabel="全部话题"
        onPress={props.onBack}
        hoverStyle={{ opacity: 0.75 }}
        style={{
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: points('cp-pill-gap'),
          paddingRight: points('cp-pad-mid'),
        }}
      >
        <Icon name="ChevronLeft" color={color('cp-ink-subtle')} />
        <Text
          style={{
            fontSize: points('cp-font-caption'),
            lineHeight: points('cp-font-caption') * 1.5,
            color: color('cp-ink-subtle'),
          }}
        >
          全部话题
        </Text>
      </View>
      <View style={{ gap: points('cp-stack') }}>
        <Each of={props.topic().turns} key={(turn, index) => `${props.topic().id}:${String(index)}:${turn.question}`}>
          {(turn, index) => (
            <SideTurn
              turn={turn}
              last={() => index() === props.topic().turns.length - 1}
              busy={props.busy}
              onInsert={props.onInsert}
              onRetry={props.onRetry}
            />
          )}
        </Each>
      </View>
    </View>
  )
}

function SideTurn(props: {
  readonly turn: () => SideTurnView
  readonly last: () => boolean
  readonly busy: () => boolean
  readonly onInsert: (text: string) => void
  readonly onRetry: (question: string) => void
}) {
  const answering = (): boolean => props.turn().status === 'running'
  const retryable = (): boolean => props.last() && !answering() && props.turn().status !== 'complete'
  return (
    <View style={{ gap: points('cp-control-gap') }}>
      <TurnQuestion question={() => props.turn().question} />
      <TurnAnswer turn={props.turn} answering={answering} />
      <TurnOutcome turn={props.turn} />
      {answering() ? null : (
        <TurnActions
          answer={() => props.turn().answer}
          busy={props.busy}
          retryable={retryable}
          onInsert={props.onInsert}
          onRetry={() => props.onRetry(props.turn().question)}
        />
      )}
    </View>
  )
}

function TurnQuestion(props: { readonly question: () => string }) {
  return (
    <Text
      style={{
        alignSelf: 'flex-end',
        maxWidth: '90%',
        paddingVertical: points('cp-pad-mid'),
        paddingHorizontal: points('cp-pad-x'),
        borderRadius: points('cp-radius'),
        backgroundColor: color('cp-timeline-user-surface'),
        color: color('cp-timeline-body-ink'),
        fontSize: points('cp-font-label'),
        lineHeight: points('cp-font-label') * 1.5,
      }}
    >
      {props.question()}
    </Text>
  )
}

function TurnAnswer(props: { readonly turn: () => SideTurnView; readonly answering: () => boolean }) {
  const answer = (): string => props.turn().answer
  return <TurnAnswerBody answer={answer} answering={props.answering} />
}

function TurnAnswerBody(props: { readonly answer: () => string; readonly answering: () => boolean }) {
  const empty = (): boolean => props.answer().trim() === ''
  return (
    <View>
      {empty() ? null : (
        <TextView
          markdown={props.answer()}
          selectable
          options={{ streaming: props.answering() }}
          styles={answerStyles()}
        />
      )}
      {!empty() || !props.answering() ? null : <Thinking />}
    </View>
  )
}

function Thinking() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: points('cp-pill-gap') }}>
      <View
        style={{
          width: points('cp-icon'),
          height: points('cp-icon'),
          animationName: reduceMotion() ? 'none' : 'spin',
          animationDuration: '1s',
          animationIterationCount: 'infinite',
        }}
      >
        <Icon name="LoaderCircle" color={color('cp-ink-subtle')} />
      </View>
      <Text
        style={{
          fontSize: points('cp-font-caption'),
          lineHeight: points('cp-font-caption') * 1.5,
          color: color('cp-ink-subtle'),
        }}
      >
        正在想…
      </Text>
    </View>
  )
}

function outcomeOf(turn: SideTurnView): { readonly text: string; readonly error: boolean } | null {
  if (turn.status === 'cancelled') return { text: '已停止', error: false }
  if (turn.status === 'interrupted') return { text: '上次没答完：软件在作答时关掉了', error: false }
  if (turn.status !== 'error') return null
  const detail = turn.error === null || turn.error === '' ? '出错了，没有拿到回答' : `出错了：${turn.error}`
  return { text: detail, error: true }
}

function TurnOutcome(props: { readonly turn: () => SideTurnView }) {
  const outcome = (): { readonly text: string; readonly error: boolean } | null => outcomeOf(props.turn())
  return (
    <View>
      {outcome() === null ? null : (
        <Text
          style={{
            fontSize: points('cp-font-caption'),
            lineHeight: points('cp-font-caption') * 1.5,
            color: outcome()?.error === true ? color('cp-timeline-danger-text') : color('cp-ink-subtle'),
          }}
        >
          {outcome()?.text ?? ''}
        </Text>
      )}
    </View>
  )
}

function TurnActions(props: {
  readonly answer: () => string
  readonly busy: () => boolean
  readonly retryable: () => boolean
  readonly onInsert: (text: string) => void
  readonly onRetry: () => void
}) {
  const answered = (): boolean => props.answer().trim() !== ''
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: points('cp-pill-gap') }}>
      {answered() ? (
        <>
          <CopyButton text={props.answer} />
          <IconButton
            testID="auxiliary-insert"
            icon="SquarePen"
            label="放进输入框"
            onPress={() => props.onInsert(props.answer())}
          />
        </>
      ) : null}
      {props.retryable() ? <RetryButton busy={props.busy} onPress={props.onRetry} /> : null}
    </View>
  )
}

function RetryButton(props: { readonly busy: () => boolean; readonly onPress: () => void }) {
  return (
    <View
      testID="auxiliary-retry"
      role="button"
      accessibilityLabel="重问一次"
      accessibilityState={{ disabled: props.busy() }}
      onPress={() => {
        if (!props.busy()) props.onPress()
      }}
      hoverStyle={props.busy() ? undefined : { backgroundColor: color('cp-hover') }}
      style={{
        height: points('cp-control-xs'),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: points('cp-pill-gap'),
        paddingHorizontal: points('cp-pad-mid'),
        borderRadius: points('cp-radius-item'),
        opacity: props.busy() ? 0.5 : 1,
      }}
    >
      <Icon name="RotateCcw" color={color('cp-ink-subtle')} />
      <Text
        style={{
          fontSize: points('cp-font-caption'),
          lineHeight: points('cp-font-caption') * 1.5,
          color: color('cp-ink-subtle'),
        }}
      >
        重问一次
      </Text>
    </View>
  )
}

function IconButton(props: {
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly testID?: string
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-hover') }}
      style={{
        width: points('cp-control-xs'),
        height: points('cp-control-xs'),
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: points('cp-radius-item'),
      }}
    >
      <Icon name={props.icon} color={color('cp-ink-subtle')} />
    </View>
  )
}

function CopyButton(props: { readonly text: () => string }) {
  const copied = signal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  effect(() => () => {
    if (timer !== undefined) clearTimeout(timer)
  })
  const copy = (): void => {
    void Clipboard.writeText(props.text())
      .then((result) => {
        if (result === 'failed') return
        copied.set(true)
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => copied.set(false), 2000)
      })
      .catch(() => undefined)
  }
  return (
    <View
      testID="auxiliary-copy"
      role="button"
      accessibilityLabel={copied() ? '已复制' : '复制回答'}
      onPress={copy}
      hoverStyle={{ backgroundColor: color('cp-hover') }}
      style={{
        width: points('cp-control-xs'),
        height: points('cp-control-xs'),
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: points('cp-radius-item'),
      }}
    >
      <Icon name={copied() ? 'Check' : 'Copy'} color={copied() ? color('cp-ink') : color('cp-ink-subtle')} />
    </View>
  )
}

function Notice(props: {
  readonly text: () => string
  readonly tone: () => 'notice' | 'error'
  readonly onClose: () => void
}) {
  return (
    <View
      testID="auxiliary-notice"
      style={{
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: points('cp-control-gap'),
        marginLeft: points('cp-inset'),
        marginRight: points('cp-inset'),
        marginBottom: points('cp-control-gap'),
        paddingTop: points('cp-pad-mid'),
        paddingBottom: points('cp-pad-mid'),
        paddingLeft: points('cp-pad-x'),
        paddingRight: points('cp-pad-mid'),
        borderWidth: 1,
        borderColor: color('cp-edge'),
        borderRadius: points('cp-notice-radius'),
        backgroundColor: color('cp-surface'),
      }}
    >
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: points('cp-font-caption'),
          lineHeight: points('cp-font-caption') * 1.5,
          color: props.tone() === 'error' ? color('cp-timeline-danger-text') : color('cp-ink-muted'),
        }}
      >
        {props.text()}
      </Text>
      <View
        testID="auxiliary-notice-close"
        role="button"
        accessibilityLabel="关闭提示"
        onPress={props.onClose}
        hoverStyle={{ backgroundColor: color('cp-hover') }}
        style={{
          width: points('cp-control-xs'),
          height: points('cp-control-xs'),
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: points('cp-radius-item'),
        }}
      >
        <Icon name="X" color={color('cp-ink-subtle')} />
      </View>
    </View>
  )
}

function answerStyles() {
  const mono = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'
  return {
    root: {
      fontSize: points('cp-font-label'),
      lineHeight: points('cp-font-label') * 1.65,
      color: color('cp-timeline-body-ink'),
    },
    paragraph: { marginTop: 0 },
    heading: { marginTop: 0, fontWeight: '600' as const },
    code: {
      fontFamily: mono,
      fontSize: '0.857em' as const,
      backgroundColor: color('cp-hover'),
      borderRadius: 4,
      paddingHorizontal: 4,
    },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      backgroundColor: 'transparent',
    },
    codeBlockScroll: { padding: 0, margin: 0, backgroundColor: 'transparent' },
    codeBlockCode: {
      padding: 0,
      margin: 0,
      fontFamily: mono,
      fontSize: points('cp-font-label'),
      lineHeight: points('cp-font-label') * 1.65,
    },
  }
}
