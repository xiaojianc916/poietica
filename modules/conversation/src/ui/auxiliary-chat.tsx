import { copyFeedback, Icon, SELECTION_CONTEXT_MENU, TextField, textSelectionMenu } from '@poietica/ui/controls'
import {
  computed,
  effect,
  linkedSignal,
  Overlay,
  reduceMotion,
  Scroll,
  type ScrollRef,
  type Signal,
  signal,
  Text,
  token,
  View,
  type ViewRef,
} from 'nsh'
import { TextView } from 'nsh/base'
import { Button } from 'nsh-ui'
import { ComposerPalette, ModelPicker, type PaletteGroup, type PaletteRow } from './composer'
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

const RECENT_LIMIT = 5
const PALETTE_LIMIT = 20
const STICK_SLACK = 24

export interface AuxiliaryChatPanelProps {
  readonly session: ThreadSession | null
  readonly side: SideSession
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
  const session = (): ThreadSession | null => props.session
  const threadId = (): string | null => session()?.threadId ?? null
  const thread = (): SideThreadView => {
    const id = threadId()
    return id === null ? EMPTY_SIDE_THREAD : side.of(id)
  }
  const topic = (): SideTopicView | undefined => selectedTopicOf(thread())
  const running = (): boolean => runningTopicOf(thread()) !== undefined
  const busy = (): boolean => thread().asking || running()
  const threadKey = computed(() => threadId())
  const draft = linkedSignal<string>(() => {
    threadKey()
    return ''
  })
  const paletteOpen = linkedSignal<boolean>(() => {
    threadKey()
    return false
  })
  const scroller = signal<ScrollRef | null>(null)
  const topicKey = computed(() => topic()?.id)
  const stick = linkedSignal<boolean>(() => {
    topicKey()
    return true
  })
  const canSend = (): boolean => draft().trim() !== '' && !busy()
  const view: ThreadAccessors = { threadId, thread, topic, running, busy }

  trackThread(side, threadId)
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

function trackThread(side: SideSession, threadId: () => string | null): void {
  let loadedThread: string | null | undefined
  effect(() => {
    const id = threadId()
    if (id === loadedThread) return
    loadedThread = id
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
            paddingVertical: token('cp-stack'),
            paddingHorizontal: token('cp-gutter'),
            fontSize: token('cp-font-caption'),
            lineHeight: token('cp-font-caption') * 1.5,
            color: token('cp-ink-subtle'),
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
  const composerWidth = signal(0)
  let composerAnchor: ViewRef | null = null
  const closePalette = (): void => {
    props.paletteOpen.set(false)
  }
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: token('cp-inset'), paddingBottom: token('cp-inset') }}>
      <View
        ref={(ref) => {
          composerAnchor = ref
        }}
        style={{ width: 1, height: 1, pointerEvents: 'none' }}
      />
      <If when={props.paletteOpen()}>
        {() => (
          <>
            <Overlay class="inset-0" onCancel={closePalette}>
              <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={closePalette} />
            </Overlay>
            <Overlay
              anchor={composerAnchor}
              placement="top"
              align="start"
              offset={8}
              onCancel={closePalette}
              style={{ width: composerWidth() }}
            >
              <ComposerPalette open groups={topicGroups(thread())} onPick={props.onPick} onClose={closePalette} />
            </Overlay>
          </>
        )}
      </If>
      <View
        testID="auxiliary-composer"
        onLayout={(event) => composerWidth.set(event.bounds.size.width)}
        class="shadow-sm dark:shadow-sm-dark"
        style={{
          height: token('cp-control-sm') + token('cp-pad-mid') * 2,
          flexDirection: 'row',
          alignItems: 'center',
          gap: token('cp-control-gap'),
          paddingHorizontal: token('cp-inset'),
          borderWidth: 1,
          borderColor: token('cp-edge'),
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('surface'),
        }}
      >
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="auxiliary-topics"
          accessibilityLabel="话题"
          accessibilityState={{ expanded: props.paletteOpen() }}
          onPress={() => props.paletteOpen.update((held) => !held)}
          hoverStyle={{ backgroundColor: token('cp-input-hover') }}
          style={{
            width: token('cp-control-sm'),
            height: token('cp-control-sm'),
            flexShrink: 0,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: props.paletteOpen() ? token('cp-input-hover') : 'transparent',
          }}
        >
          <Icon name="Plus" color={props.paletteOpen() ? token('foreground') : token('muted-foreground')} />
        </Button>

        <TextField
          variant="bare"
          testID="auxiliary-input"
          accessibilityLabel="向辅助对话提问"
          value={props.draft()}
          placeholder={topic() === undefined ? '向辅助对话提问' : '接着问'}
          onChange={({ value }) => props.draft.set(value)}
          onSubmit={props.onSubmit}
          style={{
            flex: 1,
            minWidth: 0,
            height: token('cp-control-sm'),
            minHeight: token('cp-control-sm'),
            paddingHorizontal: 0,
            paddingVertical: 0,
            borderWidth: 0,
            backgroundColor: 'transparent',
            color: token('foreground'),
            fontSize: token('cp-font-label'),
            lineHeight: 19,
            placeholderColor: token('cp-placeholder'),
            caretColor: token('foreground'),
            selectionColor: token('selection-background'),
          }}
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
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID="auxiliary-stop"
      accessibilityLabel="停止回答"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('cp-accent-hover') }}
      activeStyle={{ transform: [{ scale: 0.96 }] }}
      style={{
        width: token('cp-control-sm'),
        height: token('cp-control-sm'),
        flexShrink: 0,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: token('primary'),
        boxShadow: `inset 0 1px 0 color-mix(in srgb, ${token('primary-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${token('primary')} 32%, transparent)`,
        transitionProperty: 'background-color, transform',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <Icon name="Square" color={token('primary-foreground')} />
    </Button>
  )
}

function SendButton(props: { readonly active: () => boolean; readonly onPress: () => void }) {
  const active = (): boolean => props.active()
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID="auxiliary-send"
      accessibilityLabel="发送"
      accessibilityState={{ disabled: !active() }}
      onPress={props.onPress}
      hoverStyle={active() ? { backgroundColor: token('cp-accent-hover') } : undefined}
      activeStyle={active() ? { transform: [{ scale: 0.96 }] } : undefined}
      style={{
        width: token('cp-control-sm'),
        height: token('cp-control-sm'),
        flexShrink: 0,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active() ? token('primary') : token('cp-accent-idle'),
        boxShadow: active()
          ? `inset 0 1px 0 color-mix(in srgb, ${token('primary-foreground')} 28%, transparent), 0 1px 2px color-mix(in srgb, ${token('primary')} 32%, transparent)`
          : 'none',
        transitionProperty: 'background-color, transform',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <View
        style={{
          opacity: active() ? 1 : 0.5,
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        <Icon name="ArrowUp" color={token('primary-foreground')} />
      </View>
    </Button>
  )
}

function SideIntro(props: {
  readonly topics: () => readonly SideTopicView[]
  readonly onOpen: (topicId: string | null) => void
}) {
  const recent = (): readonly SideTopicView[] => props.topics().slice(0, RECENT_LIMIT)
  return (
    <View style={{ paddingVertical: token('cp-stack'), paddingHorizontal: token('cp-gutter'), gap: token('cp-stack') }}>
      {props.topics().length === 0 ? null : (
        <View style={{ gap: token('cp-control-gap') }}>
          <Text
            style={{
              fontSize: token('cp-font-micro'),
              lineHeight: token('cp-font-micro') * 1.5,
              color: token('cp-ink-subtle'),
            }}
          >
            最近的话题
          </Text>
          <View>
            <Each of={recent()} key={(topic) => topic.id}>
              {(item) => (
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal"
                  testID={`auxiliary-recent-${item().id}`}
                  accessibilityLabel={titleOfTopic(item())}
                  onPress={() => props.onOpen(item().id)}
                  hoverStyle={{ backgroundColor: token('cp-hover') }}
                  style={{
                    minHeight: 24,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: token('cp-control-gap'),
                    paddingHorizontal: token('cp-pad-mid'),
                    borderRadius: token('radius-md'),
                    borderCurve: 'continuous',
                  }}
                >
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: token('cp-font-caption'),
                      lineHeight: token('cp-font-caption') * 1.5,
                      numberOfLines: 1,
                      color: token('muted-foreground'),
                    }}
                  >
                    {titleOfTopic(item())}
                  </Text>
                  {sideTopicMeta(item()) === undefined ? null : (
                    <Text
                      style={{
                        flexShrink: 0,
                        fontSize: token('cp-font-micro'),
                        lineHeight: token('cp-font-micro') * 1.5,
                        color: token('cp-ink-subtle'),
                      }}
                    >
                      {sideTopicMeta(item()) ?? ''}
                    </Text>
                  )}
                </Button>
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
    <View style={{ paddingVertical: token('cp-stack'), paddingHorizontal: token('cp-gutter'), gap: token('cp-stack') }}>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="auxiliary-back"
        accessibilityLabel="全部话题"
        onPress={props.onBack}
        hoverStyle={{ opacity: 0.75 }}
        style={{
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: token('cp-pill-gap'),
          paddingRight: token('cp-pad-mid'),
        }}
      >
        <Icon name="ChevronLeft" color={token('cp-ink-subtle')} />
        <Text
          style={{
            fontSize: token('cp-font-caption'),
            lineHeight: token('cp-font-caption') * 1.5,
            color: token('cp-ink-subtle'),
          }}
        >
          全部话题
        </Text>
      </Button>
      <View style={{ gap: token('cp-stack') }}>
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
    <View style={{ gap: token('cp-control-gap') }}>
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
    <View selectable contextMenu={SELECTION_CONTEXT_MENU}>
      <Text
        style={{
          alignSelf: 'flex-end',
          maxWidth: '90%',
          paddingVertical: token('cp-pad-mid'),
          paddingHorizontal: token('cp-pad-x'),
          borderRadius: token('radius-xl'),
          borderCurve: 'continuous',
          backgroundColor: token('cp-timeline-user-surface'),
          color: token('cp-timeline-body-ink'),
          fontSize: token('cp-font-label'),
          lineHeight: token('cp-font-label') * 1.5,
        }}
      >
        {props.question()}
      </Text>
    </View>
  )
}

function TurnAnswer(props: { readonly turn: () => SideTurnView; readonly answering: () => boolean }) {
  const answer = (): string => props.turn().answer
  return <TurnAnswerBody answer={answer} answering={props.answering} />
}

function TurnAnswerBody(props: { readonly answer: () => string; readonly answering: () => boolean }) {
  const empty = (): boolean => props.answer().trim() === ''
  const menu = textSelectionMenu()
  return (
    <View>
      {empty() ? null : (
        <TextView
          markdown={props.answer()}
          selectable
          ref={menu.ref}
          contextMenu={menu.contextMenu}
          onContextMenuSelect={menu.onContextMenuSelect}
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
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: token('cp-pill-gap') }}>
      <View
        style={{
          width: token('cp-icon'),
          height: token('cp-icon'),
          animationName: reduceMotion() ? 'none' : 'spin',
          animationDuration: '1s',
          animationIterationCount: 'infinite',
        }}
      >
        <Icon name="LoaderCircle" color={token('cp-ink-subtle')} />
      </View>
      <Text
        style={{
          fontSize: token('cp-font-caption'),
          lineHeight: token('cp-font-caption') * 1.5,
          color: token('cp-ink-subtle'),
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
            fontSize: token('cp-font-caption'),
            lineHeight: token('cp-font-caption') * 1.5,
            color: outcome()?.error === true ? token('destructive') : token('cp-ink-subtle'),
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
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: token('cp-pill-gap') }}>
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
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID="auxiliary-retry"
      accessibilityLabel="重问一次"
      accessibilityState={{ disabled: props.busy() }}
      onPress={() => {
        if (!props.busy()) props.onPress()
      }}
      hoverStyle={props.busy() ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        height: token('cp-control-xs'),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: token('cp-pill-gap'),
        paddingHorizontal: token('cp-pad-mid'),
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
        opacity: props.busy() ? 0.5 : 1,
      }}
    >
      <Icon name="RotateCcw" color={token('cp-ink-subtle')} />
      <Text
        style={{
          fontSize: token('cp-font-caption'),
          lineHeight: token('cp-font-caption') * 1.5,
          color: token('cp-ink-subtle'),
        }}
      >
        重问一次
      </Text>
    </Button>
  )
}

function IconButton(props: {
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly testID?: string
  readonly onPress: () => void
}) {
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
      style={{
        width: token('cp-control-xs'),
        height: token('cp-control-xs'),
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
      }}
    >
      <Icon name={props.icon} color={token('cp-ink-subtle')} />
    </Button>
  )
}

function CopyButton(props: { readonly text: () => string }) {
  const { copied, copy } = copyFeedback(2000)
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID="auxiliary-copy"
      accessibilityLabel={copied() ? '已复制' : '复制回答'}
      onPress={() => copy(props.text())}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
      style={{
        width: token('cp-control-xs'),
        height: token('cp-control-xs'),
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
      }}
    >
      <Icon name={copied() ? 'Check' : 'Copy'} color={copied() ? token('foreground') : token('cp-ink-subtle')} />
    </Button>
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
        gap: token('cp-control-gap'),
        marginLeft: token('cp-inset'),
        marginRight: token('cp-inset'),
        marginBottom: token('cp-control-gap'),
        paddingTop: token('cp-pad-mid'),
        paddingBottom: token('cp-pad-mid'),
        paddingLeft: token('cp-pad-x'),
        paddingRight: token('cp-pad-mid'),
        borderWidth: 1,
        borderColor: token('cp-edge'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('surface'),
      }}
    >
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: token('cp-font-caption'),
          lineHeight: token('cp-font-caption') * 1.5,
          color: props.tone() === 'error' ? token('destructive') : token('muted-foreground'),
        }}
      >
        {props.text()}
      </Text>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="auxiliary-notice-close"
        accessibilityLabel="关闭提示"
        onPress={props.onClose}
        hoverStyle={{ backgroundColor: token('cp-hover') }}
        style={{
          width: token('cp-control-xs'),
          height: token('cp-control-xs'),
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: token('radius-sm'),
          borderCurve: 'continuous',
        }}
      >
        <Icon name="X" color={token('cp-ink-subtle')} />
      </Button>
    </View>
  )
}

function answerStyles() {
  const mono = token('font-mono')
  return {
    root: {
      fontSize: token('cp-font-label'),
      lineHeight: token('cp-font-label') * 1.65,
      color: token('cp-timeline-body-ink'),
    },
    paragraph: { marginTop: 0 },
    heading: { marginTop: 0, fontWeight: '600' as const },
    code: {
      fontFamily: mono,
      fontSize: '0.857em' as const,
      backgroundColor: token('cp-hover'),
      borderRadius: token('radius-sm'),
      borderCurve: 'continuous' as const,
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
      fontSize: token('cp-font-label'),
      lineHeight: token('cp-font-label') * 1.65,
    },
  }
}
