import {
  AppDialog,
  BrandMark,
  Button,
  ConfirmDialog,
  Icon,
  MarkdownProse,
  Pressable,
  scrollbarTheme,
  selectableAreaMenu,
  Tab,
  Tabs,
  TextField,
  textSelectionMenu,
} from '@poietica/design-system'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerDelivery,
  type ComposerPastedFile,
  type PaletteMcpServer,
  type PaletteSkill,
} from '@poietica/feature-composer/ui'
import type { JSX } from 'nsh'
import { computed, effect, Image, List, type ListRef, Scroll, signal, Text, token, View } from 'nsh'
import { DiffView, TextView } from 'nsh/base'
import { ImageLightbox } from './image-lightbox'
import { imagesOfDocument, type LightboxImage, type LightboxRequest, type OpenLightbox } from './lightbox-model'
import { QueueBar } from './queue-bar'
import { ThreadTitleMenu } from './thread-title-menu'
import { AnsiOutput } from './timeline/ansi-output'
import { hasAnsi } from './timeline/ansi-text'
import { ConversationMinimap } from './timeline/conversation-minimap'
import { isDelegateCall } from './timeline/delegate'
import { DelegateRows } from './timeline/delegate-rows'
import { groupRows, groupSummary, isGroup, type ProcessGroup, type TimelineRow } from './timeline/group'
import { type InlineImageRefs, imageRefsOf, rewriteInlineImageRefs } from './timeline/image-refs'
import { LinkCard } from './timeline/link-card'
import { linkTargetOf } from './timeline/link-target'
import type {
  AssistantRow,
  CompactionRow,
  InteractionJSON,
  LinkRow,
  NoticeRow,
  RetryRow,
  Row,
  SealRow,
  SubagentView,
  ToolRow,
  UserRow,
} from './timeline/model'
import type { TurnMarkView } from './timeline/outline'
import { toolProseStyles } from './timeline/prose-styles'
import {
  type RememberedReading,
  readingKeyOf,
  readingOf,
  readingPlanOf,
  rememberReading,
} from './timeline/reading-position'
import { persistReadings, readingsHydrated, startReadingStorage } from './timeline/reading-storage'
import { ReplyActionHost, RetryTurn } from './timeline/reply-actions'
import { endsInError, latestReplyTurn, type ReplyPlan, replyPlansOf } from './timeline/reply-plan'
import { RollingThought } from './timeline/rolling-thought'
import { RunningStatus } from './timeline/running-status'
import { ShimmerText } from './timeline/shimmer-text'
import { ConversationStatusBar, type StatusGitData } from './timeline/status-bar'
import { CompactionRowView, ErrorNoticeView, RetryRowView } from './timeline/status-rows'
import type { ThreadSession, WithdrawnMessage } from './timeline/thread-session'
import { TOOL_GLYPH_ICON_NAMES, type ToolGlyph, type ToolGlyphIconName, toolGlyphOfRow } from './timeline/tool-glyph'
import { toolLine } from './timeline/tool-line'
import { facetsOf, type ToolFacets, type ToolImage, toolDiffStatOf } from './timeline/tool-view'
import { TurnChangesBar } from './timeline/turn-changes'
import { describeRewind, type TurnChangesView, type TurnRewindPreview } from './timeline/turn-changes-model'

const GRID = 768
const GUTTER = 24
const LATEST_SLACK = 48
const FOLLOW_BOTTOM = { autoscrollToBottomThreshold: LATEST_SLACK, animated: true }
const FOLLOW_BOTTOM_STILL = { autoscrollToBottomThreshold: LATEST_SLACK, animated: false }
// 展开或收起行内区块会改变内容高度；不加阈值时列表不会把它当新内容跟随到底部
const FOLLOW_NONE: { autoscrollToBottomThreshold?: number; animated?: boolean } = {}
const FOLLOW_SETTLE_MS = 250
const PROSE_GAP = 11.55
const GLYPH_GAP = 4
const DOCK_CLEARANCE = 160
const TOOL_MAX = 608
const TOOL_INDENT = 22
const TOOL_BODY_MAX = TOOL_MAX - TOOL_INDENT
const TOOL_OUTPUT_MAX = 224
const TOOL_DIFF_MAX = 320

interface ToolUIState {
  readonly open: boolean
  readonly tab: 'request' | 'response'
}

const CLOSED_TOOL: ToolUIState = { open: false, tab: 'response' }

const CLOSED_SEAL = false

export interface ToolCardRenderArgs {
  readonly row: () => ToolRow
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly hoveredLink: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
  readonly onHoverLink: (hovering: boolean) => void
  readonly onOpenImage: (src: string) => void
}

export interface ToolCardRenderer {
  readonly handles: (toolName: string) => boolean
  readonly render: (args: ToolCardRenderArgs) => JSX.Element
}

export interface ThreadViewProps {
  readonly session: ThreadSession | null
  readonly title: string
  readonly embedded?: boolean
  readonly onOpenSubagent?: (subagent: {
    readonly agentId: string
    readonly title: string
    readonly type: string
  }) => void
  readonly git?: () => StatusGitData | null
  readonly workspacePath?: string | null
  readonly onOpenFile?: (path: string) => void
  readonly onOpenExternal?: (url: string) => void
  readonly onOpenReview?: () => void
  readonly onOpenReviewFile?: (path: string) => void
  readonly onSwitchBranch?: (branch: string) => Promise<boolean>
  readonly onCreateBranch?: (branch: string) => Promise<boolean>
  readonly onRefreshGit?: () => void
  readonly onCommitGit?: (message: string, stageAll: boolean, push: boolean) => Promise<void>
  readonly onPushGit?: () => Promise<void>
  readonly onCancelBackgroundTask?: (taskId: string) => Promise<boolean>
  readonly onCancelSubagent?: (agentId: string) => Promise<boolean>
  readonly turnChanges?: () => readonly TurnChangesView[]
  readonly onOpenTurnDiff?: (turn: number, path: string) => void
  readonly onPreviewRewind?: (turn: number) => Promise<TurnRewindPreview | null>
  readonly onApplyRewind?: (turn: number) => Promise<void>
  readonly onFork?: (keepTurns: number) => void
  readonly onRewrite?: (turn: number) => void
  readonly onRetry?: () => void
  readonly workspaceName: string | null
  readonly error: string | null
  readonly draft?: string
  readonly draftRevision?: () => number
  readonly onDraftChange?: (text: string) => void
  readonly toolRenderer?: ToolCardRenderer
  readonly pinned?: boolean
  readonly sessionId?: string | null
  readonly onRename?: (title: string) => void
  readonly onSetPinned?: (pinned: boolean) => void
  readonly onExport?: () => void
  readonly onShare?: () => void
  readonly onCopySessionId?: () => void
  readonly onCreateAutomation?: () => void
  readonly renameRequest?: () => number
  readonly focusRequest?: () => number
  readonly slashCommands?: () => readonly ComposerCommand[]
  readonly skills?: () => readonly PaletteSkill[]
  readonly mcpServers?: () => readonly PaletteMcpServer[]
  readonly contextOpenRequest?: () => number
  readonly controlsOpenRequest?: () => { readonly seq: number; readonly pane: 'level' | 'model' } | null
  readonly titling?: () => boolean
  readonly onSubmit?: (text: string, skills: readonly string[], deliverAs: ComposerDelivery) => void
  readonly onRestoreWithdrawn?: (restored: WithdrawnMessage) => void
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
}

export function ThreadView(props: ThreadViewProps) {
  startReadingStorage()
  const session = () => props.session
  const rows = computed(() => props.session?.rows() ?? [])
  const inlineImageRefs = computed(() => imageRefsOf(rows()))
  const subagents = computed(() => props.session?.subagents() ?? [])
  const embedded = () => props.embedded === true
  const dockHeight = signal(0)
  const clearance = (): number => {
    if (embedded()) return 0
    const measured = dockHeight()
    return measured > 0 ? measured : DOCK_CLEARANCE
  }
  const running = () => props.session?.running() === true
  const error = () => props.error
  const hasProduced = (): boolean => {
    const last = rows().at(-1)
    return last !== undefined && last.kind !== 'user'
  }

  const toolState = signal<Readonly<Record<string, ToolUIState>>>({})
  const hoveredTool = signal<string | null>(null)
  const sealOpen = signal<Readonly<Record<number, boolean>>>({})
  const lightbox = signal<LightboxRequest | null>(null)
  const listRef = signal<ListRef | null>(null)
  const atLatest = signal(true)
  const restoring = signal(true)
  const followAnimated = signal(false)
  const followPaused = signal(false)
  const pauseFollow = () => {
    if (atLatest()) followPaused.set(true)
  }
  const openImages: OpenLightbox = (images, index) => {
    if (images.length === 0) return
    lightbox.set({ images, index: Math.max(0, Math.min(index, images.length - 1)) })
  }
  const openLink = (url: string): void => {
    const target = linkTargetOf(url, props.workspacePath ?? null)
    if (target.kind === 'external') props.onOpenExternal?.(target.url)
    else if (target.kind === 'file') props.onOpenFile?.(target.path)
  }
  const toggleSeal = (turn: number) => {
    const open = !(sealOpen()[turn] ?? CLOSED_SEAL)
    if (open) pauseFollow()
    else followPaused.set(false)
    sealOpen.update((all) => ({ ...all, [turn]: open }))
  }
  const stateOf = (key: string): ToolUIState => toolState()[key] ?? CLOSED_TOOL
  const toggleTool = (key: string) => {
    const current = stateOf(key)
    if (current.open) followPaused.set(false)
    else pauseFollow()
    toolState.update((all) => ({ ...all, [key]: { open: !current.open, tab: current.tab } }))
  }
  const chooseToolTab = (key: string, tab: 'request' | 'response') => {
    pauseFollow()
    const current = stateOf(key)
    toolState.update((all) => ({ ...all, [key]: { open: current.open, tab } }))
  }
  const changesOpen = signal<Readonly<Record<number, boolean>>>({})
  const rewinding = signal<number | null>(null)
  const pendingRewind = signal<{
    readonly turn: number
    readonly preview: TurnRewindPreview
    readonly applying: boolean
  } | null>(null)
  const alive = signal(true)
  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  let followTimer: ReturnType<typeof setTimeout> | undefined
  effect(() => () => {
    alive.set(false)
    if (scrollTimer !== undefined) {
      clearTimeout(scrollTimer)
      scrollTimer = undefined
    }
    if (followTimer !== undefined) {
      clearTimeout(followTimer)
      followTimer = undefined
    }
  })
  const turnInfos = computed(() => session()?.turnInfos() ?? [])
  const replyPlans = computed(() => replyPlansOf(rows(), turnInfos(), running()))
  const latestReply = computed(() => latestReplyTurn(replyPlans(), turnInfos()))
  const changesFor = (turn: number): TurnChangesView | undefined =>
    props.turnChanges?.().find((view) => view.turn === turn)
  const timelineRows = computed(() => groupRows(visibleRows(rows(), sealOpen())))
  const replyAnchors = computed(() => lastRowKeysOf(timelineRows()))
  const listReady = (): boolean => {
    const current = session()
    if (current !== null && current.status() === 'loading') return false
    return readingsHydrated() && !restoring()
  }
  let readingSnapshotKey: string | null = null
  let readingSnapshot: RememberedReading | null = null
  let readingSnapshotTaken = false
  const restoreReading = (): RememberedReading | null => {
    const current = session()
    if (current === null) return null
    const key = readingKeyOf(current.threadId, current.agentId)
    if (!readingSnapshotTaken || readingSnapshotKey !== key) {
      readingSnapshotKey = key
      readingSnapshot = readingOf(key)
      readingSnapshotTaken = true
    }
    return readingSnapshot
  }
  const readingPlan = () => readingPlanOf(restoreReading(), timelineRows())
  const openAtEnd = (): boolean => readingPlan().atEnd
  const openIndex = (): number => readingPlan().index
  let restoreToken = 0
  let preparingKey: string | null = null
  const restoreStale = (token: number): boolean => !alive() || token !== restoreToken
  const anchorLoaded = (anchor: string): boolean => timelineRows().some((row) => row.key === anchor)
  const restoreAnchor = async (current: ThreadSession, token: number, anchor: string): Promise<void> => {
    try {
      for (let page = 0; page < 64; page += 1) {
        if (restoreStale(token) || anchorLoaded(anchor)) return
        const before = timelineRows().length
        await current.readEarlier()
        if (restoreStale(token) || timelineRows().length === before) return
      }
    } finally {
      if (!restoreStale(token)) restoring.set(false)
    }
  }
  effect(() => {
    const current = session()
    if (current === null || current.status() === 'loading' || !readingsHydrated()) return
    const key = readingKeyOf(current.threadId, current.agentId)
    if (preparingKey === key) return
    preparingKey = key
    const token = ++restoreToken
    const saved = restoreReading()
    const anchor = saved !== null && !saved.atEnd && saved.position !== null ? saved.anchor : null
    if (anchor === null || anchorLoaded(anchor)) {
      void Promise.resolve().then(() => {
        if (!restoreStale(token)) restoring.set(false)
      })
      return
    }
    void Promise.resolve().then(() => {
      if (!restoreStale(token)) restoring.set(true)
    })
    void restoreAnchor(current, token, anchor)
  })
  let placedKey: string | null = null
  let readingSeq = 0
  effect(() => {
    const current = session()
    if (current === null || !listReady()) return
    const list = listRef()
    if (list === null) return
    const key = readingKeyOf(current.threadId, current.agentId)
    if (placedKey === key) return
    placedKey = key
    const token = ++readingSeq
    void Promise.resolve().then(() => {
      if (!alive() || token !== readingSeq || placedKey !== key) return
      followPaused.set(false)
      followAnimated.set(false)
      const plan = readingPlan()
      atLatest.set(plan.atEnd)
      if (!plan.atEnd && timelineRows().length > 0) {
        list.scrollToIndex({ index: plan.index, viewOffset: -plan.offset, animated: false })
      }
      if (followTimer !== undefined) clearTimeout(followTimer)
      followTimer = setTimeout(() => {
        followTimer = undefined
        if (alive()) followAnimated.set(true)
      }, FOLLOW_SETTLE_MS)
    })
  })
  const toggleChanges = (turn: number) => {
    const open = !(changesOpen()[turn] ?? false)
    if (open) pauseFollow()
    else followPaused.set(false)
    changesOpen.update((all) => ({ ...all, [turn]: open }))
  }
  const requestRewind = (turn: number) => {
    if (props.onPreviewRewind === undefined || rewinding() !== null || pendingRewind() !== null) return
    rewinding.set(turn)
    void props
      .onPreviewRewind(turn)
      .then((preview) => {
        if (!alive() || preview === null) return
        pendingRewind.set({ turn, preview, applying: false })
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive() && rewinding() === turn) rewinding.set(null)
      })
  }
  const confirmRewind = () => {
    const pending = pendingRewind()
    if (pending === null || pending.applying || !pending.preview.canApply || props.onApplyRewind === undefined) return
    pendingRewind.set({ ...pending, applying: true })
    void props
      .onApplyRewind(pending.turn)
      .catch(() => undefined)
      .finally(() => {
        if (alive()) pendingRewind.set(null)
      })
  }
  const cancelRewind = () => {
    const pending = pendingRewind()
    if (pending !== null && !pending.applying) pendingRewind.set(null)
  }
  const retryVisible = () =>
    !embedded() &&
    !running() &&
    props.onRetry !== undefined &&
    session()?.retryAvailable() === true &&
    endsInError(rows())
  const activeTurnId = signal<string | null>(null)
  const minimapPointer = signal<{ readonly x: number; readonly y: number } | null>(null)
  const outlineMarks = computed(() => session()?.outline() ?? [])
  const fallbackActiveId = (): string | undefined => {
    const infos = turnInfos()
    let latest: { readonly turn: number; readonly turnId: string } | undefined
    for (const info of infos) {
      if (latest === undefined || info.turn > latest.turn) latest = { turn: info.turn, turnId: info.turnId }
    }
    return latest?.turnId
  }
  const minimapActiveId = computed(() => {
    const current = activeTurnId()
    if (current !== null && outlineMarks().some((mark) => mark.turnId === current)) return current
    return fallbackActiveId()
  })
  const trackVisibleRows = (info: {
    readonly viewableItems: readonly {
      readonly item: TimelineRow
      readonly index: number
      readonly isViewable: boolean
    }[]
  }) => {
    const visible = info.viewableItems.filter((token) => token.isViewable).sort((a, b) => a.index - b.index)
    if (visible.length === 0) return
    const probe = visible[Math.min(visible.length - 1, Math.floor(visible.length / 3))] ?? visible[0]
    if (probe === undefined) return
    const turn = rowTurnOf(probe.item)
    if (turn <= 0) return
    const found = turnInfos().find((entry) => entry.turn === turn)
    if (found !== undefined && activeTurnId() !== found.turnId) activeTurnId.set(found.turnId)
  }
  let allowedEarlierThread: string | null = null
  let lastScrollOffset = Number.NaN
  const allowEarlier = (): void => {
    const current = session()
    allowedEarlierThread = current?.threadId ?? null
  }
  const recordScrollReading = (key: string, latest: boolean): void => {
    const seq = ++readingSeq
    if (latest) {
      if (rememberReading(key, { atEnd: true, position: null, anchor: null })) persistReadings()
      return
    }
    const list = listRef()
    if (list === null) return
    const rowSnapshot = timelineRows()
    void list
      .measureScrollPosition()
      .then((position) => {
        if (seq !== readingSeq || position === null) return
        const changed = rememberReading(key, {
          atEnd: false,
          position,
          anchor: rowSnapshot[position.index]?.key ?? null,
        })
        if (changed) persistReadings()
      })
      .catch(() => undefined)
  }
  const scrollToTurn = (ordinal: number): void => {
    const index = timelineRows().findIndex((row) => rowTurnOf(row) === ordinal)
    if (index >= 0) listRef()?.scrollToIndex({ index, animated: true, viewPosition: 0 })
  }
  const returnToLatest = (): void => {
    followPaused.set(false)
    atLatest.set(true)
    listRef()?.scrollToEnd({ animated: false })
  }
  const selectMinimapMark = (mark: TurnMarkView): void => {
    const current = session()
    if (current === null) return
    void current.revealTurn(mark).then(() => {
      if (!alive()) return
      if (scrollTimer !== undefined) clearTimeout(scrollTimer)
      scrollTimer = setTimeout(() => {
        scrollTimer = undefined
        if (!alive()) return
        scrollToTurn(mark.ordinal)
        activeTurnId.set(mark.turnId)
      }, 0)
    })
  }

  return (
    <View testID="thread" style={{ flex: 1, minHeight: 0, backgroundColor: token('cp-ground') }}>
      <If when={!embedded()}>
        <View
          testID="thread-header"
          style={{
            height: token('cp-control') + 8,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'flex-end',
            paddingHorizontal: GUTTER,
            backgroundColor: token('cp-ground'),
          }}
        >
          <ThreadTitleMenu
            title={props.title}
            pinned={props.pinned ?? false}
            sessionId={props.sessionId ?? null}
            onRename={props.onRename}
            onSetPinned={props.onSetPinned}
            onExport={props.onExport}
            onShare={props.onShare}
            onCopySessionId={props.onCopySessionId}
            onCreateAutomation={props.onCreateAutomation}
            renameRequest={props.renameRequest}
            titling={props.titling}
          />
          <View style={{ flex: 1 }} />
        </View>
      </If>

      <View
        style={{ flex: 1, minHeight: 0, position: 'relative' }}
        onMouseMove={(event) => minimapPointer.set({ x: event.position.x, y: event.position.y })}
        onMouseLeave={() => minimapPointer.set(null)}
      >
        <If when={listReady()}>
          <List
            testID="thread-list"
            each={timelineRows()}
            keyExtractor={(row) => row.key}
            initialScrollAtEnd={openAtEnd()}
            initialScrollIndex={openIndex()}
            maintainVisibleContentPosition={
              followPaused() ? FOLLOW_NONE : followAnimated() ? FOLLOW_BOTTOM : FOLLOW_BOTTOM_STILL
            }
            scrollbar={scrollbarTheme(false)}
            ref={(node) => listRef.set(node)}
            onLoadMoreAtStart={() => {
              const current = session()
              if (current === null || current.threadId !== allowedEarlierThread) return
              void current.readEarlier()
            }}
            onScrollDragStart={() => allowEarlier()}
            loadMoreAtStartThreshold={1}
            onScroll={(event) => {
              if (!alive() || event.size.height <= 0 || event.contentSize.height <= 0) return
              if (!Number.isNaN(lastScrollOffset) && event.offset.y < lastScrollOffset - 0.5) allowEarlier()
              lastScrollOffset = event.offset.y
              const distance = event.contentSize.height - event.size.height - event.offset.y
              const latest = distance <= LATEST_SLACK
              atLatest.set(latest)
              if (latest && followPaused()) followPaused.set(false)
              const current = session()
              if (current === null) return
              const key = readingKeyOf(current.threadId, current.agentId)
              if (placedKey !== key) return
              recordScrollReading(key, latest)
            }}
            onViewableItemsChange={trackVisibleRows}
            header={() => <View style={{ height: GUTTER }} />}
            footer={() => (
              <View style={{ flexDirection: 'column' }}>
                <If when={running()}>
                  <View style={{ paddingHorizontal: GUTTER }}>
                    <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
                      <RunningStatus divided={hasProduced()} rows={rows()} approval={session()?.approval() ?? null} />
                    </View>
                  </View>
                </If>
                <If when={retryVisible()}>
                  <View style={{ paddingHorizontal: GUTTER }}>
                    <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
                      <RetryTurn onRetry={() => props.onRetry?.()} />
                    </View>
                  </View>
                </If>
                <View style={{ height: clearance() }} />
              </View>
            )}
            style={{ flex: 1, minHeight: 0 }}
          >
            {(row) => (
              <TranscriptRow
                row={row()}
                toolState={toolState}
                hoveredTool={hoveredTool}
                sealOpen={sealOpen}
                subagents={subagents}
                onOpenImage={openImages}
                onOpenLink={openLink}
                inlineImageRefs={inlineImageRefs}
                onToggleSeal={toggleSeal}
                onToggleTool={toggleTool}
                onChooseToolTab={chooseToolTab}
                onHoverTool={(key) => hoveredTool.set(key)}
                toolRenderer={props.toolRenderer}
                onOpenSubagent={props.onOpenSubagent}
                live={running}
                replyPlans={replyPlans}
                latestReply={latestReply}
                replyAnchors={replyAnchors}
                changesFor={changesFor}
                changesOpen={changesOpen}
                rewinding={rewinding}
                onToggleChanges={toggleChanges}
                onRewindTurn={requestRewind}
                onOpenTurnDiff={props.onOpenTurnDiff}
                onFork={props.onFork}
                onRewrite={props.onRewrite}
              />
            )}
          </List>
        </If>

        <If when={!atLatest()}>
          <Pressable
            testID="thread-to-latest"
            accessibilityLabel="回到最新"
            onPress={() => {
              followPaused.set(false)
              listRef()?.scrollToEnd({ animated: true })
            }}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: clearance() + 16,
              alignItems: 'center',
            }}
          >
            <View
              hoverStyle={{ backgroundColor: token('cp-overlay-hover') }}
              style={{
                width: token('cp-control'),
                height: token('cp-control'),
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                borderWidth: 1,
                borderColor: token('cp-to-latest-edge'),
                backgroundColor: token('cp-surface'),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ArrowDown" color={token('cp-ink')} />
            </View>
          </Pressable>
        </If>

        <ConversationMinimap
          marks={outlineMarks}
          pointer={minimapPointer}
          activeId={minimapActiveId}
          busyId={() => session()?.revealing() ?? null}
          onSelect={selectMinimapMark}
        />

        <View
          testID="thread-veil"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: token('cp-line') * 2,
            backgroundColor: token('cp-ground'),
            maskImage:
              'linear-gradient(to bottom, rgb(0 0 0 / 1), rgb(0 0 0 / 0.942) 20%, rgb(0 0 0 / 0.683) 40%, rgb(0 0 0 / 0.317) 60%, rgb(0 0 0 / 0.058) 80%, rgb(0 0 0 / 0) 100%)',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        <If when={!embedded()}>
          <View
            testID="thread-dock"
            onLayout={(event) => dockHeight.set(event.bounds.size.height)}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              paddingTop: 8,
              paddingBottom: GUTTER,
              paddingHorizontal: GUTTER,
              pointerEvents: 'box-none',
            }}
          >
            <View
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: GUTTER + token('cp-radius'),
                backgroundColor: token('cp-ground'),
              }}
            />
            <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center', pointerEvents: 'auto' }}>
              <ConversationStatusBar
                session={session}
                goal={() => session()?.goal()}
                onPauseGoal={() => session()?.pauseGoal() ?? Promise.resolve(null)}
                onResumeGoal={() => session()?.resumeGoal() ?? Promise.resolve(null)}
                git={props.git}
                workspaceName={() => props.workspaceName}
                workspacePath={() => props.workspacePath ?? null}
                onOpenReview={props.onOpenReview}
                onOpenReviewFile={props.onOpenReviewFile}
                onSwitchBranch={props.onSwitchBranch}
                onCreateBranch={props.onCreateBranch}
                onRefreshGit={props.onRefreshGit}
                onCommitGit={props.onCommitGit}
                onPushGit={props.onPushGit}
                onOpenSubagent={props.onOpenSubagent}
                onCancelBackgroundTask={props.onCancelBackgroundTask}
                onCancelSubagent={props.onCancelSubagent}
              />
              <ExtraBars session={session()} onOpenImages={openImages} onRestoreWithdrawn={props.onRestoreWithdrawn} />
              {error() === null ? null : (
                <Text
                  testID="thread-error"
                  style={{ fontSize: 13, lineHeight: 19.5, color: token('cp-timeline-danger-text'), marginBottom: 8 }}
                >
                  {error()}
                </Text>
              )}
              <Composer
                workspaceName={props.workspaceName}
                placeholder="继续这条对话"
                running={running()}
                showContext={false}
                threadId={props.session?.threadId ?? null}
                draft={props.draft ?? ''}
                draftRevision={props.draftRevision}
                controls={() => session()?.controls() ?? []}
                controlsPending={() => session()?.controlsPending() ?? true}
                usage={() => session()?.usage()}
                skills={props.skills}
                mcpServers={props.mcpServers}
                slashCommands={props.slashCommands}
                contextOpenRequest={props.contextOpenRequest}
                controlsOpenRequest={props.controlsOpenRequest}
                onSelectControl={(controlId, value) => void session()?.selectControl(controlId, value)}
                onDraftChange={(text) => props.onDraftChange?.(text)}
                onSubmit={(text, skills, deliverAs) => {
                  if (props.onSubmit !== undefined) props.onSubmit(text, skills, deliverAs)
                  else void session()?.send(text, deliverAs, [], undefined, skills)
                  returnToLatest()
                }}
                onStop={() => void session()?.cancel()}
                focusRequest={props.focusRequest}
                attachments={props.attachments}
                onAddAttachments={props.onAddAttachments}
                onRemoveAttachment={props.onRemoveAttachment}
                onOpenImage={openImages}
                onPasteAttachments={props.onPasteAttachments}
                onDropFiles={props.onDropFiles}
              />
            </View>
          </View>
        </If>
      </View>

      <ImageLightbox
        request={() => lightbox()}
        onIndexChange={(index) => {
          lightbox.update((current) => (current === null ? null : { ...current, index }))
        }}
        onClose={() => lightbox.set(null)}
      />
      <If when={pendingRewind() !== null}>
        <RewindDialog pending={pendingRewind} onCancel={cancelRewind} onConfirm={confirmRewind} />
      </If>
    </View>
  )
}

function RewindDialog(props: {
  readonly pending: () => {
    readonly turn: number
    readonly preview: TurnRewindPreview
    readonly applying: boolean
  } | null
  readonly onCancel: () => void
  readonly onConfirm: () => void
}) {
  const pending = (): { readonly turn: number; readonly preview: TurnRewindPreview; readonly applying: boolean } =>
    props.pending() ?? { turn: 0, preview: { safe: [], unsafe: [], canApply: false }, applying: false }
  const description = (): string => describeRewind(pending().preview)
  return (
    <If
      when={pending().preview.canApply}
      else={
        <AppDialog
          open
          title="撤销本轮文件改动"
          testID="turn-rewind-dialog"
          onOpenChange={(event) => {
            if (!event.open) props.onCancel()
          }}
          style={{
            maxWidth: 448,
            padding: 20,
            gap: 20,
            borderWidth: 0,
            backgroundColor: token('popover'),
          }}
          class="shadow-float dark:shadow-float"
        >
          <View style={{ gap: 10 }}>
            <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '600', color: token('foreground') }}>
              撤销本轮文件改动
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 24, color: token('muted-foreground') }}>{description()}</Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
            <Button
              testID="turn-rewind-blocked-cancel"
              onPress={props.onCancel}
              variant="ghost"
              style={{ boxShadow: 'none' }}
            >
              <Text>取消</Text>
            </Button>
            <Button testID="turn-rewind-blocked-confirm" disabled style={{ boxShadow: 'none' }}>
              <Text>撤销</Text>
            </Button>
          </View>
        </AppDialog>
      }
    >
      <ConfirmDialog
        testID="turn-rewind-dialog"
        open
        title="撤销本轮文件改动"
        description={description()}
        confirmLabel="撤销"
        busy={pending().applying}
        onConfirm={props.onConfirm}
        onClose={props.onCancel}
      />
    </If>
  )
}

function ExtraBars(props: {
  readonly session: ThreadSession | null
  readonly onOpenImages: OpenLightbox
  readonly onRestoreWithdrawn?: (restored: WithdrawnMessage) => void
}) {
  const approval = () => props.session?.approval() ?? null
  const queue = () => props.session?.queue() ?? []
  if (props.session === null) return null
  return (
    <>
      {approval() === null ? null : <ApprovalBar session={props.session} interaction={approval() as InteractionJSON} />}
      {queue().length === 0 ? null : (
        <QueueBar session={props.session} onOpenImages={props.onOpenImages} onRestore={props.onRestoreWithdrawn} />
      )}
    </>
  )
}

function ApprovalBar(props: { session: ThreadSession; interaction: InteractionJSON }) {
  const request = (props.interaction.request ?? {}) as {
    title?: unknown
    detail?: unknown
    message?: unknown
    toolName?: unknown
    planMarkdown?: unknown
  }
  const title = stringField(request.title) ?? stringField(request.toolName) ?? '需要批准'
  const detail = stringField(request.detail) ?? stringField(request.message) ?? stringField(request.planMarkdown)
  const kind = props.interaction.interactionKind

  if (kind === 'confirm') return <ConfirmBar session={props.session} request={props.interaction.request} />
  if (kind === 'select') return <SelectBar session={props.session} request={props.interaction.request} />
  if (kind === 'input') return <InputBar session={props.session} request={props.interaction.request} />
  if (kind === 'question') return <QuestionBar session={props.session} request={props.interaction.request} />

  return (
    <View
      testID="approval-bar"
      style={{
        width: '100%',
        maxWidth: GRID - 32,
        alignSelf: 'center',
        marginBottom: -3,
        minHeight: 36,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 4,
        paddingBottom: 4,
        paddingLeft: 12,
        paddingRight: 5,
        borderTopLeftRadius: token('radius-xl'),
        borderTopRightRadius: token('radius-xl'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-dock-glass'),
      }}
    >
      <Icon name="ShieldAlert" color={token('cp-ink-muted')} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: token('cp-ink') }}>
        {detail === undefined ? title : `${title}：${detail}`}
      </Text>
      {kind === 'approval' ? (
        <>
          <ActionPill
            label="批准"
            lead
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'approve', scope: 'once', feedback: null })
            }
          />
          <ActionPill
            label="本次会话都批准"
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'approve', scope: 'session', feedback: null })
            }
          />
          <ActionPill
            label="拒绝"
            onPress={() =>
              void props.session.respond({ kind: 'approval', decision: 'reject', scope: 'once', feedback: null })
            }
          />
        </>
      ) : kind === 'plan' ? (
        <>
          <ActionPill
            label="批准"
            lead
            onPress={() => void props.session.respond({ kind: 'plan', decision: 'approve', feedback: null })}
          />
          <ActionPill
            label="拒绝"
            onPress={() => void props.session.respond({ kind: 'plan', decision: 'reject', feedback: null })}
          />
        </>
      ) : (
        <ActionPill label="知道了" lead onPress={() => void props.session.respond({ kind: 'dismiss' })} />
      )}
    </View>
  )
}

function InteractionShell(props: { testID: string; children: JSX.Element }) {
  return (
    <View
      testID={props.testID}
      style={{
        width: '100%',
        maxWidth: GRID - 32,
        alignSelf: 'center',
        marginBottom: -3,
        gap: 6,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderTopLeftRadius: token('radius-xl'),
        borderTopRightRadius: token('radius-xl'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-dock-glass'),
      }}
    >
      {props.children}
    </View>
  )
}

function ConfirmBar(props: { session: ThreadSession; request: unknown }) {
  const title = stringField(props.request, 'title') ?? '确认'
  const message = stringField(props.request, 'message')
  return (
    <InteractionShell testID="confirm-bar">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="ShieldAlert" color={token('cp-ink-muted')} />
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: token('cp-ink') }}>
          {message === undefined ? title : `${title}：${message}`}
        </Text>
        <ActionPill label="确认" lead onPress={() => void props.session.respond({ kind: 'confirm', value: true })} />
        <ActionPill label="取消" onPress={() => void props.session.respond({ kind: 'confirm', value: false })} />
      </View>
    </InteractionShell>
  )
}

function SelectBar(props: { session: ThreadSession; request: unknown }) {
  const title = stringField(props.request, 'title') ?? '选一项'
  const options = stringList(props.request, 'options')
  return (
    <InteractionShell testID="select-bar">
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('cp-ink') }}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <Each of={options} key="index">
          {(option) => (
            <ActionPill
              label={option()}
              onPress={() => void props.session.respond({ kind: 'select', value: option() })}
            />
          )}
        </Each>
        <ActionPill label="跳过" onPress={() => void props.session.respond({ kind: 'select', value: null })} />
      </View>
    </InteractionShell>
  )
}

function InputBar(props: { session: ThreadSession; request: unknown }) {
  const text = signal('')
  const title = stringField(props.request, 'title') ?? '输入'
  const placeholder = stringField(props.request, 'placeholder')
  const multiline = booleanField(props.request, 'multiline') === true
  const answer = (value: string | null) => void props.session.respond({ kind: 'input', value })
  return (
    <InteractionShell testID="input-bar">
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('cp-ink') }}>{title}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ flex: 1 }}>
          <TextField
            testID="input-bar-field"
            value={text()}
            placeholder={placeholder ?? ''}
            multiline={multiline}
            onChange={(value) => text.set(value)}
            onSubmit={() => answer(text() === '' ? null : text())}
          />
        </View>
        <ActionPill label="提交" lead onPress={() => answer(text() === '' ? null : text())} />
        <ActionPill label="跳过" onPress={() => answer(null)} />
      </View>
    </InteractionShell>
  )
}

interface QuestionOptionJSON {
  readonly id: string
  readonly label: string
}

interface QuestionJSON {
  readonly id: string
  readonly prompt: string
  readonly multiple: boolean
  readonly allowCustom: boolean
  readonly options: readonly QuestionOptionJSON[]
}

function QuestionBar(props: { session: ThreadSession; request: unknown }) {
  const questions = questionList(props.request)
  const chosen = signal<Readonly<Record<string, readonly string[]>>>({})
  const custom = signal<Readonly<Record<string, string>>>({})
  const selectedOf = (questionId: string): readonly string[] => chosen()[questionId] ?? []
  const toggle = (question: QuestionJSON, optionId: string) => {
    const current = selectedOf(question.id)
    const next = current.includes(optionId)
      ? current.filter((id) => id !== optionId)
      : question.multiple
        ? [...current, optionId]
        : [optionId]
    chosen.update((all) => ({ ...all, [question.id]: next }))
  }
  const answer = (skip: boolean) => {
    const answers: Record<string, { selected: readonly string[]; custom: string | null }> = {}
    for (const question of questions) {
      const selected = skip ? [] : selectedOf(question.id)
      const text = skip ? '' : (custom()[question.id] ?? '')
      answers[question.id] = { selected, custom: text === '' ? null : text }
    }
    void props.session.respond({ kind: 'question', answers })
  }

  return (
    <InteractionShell testID="question-bar">
      <Each of={questions} key={(question) => question.id}>
        {(question) => (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, color: token('cp-ink') }}>{question().prompt}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <Each of={question().options} key={(option) => option.id}>
                {(option) => (
                  <ActionPill
                    label={option().label}
                    lead={selectedOf(question().id).includes(option().id)}
                    onPress={() => toggle(question(), option().id)}
                  />
                )}
              </Each>
            </View>
            {question().allowCustom ? (
              <TextField
                testID={`question-custom-${question().id}`}
                value={custom()[question().id] ?? ''}
                placeholder="自己写一句"
                onChange={(value) => custom.update((all) => ({ ...all, [question().id]: value }))}
              />
            ) : null}
          </View>
        )}
      </Each>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
        <ActionPill label="跳过" onPress={() => answer(true)} />
        <ActionPill label="提交" lead onPress={() => answer(false)} />
      </View>
    </InteractionShell>
  )
}

function booleanField(value: unknown, key: string): boolean | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'boolean' ? found : undefined
}

function stringList(value: unknown, key: string): readonly string[] {
  if (value === null || typeof value !== 'object') return []
  const found = Reflect.get(value, key)
  if (!Array.isArray(found)) return []
  return found.filter((item): item is string => typeof item === 'string')
}

function questionList(value: unknown): readonly QuestionJSON[] {
  if (value === null || typeof value !== 'object') return []
  const found = Reflect.get(value, 'questions')
  if (!Array.isArray(found)) return []
  return found.flatMap((entry) => {
    const question = questionOf(entry)
    return question === undefined ? [] : [question]
  })
}

function questionOf(value: unknown): QuestionJSON | undefined {
  const id = stringField(value, 'id')
  const prompt = stringField(value, 'prompt')
  if (id === undefined || prompt === undefined) return undefined
  return {
    id,
    prompt,
    multiple: booleanField(value, 'multiple') === true,
    allowCustom: booleanField(value, 'allowCustom') === true,
    options: questionOptionsOf(value),
  }
}

function questionOptionsOf(value: unknown): readonly QuestionOptionJSON[] {
  if (value === null || typeof value !== 'object') return []
  const found = Reflect.get(value, 'options')
  if (!Array.isArray(found)) return []
  const options: QuestionOptionJSON[] = []
  for (const entry of found) {
    const id = stringField(entry, 'id')
    const label = stringField(entry, 'label')
    if (id !== undefined && label !== undefined) options.push({ id, label })
  }
  return options
}

function ActionPill(props: { label: string; lead?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('cp-input-hover') }}
      style={{
        height: 28,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 10,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: props.lead === true ? token('sidebar-accent') : token('cp-hover'),
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          fontWeight: props.lead === true ? '600' : '500',
          color: token('cp-ink'),
        }}
      >
        {props.label}
      </Text>
    </Pressable>
  )
}

function stringField(value: unknown, ...keys: readonly string[]): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  for (const key of keys) {
    const found = Reflect.get(value, key)
    if (typeof found === 'string' && found !== '') return found
  }
  return undefined
}

interface ToolCardProps {
  readonly row: ToolRow
  readonly inGroup?: boolean
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly subagents: () => readonly SubagentView[]
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly onToggleTool: (key: string) => void
  readonly onChooseToolTab: (key: string, tab: 'request' | 'response') => void
  readonly onHoverTool: (key: string | null) => void
  readonly toolRenderer?: ToolCardRenderer
  readonly onOpenSubagent?: ThreadViewProps['onOpenSubagent']
}

function ToolCard(props: ToolCardProps) {
  const custom = () => props.toolRenderer?.handles(props.row.name) === true
  const delegate = () => isDelegateCall(props.row)
  const prose = () => props.row.name === 'intelligent_ui' || props.row.name === 'intelligent_ui_chart'
  const pending = () => prose() && props.row.state === 'running'
  return (
    <If when={!pending()}>
      <View style={{ paddingVertical: props.inGroup === true ? 0 : prose() ? PROSE_GAP : GLYPH_GAP }}>
        <If
          when={delegate()}
          else={
            <If when={custom()} else={<StandardToolCard {...props} />}>
              {() =>
                props.toolRenderer!.render({
                  row: () => props.row,
                  open: () => (props.toolState()[props.row.key] ?? CLOSED_TOOL).open,
                  hovered: () => props.hoveredTool() === props.row.key,
                  hoveredLink: () => props.hoveredTool() === `${props.row.key}:link`,
                  onToggle: () => props.onToggleTool(props.row.key),
                  onHover: (hovering) => props.onHoverTool(hovering ? props.row.key : null),
                  onHoverLink: (hovering) => props.onHoverTool(hovering ? `${props.row.key}:link` : null),
                  onOpenImage: (src: string) => props.onOpenImage([{ src, alt: '' }], 0),
                })
              }
            </If>
          }
        >
          <DelegateRows row={props.row} subagents={props.subagents} onOpenSubagent={props.onOpenSubagent} />
        </If>
      </View>
    </If>
  )
}

function StandardToolCard(props: ToolCardProps) {
  const facets = () => facetsOf(props.row)
  const state = () => props.toolState()[props.row.key] ?? CLOSED_TOOL
  const open = () => state().open
  const hovered = () => props.hoveredTool() === props.row.key
  const ink = () =>
    props.row.state === 'error'
      ? token('cp-timeline-danger-text')
      : hovered()
        ? token('cp-ink')
        : token('cp-timeline-quiet-text')

  const stat = () => toolDiffStatOf(props.row)
  const added = (): number => stat()?.added ?? 0
  const deleted = (): number => stat()?.removed ?? 0
  const statColor = (kind: 'added' | 'removed'): string =>
    token(kind === 'added' ? 'cp-diff-added-text' : 'cp-diff-removed-text')

  return (
    <>
      <Pressable
        testID={`tool-${props.row.key}`}
        focusable
        accessibilityLabel={toolLine(props.row.name, props.row.input)}
        accessibilityState={{ expanded: open() }}
        onPress={() => props.onToggleTool(props.row.key)}
        onMouseEnter={() => props.onHoverTool(props.row.key)}
        onMouseLeave={() => props.onHoverTool(null)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <ToolGlyphIcon glyph={toolGlyphOfRow(props.row)} color={ink()} />
        <ShimmerText
          active={props.row.state === 'running'}
          base={props.row.state === 'running' ? token('cp-timeline-quiet-text') : ink()}
          sweep={token('cp-ink')}
          shrink
          testID={`tool-label-${props.row.key}`}
          text={toolLine(props.row.name, props.row.input)}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
        <If when={added() > 0}>
          <Text style={{ fontSize: 13, lineHeight: 17, color: statColor('added') }}>+{added()}</Text>
        </If>
        <If when={deleted() > 0}>
          <Text style={{ fontSize: 13, lineHeight: 17, color: statColor('removed') }}>−{deleted()}</Text>
        </If>
        <View
          testID={`tool-chevron-${props.row.key}`}
          style={{
            width: 16,
            height: 16,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: open() || hovered() ? 1 : 0,
            rotate: open() ? 0 : -90,
          }}
        >
          <Icon name="ChevronDown" color={token('cp-timeline-quiet-text')} />
        </View>
      </Pressable>

      {open() ? (
        <ToolDrawer
          row={props.row}
          facets={facets()}
          state={state()}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          onChooseTab={props.onChooseToolTab}
        />
      ) : null}
    </>
  )
}

function ToolDrawer(props: {
  readonly row: ToolRow
  readonly facets: ToolFacets
  readonly state: ToolUIState
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly onChooseTab: (key: string, tab: 'request' | 'response') => void
}) {
  const emptyNote = () => (props.row.state === 'running' ? 'Running...' : '这次调用没有返回内容。')
  const response = () => props.facets.response ?? emptyNote()

  return (
    <View
      testID={`tool-drawer-${props.row.key}`}
      style={{
        marginTop: token('cp-control-gap'),
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: token('cp-radius-item'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-drawer-surface'),
        overflow: 'hidden',
      }}
    >
      {props.facets.diffs.length > 0 ? (
        <Each of={props.facets.diffs} key={(file) => file.path}>
          {(file) => <DiffFilePanel file={file()} />}
        </Each>
      ) : props.facets.patch !== null ? (
        <PatchPanel patch={props.facets.patch} />
      ) : props.facets.shape === 'tabs' ? (
        <TabsDrawer
          facets={props.facets}
          state={props.state}
          row={props.row}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          onChooseTab={props.onChooseTab}
        />
      ) : props.facets.shape === 'flow' ? (
        <>
          <ToolPanel
            row={props.row}
            part="request"
            text={props.facets.request ?? emptyNote()}
            onOpenImage={props.onOpenImage}
            onOpenLink={props.onOpenLink}
          />
          <ToolPanel
            row={props.row}
            part="response"
            text={response()}
            images={props.facets.images}
            onOpenImage={props.onOpenImage}
            onOpenLink={props.onOpenLink}
            seam
          />
        </>
      ) : (
        <ToolPanel
          row={props.row}
          part="response"
          text={response()}
          images={props.facets.images}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
        />
      )}
    </View>
  )
}

function TabsDrawer(props: {
  readonly row: ToolRow
  readonly facets: ToolFacets
  readonly state: ToolUIState
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly onChooseTab: (key: string, tab: 'request' | 'response') => void
}) {
  const active = () => (props.facets.response === null ? 'request' : props.state.tab)
  const emptyNote = () => (props.row.state === 'running' ? 'Running...' : '这次调用没有返回内容。')
  return (
    <>
      <Tabs accessibilityLabel="工具调用详情" class="flex-row items-center gap-1.5 px-3 py-1.5">
        <Tab
          selected={active() === 'request'}
          accessibilityLabel="输入"
          onPress={() => props.onChooseTab(props.row.key, 'request')}
          hoverStyle={{ backgroundColor: token('cp-timeline-output-surface') }}
          style={{
            height: token('cp-control-sm'),
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 10,
            borderRadius: token('cp-radius-item'),
            borderCurve: 'continuous',
            backgroundColor: active() === 'request' ? token('cp-timeline-tabs-active') : 'transparent',
          }}
        >
          <Text
            style={{
              fontSize: 13,
              lineHeight: 13,
              color: active() === 'request' ? token('cp-ink') : token('cp-ink-subtle'),
            }}
          >
            输入
          </Text>
        </Tab>
        <Tab
          selected={active() === 'response'}
          accessibilityLabel="输出"
          onPress={() => props.onChooseTab(props.row.key, 'response')}
          hoverStyle={{ backgroundColor: token('cp-timeline-output-surface') }}
          style={{
            height: token('cp-control-sm'),
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 10,
            borderRadius: token('cp-radius-item'),
            borderCurve: 'continuous',
            backgroundColor: active() === 'response' ? token('cp-timeline-tabs-active') : 'transparent',
          }}
        >
          <Text
            style={{
              fontSize: 13,
              lineHeight: 13,
              color: active() === 'response' ? token('cp-ink') : token('cp-ink-subtle'),
            }}
          >
            输出
          </Text>
        </Tab>
      </Tabs>
      <ToolPanel
        row={props.row}
        part={active()}
        text={active() === 'request' ? (props.facets.request ?? '') : (props.facets.response ?? emptyNote())}
        images={active() === 'response' ? props.facets.images : undefined}
        onOpenImage={props.onOpenImage}
        onOpenLink={props.onOpenLink}
      />
    </>
  )
}

function ToolPanel(props: {
  readonly row: ToolRow
  readonly part: string
  readonly text: string
  readonly images?: readonly ToolImage[]
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly seam?: boolean
}) {
  const menu = textSelectionMenu()
  const slides = (): readonly LightboxImage[] =>
    (props.images ?? []).map((image, at) => ({
      src: `data:${image.mimeType};base64,${image.data}`,
      alt: `截图 ${String(at + 1)}`,
    }))
  const panel = (
    <Scroll testID={`tool-scroll-${props.row.key}-${props.part}`} style={{ maxHeight: TOOL_OUTPUT_MAX }}>
      <View style={{ paddingVertical: 10, paddingHorizontal: 12 }}>
        <If
          when={hasAnsi(props.text)}
          else={
            <TextView
              testID={`tool-panel-${props.row.key}-${props.part}`}
              markdown={props.text}
              selectable
              ref={menu.ref}
              onContextMenu={menu.onContextMenu}
              codeBlockLanguageLabel={false}
              codeBlockScrollbar={false}
              onLinkPress={(event) => props.onOpenLink?.(event.url)}
              styles={toolProseStyles()}
            />
          }
        >
          <AnsiOutput testID={`tool-ansi-${props.row.key}-${props.part}`} text={props.text} />
        </If>
        {props.images === undefined || props.images.length === 0 ? null : (
          <View style={{ flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <Each of={props.images} key="index">
              {(image, index) => (
                <Pressable
                  testID={`tool-image-${props.row.key}-${index()}`}
                  focusable
                  accessibilityLabel="查看截图"
                  onPress={() => props.onOpenImage(slides(), index())}
                  style={{ alignSelf: 'flex-start', maxWidth: '100%' }}
                >
                  <Image
                    src={`data:${image().mimeType};base64,${image().data}`}
                    accessibilityLabel="截图"
                    style={{
                      maxWidth: '100%',
                      maxHeight: TOOL_OUTPUT_MAX,
                      borderRadius: token('cp-radius-item'),
                      borderCurve: 'continuous',
                    }}
                  />
                </Pressable>
              )}
            </Each>
          </View>
        )}
      </View>
    </Scroll>
  )
  if (props.seam !== true) return panel
  return (
    <View style={{ position: 'relative' }}>
      {panel}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 1,
          backgroundColor: token('cp-timeline-seam'),
          pointerEvents: 'none',
        }}
      />
    </View>
  )
}

function DiffFilePanel(props: {
  readonly file: { readonly path: string; readonly oldText: string; readonly newText: string }
}) {
  const height = () => diffHeight(diffVisibleRows(props.file.oldText, props.file.newText))
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: token('cp-hairline') }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12 }}>
        <Icon name="FileText" color={token('cp-ink-subtle')} />
        <Text
          style={{
            fontFamily: token('font-mono'),
            fontSize: 12,
            lineHeight: 18,
            color: token('cp-timeline-quiet-text'),
            numberOfLines: 1,
          }}
        >
          {baseName(props.file.path)}
        </Text>
      </View>
      <DiffView
        testID={`tool-diff-${props.file.path}`}
        oldValue={props.file.oldText}
        newValue={props.file.newText}
        language={props.file.path}
        layout="unified"
        fontSize={12}
        lineHeight={20}
        contentInset={{ top: 6, bottom: 6 }}
        style={{ height: height() }}
      />
    </View>
  )
}

function PatchPanel(props: { readonly patch: string }) {
  const height = () => diffHeight(patchRows(props.patch))
  return (
    <DiffView
      testID="tool-patch"
      patch={props.patch}
      layout="unified"
      fontSize={12}
      lineHeight={20}
      contentInset={{ top: 6, bottom: 6 }}
      style={{ height: height() }}
    />
  )
}

function diffHeight(rows: number): number {
  return Math.min(TOOL_DIFF_MAX, Math.max(20, rows * 20 + 12))
}

function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/u)
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

function diffVisibleRows(oldText: string, newText: string): number {
  const before = linesOf(oldText)
  const after = linesOf(newText)
  let first = 0
  while (first < before.length && first < after.length && before[first] === after[first]) first += 1
  let lastBefore = before.length - 1
  let lastAfter = after.length - 1
  while (lastBefore >= first && lastAfter >= first && before[lastBefore] === after[lastAfter]) {
    lastBefore -= 1
    lastAfter -= 1
  }
  if (lastBefore < first && lastAfter < first) return 0
  const above = Math.min(3, first)
  const below = Math.min(3, before.length - 1 - lastBefore, after.length - 1 - lastAfter)
  const rows = above + (lastBefore - first + 1) + (lastAfter - first + 1) + below
  const gaps = (first > 3 ? 1 : 0) + (before.length - 1 - lastBefore > 3 ? 1 : 0)
  return rows + gaps
}

function patchRows(patch: string): number {
  let rows = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) rows += 1
    else if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue
      rows += 1
    }
  }
  return rows
}

function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut === -1 ? path : path.slice(cut + 1)
}

interface ToolContentProps {
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly sealOpen: () => Readonly<Record<number, boolean>>
  readonly subagents: () => readonly SubagentView[]
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly inlineImageRefs?: () => InlineImageRefs
  readonly onToggleSeal: (turn: number) => void
  readonly onToggleTool: (key: string) => void
  readonly onChooseToolTab: (key: string, tab: 'request' | 'response') => void
  readonly onHoverTool: (key: string | null) => void
  readonly toolRenderer?: ToolCardRenderer
  readonly onOpenSubagent?: ThreadViewProps['onOpenSubagent']
  readonly live: () => boolean
}

interface ToolRowProps extends ToolContentProps {
  readonly replyPlans: () => ReadonlyMap<number, ReplyPlan>
  readonly latestReply: () => number | null
  readonly replyAnchors: () => ReadonlySet<string>
  readonly changesFor: (turn: number) => TurnChangesView | undefined
  readonly changesOpen: () => Readonly<Record<number, boolean>>
  readonly rewinding: () => number | null
  readonly onToggleChanges: (turn: number) => void
  readonly onRewindTurn: (turn: number) => void
  readonly onOpenTurnDiff?: (turn: number, path: string) => void
  readonly onFork?: (keepTurns: number) => void
  readonly onRewrite?: (turn: number) => void
}

function rowTurnOf(row: TimelineRow): number {
  return row.kind === 'group' ? (row.tools[0]?.turn ?? 0) : row.turn
}

function lastRowKeysOf(rows: readonly TimelineRow[]): ReadonlySet<string> {
  const last = new Map<number, string>()
  for (const row of rows) {
    const turn = rowTurnOf(row)
    if (turn > 0) last.set(turn, row.key)
  }
  return new Set(last.values())
}

function TranscriptRow(
  props: ToolRowProps & {
    readonly row: TimelineRow
  },
) {
  const turn = () => rowTurnOf(props.row)
  const plan = () => props.replyPlans().get(turn())
  const anchored = () => props.replyAnchors().has(props.row.key)
  const changes = () => props.changesFor(turn())
  const host = () => anchored() && plan() !== undefined
  return (
    <View style={{ width: '100%', paddingHorizontal: GUTTER, alignItems: 'center' }}>
      <View style={{ width: '100%', maxWidth: GRID }}>
        <If when={host()} else={<TimelineRowContent {...props} />}>
          <ReplyActionHost
            plan={() => plan()!}
            latest={() => props.latestReply() === turn()}
            onFork={props.onFork}
            onRewrite={props.onRewrite}
          >
            {() => (
              <>
                <TimelineRowContent {...props} />
                <If when={changes() !== undefined}>
                  <TurnChangesBar
                    view={() => changes()!}
                    expanded={() => props.changesOpen()[turn()] === true}
                    busy={() => props.rewinding() === turn()}
                    onToggle={() => props.onToggleChanges(turn())}
                    onRewind={() => props.onRewindTurn(turn())}
                    {...(props.onOpenTurnDiff === undefined
                      ? {}
                      : { onOpenDiff: (path: string) => props.onOpenTurnDiff?.(turn(), path) })}
                  />
                </If>
              </>
            )}
          </ReplyActionHost>
        </If>
      </View>
    </View>
  )
}

function TimelineRowContent(props: ToolRowProps & { readonly row: TimelineRow }) {
  return (
    <If
      when={isGroup(props.row)}
      else={
        <RowBody
          row={props.row as Row}
          toolState={props.toolState}
          hoveredTool={props.hoveredTool}
          sealOpen={props.sealOpen}
          subagents={props.subagents}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          inlineImageRefs={props.inlineImageRefs}
          onToggleSeal={props.onToggleSeal}
          onToggleTool={props.onToggleTool}
          onChooseToolTab={props.onChooseToolTab}
          onHoverTool={props.onHoverTool}
          toolRenderer={props.toolRenderer}
          onOpenSubagent={props.onOpenSubagent}
          live={props.live}
        />
      }
    >
      <ProcessGroupRow
        group={props.row as ProcessGroup}
        toolState={props.toolState}
        hoveredTool={props.hoveredTool}
        subagents={props.subagents}
        onOpenImage={props.onOpenImage}
        onOpenLink={props.onOpenLink}
        onToggleTool={props.onToggleTool}
        onChooseToolTab={props.onChooseToolTab}
        onHoverTool={props.onHoverTool}
        sealOpen={props.sealOpen}
        onToggleSeal={props.onToggleSeal}
        toolRenderer={props.toolRenderer}
        onOpenSubagent={props.onOpenSubagent}
        live={props.live}
      />
    </If>
  )
}

function ProcessGroupRow(
  props: ToolContentProps & {
    readonly group: ProcessGroup
  },
) {
  const group = () => props.group
  const state = () => props.toolState()[group().key] ?? CLOSED_TOOL
  const hovering = () => props.hoveredTool() === group().key
  const summary = () => groupSummary(group())
  const liveThought = () => group().liveThought
  const liveTool = () => group().liveTool
  const thinking = () => liveThought() !== null
  const glyph = () => toolGlyphOfRow(group().tools[0])
  const stat = () =>
    group().tools.reduce(
      (total, tool) => {
        const next = toolDiffStatOf(tool)
        if (next === null) return total
        total.added += next.added
        total.removed += next.removed
        return total
      },
      { added: 0, removed: 0 },
    )
  const additions = () => stat().added
  const deletions = () => stat().removed
  const testKey = () => group().key.split(':').join('-')
  const rowWidth = () => (thinking() ? GRID : TOOL_MAX)
  const labelColor = () =>
    hovering() || group().live ? token('cp-timeline-body-ink') : token('cp-timeline-quiet-text')
  return (
    <View style={{ paddingVertical: GLYPH_GAP }}>
      <If when={group().tools.length === 0}>
        <View
          testID={`group-${testKey()}`}
          style={{
            minHeight: 24,
            maxWidth: GRID,
            flexDirection: 'row',
            alignItems: 'center',
            alignSelf: 'flex-start',
          }}
        >
          <RollingThought frameKey={liveThought()?.key ?? ''} text={liveThought()?.text ?? ''} />
        </View>
      </If>

      <If when={group().tools.length > 0}>
        <Pressable
          testID={`group-${testKey()}`}
          accessibilityLabel={summary()}
          accessibilityState={{ expanded: state().open }}
          onPress={() => props.onToggleTool(group().key)}
          onMouseEnter={() => props.onHoverTool(group().key)}
          onMouseLeave={() => props.onHoverTool(null)}
          style={{
            minHeight: 24,
            maxWidth: rowWidth(),
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            alignSelf: 'flex-start',
          }}
        >
          <If when={!thinking()}>
            <ToolGlyphIcon glyph={glyph()} color={token('cp-timeline-quiet-text')} />
          </If>
          <If when={thinking()}>
            <RollingThought frameKey={liveThought()?.key ?? ''} text={liveThought()?.text ?? ''} />
          </If>
          <If when={!thinking()}>
            <If
              when={liveTool() !== null}
              else={
                <Text
                  testID={`group-label-${testKey()}`}
                  style={{
                    flexShrink: 1,
                    fontSize: 14,
                    lineHeight: 23.1,
                    numberOfLines: 1,
                    color: labelColor(),
                  }}
                >
                  {summary()}
                </Text>
              }
            >
              <ShimmerText
                active
                base={token('cp-timeline-quiet-text')}
                sweep={token('cp-ink')}
                shrink
                testID={`group-label-${testKey()}`}
                text={liveTool() === null ? summary() : toolLine(liveTool()!.name, liveTool()!.input)}
                textStyle={{ fontSize: 14, lineHeight: 23.1, numberOfLines: 1 }}
              />
            </If>
          </If>
          <If when={additions() > 0}>
            <Text style={{ fontSize: 13, lineHeight: 17, color: token('cp-diff-added-text') }}>+{additions()}</Text>
          </If>
          <If when={deletions() > 0}>
            <Text style={{ fontSize: 13, lineHeight: 17, color: token('cp-diff-removed-text') }}>−{deletions()}</Text>
          </If>
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: 'center',
              justifyContent: 'center',
              rotate: state().open ? 0 : -90,
              opacity: hovering() || state().open ? 1 : 0,
            }}
          >
            <Icon name="ChevronDown" color={token('cp-timeline-quiet-text')} />
          </View>
        </Pressable>
      </If>

      <If when={group().tools.length > 0 && state().open}>
        <Scroll testID={`group-members-${testKey()}`} style={{ marginTop: 2, maxHeight: 240, width: '100%' }}>
          <View style={{ gap: 2 }}>
            <Each of={group().tools} key={(tool) => tool.key}>
              {(tool) => (
                <ToolCard
                  row={tool()}
                  inGroup
                  toolState={props.toolState}
                  hoveredTool={props.hoveredTool}
                  subagents={props.subagents}
                  onOpenImage={props.onOpenImage}
                  onOpenLink={props.onOpenLink}
                  onToggleTool={props.onToggleTool}
                  onChooseToolTab={props.onChooseToolTab}
                  onHoverTool={props.onHoverTool}
                  toolRenderer={props.toolRenderer}
                  onOpenSubagent={props.onOpenSubagent}
                />
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  )
}

function RowBody(props: ToolContentProps & { readonly row: Row }) {
  return (
    <>
      <If when={props.row.kind === 'user'}>
        <UserMessageRow row={props.row as UserRow} onOpenImage={props.onOpenImage} />
      </If>
      <If when={props.row.kind === 'assistant'}>
        <AssistantMessageRow
          row={props.row as AssistantRow}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          inlineImageRefs={props.inlineImageRefs}
        />
      </If>
      <If when={props.row.kind === 'notice'}>
        <ErrorNoticeView row={props.row as NoticeRow} />
      </If>
      <If when={props.row.kind === 'compaction'}>
        <CompactionRowView
          row={props.row as CompactionRow}
          open={() => props.toolState()[props.row.key]?.open === true}
          hovered={() => props.hoveredTool() === props.row.key}
          onToggle={() => props.onToggleTool(props.row.key)}
          onHover={(hovering) => props.onHoverTool(hovering ? props.row.key : null)}
        />
      </If>
      <If when={props.row.kind === 'retry'}>
        <RetryRowView
          row={props.row as RetryRow}
          open={() => props.toolState()[props.row.key]?.open === true}
          hovered={() => props.hoveredTool() === props.row.key}
          onToggle={() => props.onToggleTool(props.row.key)}
          onHover={(hovering) => props.onHoverTool(hovering ? props.row.key : null)}
        />
      </If>
      <If when={props.row.kind === 'link'}>
        <LinkCard
          row={props.row as LinkRow}
          open={() => props.toolState()[props.row.key]?.open === true}
          hovered={() => props.hoveredTool() === props.row.key}
          live={props.live}
          onToggle={() => props.onToggleTool(props.row.key)}
          onHover={(hovering) => props.onHoverTool(hovering ? props.row.key : null)}
        />
      </If>
      <If when={props.row.kind === 'tool'}>
        <ToolCard
          row={props.row as ToolRow}
          toolState={props.toolState}
          hoveredTool={props.hoveredTool}
          subagents={props.subagents}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          onToggleTool={props.onToggleTool}
          onChooseToolTab={props.onChooseToolTab}
          onHoverTool={props.onHoverTool}
          toolRenderer={props.toolRenderer}
          onOpenSubagent={props.onOpenSubagent}
        />
      </If>
      <If when={props.row.kind === 'seal'}>
        <SealView
          row={props.row as SealRow}
          sealOpen={props.sealOpen}
          hoveredTool={props.hoveredTool}
          onToggleSeal={props.onToggleSeal}
          onHoverTool={props.onHoverTool}
        />
      </If>
    </>
  )
}

function UserMessageRow(props: { readonly row: UserRow; readonly onOpenImage: OpenLightbox }) {
  const menu = selectableAreaMenu()
  const openUserImage = (target: UserRow['images'][number]): void => {
    const slides: LightboxImage[] = []
    let slideIndex = 0
    for (const [at, candidate] of props.row.images.entries()) {
      if (candidate.previewData === undefined) continue
      if (candidate === target) slideIndex = slides.length
      slides.push({ src: candidate.previewData, alt: `图片 ${String(at + 1)}` })
    }
    props.onOpenImage(slides, slideIndex)
  }
  if (props.row.automation !== undefined) {
    return (
      <View
        style={{
          paddingVertical: PROSE_GAP,
          paddingTop: 4,
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: token('cp-hairline'),
          gap: 2,
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 23.1, color: token('cp-ink-subtle') }}>定时任务触发</Text>
        <Text style={{ fontSize: 14, lineHeight: 23.1, color: token('cp-timeline-body-ink') }}>
          {props.row.automation}
        </Text>
      </View>
    )
  }
  return (
    <View style={{ paddingVertical: PROSE_GAP, alignItems: 'flex-end' }}>
      <View
        testID={`said-${props.row.key.split(':').join('-')}`}
        style={{
          maxWidth: 512,
          paddingVertical: 10,
          paddingHorizontal: 14,
          borderRadius: token('radius-xl'),
          borderCurve: 'continuous',
          backgroundColor: token('cp-timeline-user-surface'),
          borderWidth: props.row.undelivered === true ? 1 : 0,
          borderColor: token('cp-edge'),
          borderStyle: props.row.undelivered === true ? 'dashed' : 'solid',
        }}
      >
        {props.row.text === '' ? null : (
          <View selectable ref={menu.ref} onSelectionChange={menu.onSelectionChange} onContextMenu={menu.onContextMenu}>
            <Text style={{ fontSize: 14, lineHeight: 23.1, color: token('cp-timeline-body-ink') }}>
              {props.row.text}
            </Text>
          </View>
        )}
        {props.row.images.length === 0 && props.row.files.length === 0 ? null : (
          <View
            testID={`said-attachments-${props.row.key.split(':').join('-')}`}
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              gap: 4,
              marginTop: props.row.text === '' ? 0 : 6,
            }}
          >
            {props.row.images.map((image) => (
              <View
                style={{
                  maxWidth: 180,
                  height: 22,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 6,
                  borderRadius: token('radius-md'),
                  borderCurve: 'continuous',
                  backgroundColor: token('cp-hover'),
                }}
              >
                {image.previewData === undefined ? (
                  <Icon name="Image" color={token('cp-ink-muted')} size={12} />
                ) : (
                  <Pressable
                    testID={`said-image-${props.row.key.split(':').join('-')}-${image.name}`}
                    accessibilityLabel={`预览 ${image.name}`}
                    onPress={() => openUserImage(image)}
                    style={{ width: 18, height: 18 }}
                  >
                    <Image
                      src={image.previewData}
                      style={{ width: 18, height: 18, borderRadius: token('radius-sm'), borderCurve: 'continuous' }}
                    />
                  </Pressable>
                )}
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: token('cp-timeline-body-ink'),
                    maxWidth: 140,
                    numberOfLines: 1,
                  }}
                >
                  {image.name}
                </Text>
              </View>
            ))}
            {props.row.files.map((file) => (
              <View
                style={{
                  maxWidth: 180,
                  height: 22,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 6,
                  borderRadius: token('radius-md'),
                  borderCurve: 'continuous',
                  backgroundColor: token('cp-hover'),
                }}
              >
                <Icon name="Paperclip" color={token('cp-ink-muted')} size={12} />
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: token('cp-timeline-body-ink'),
                    maxWidth: 140,
                    numberOfLines: 1,
                  }}
                >
                  {file.name}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

function AssistantMessageRow(props: {
  readonly row: AssistantRow
  readonly onOpenImage: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly inlineImageRefs?: () => InlineImageRefs
}) {
  const markdown = (): string => {
    const refs = props.inlineImageRefs?.()
    return refs === undefined ? props.row.text : rewriteInlineImageRefs(props.row.text, refs)
  }
  const openMarkdownImage = (src: string): void => {
    const images = imagesOfDocument(TextView.parse(markdown()))
    if (images.length === 0) {
      props.onOpenImage([{ src, alt: '' }], 0)
      return
    }
    const at = images.findIndex((image) => image.src === src)
    props.onOpenImage(images, at === -1 ? 0 : at)
  }
  return (
    <View style={{ paddingVertical: PROSE_GAP }}>
      <MarkdownProse
        testID={props.row.streaming ? 'streaming-prose' : `reply-${props.row.key}`}
        markdown={markdown()}
        selectable
        streaming={props.row.streaming}
        onImagePress={(event) => openMarkdownImage(event.image.src)}
        onLinkPress={(event) => props.onOpenLink?.(event.url)}
      />
    </View>
  )
}

function SealView(props: {
  readonly row: SealRow
  readonly sealOpen: () => Readonly<Record<number, boolean>>
  readonly hoveredTool: () => string | null
  readonly onToggleSeal: (turn: number) => void
  readonly onHoverTool: (key: string | null) => void
}) {
  const canCollapse = () => true
  const open = () => canCollapse() && (props.sealOpen()[props.row.turn] ?? CLOSED_SEAL)
  const hovered = () => props.hoveredTool() === props.row.key
  const id = () => props.row.key.split(':').join('-')
  return (
    <View
      testID={`seal-${id()}`}
      style={{
        marginTop: 16,
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: token('cp-turn-seal-rule'),
      }}
    >
      <Pressable
        testID={`seal-label-${id()}`}
        focusable
        accessibilityLabel={sealLabel(props.row)}
        accessibilityState={{ expanded: open() }}
        onPress={() => {
          props.onToggleSeal(props.row.turn)
        }}
        onMouseEnter={() => {
          props.onHoverTool(props.row.key)
        }}
        onMouseLeave={() => props.onHoverTool(null)}
        style={{ minHeight: 16, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
      >
        <Text
          style={{
            fontSize: 14,
            lineHeight: 17.5,
            color: hovered() ? token('cp-ink') : token('cp-timeline-quiet-text'),
          }}
        >
          {sealLabel(props.row)}
        </Text>
        <View
          style={{
            width: 16,
            height: 16,
            alignItems: 'center',
            justifyContent: 'center',
            rotate: open() ? 0 : -90,
          }}
        >
          <Icon name="ChevronDown" color={token('cp-timeline-quiet-text')} />
        </View>
      </Pressable>
    </View>
  )
}

function sealLabel(row: SealRow): string {
  if (row.outcome === 'aborted') return '已停止'
  if (row.outcome === 'error') return '处理失败'
  const durationMs = row.durationMs ?? elapsedMs(row.startedAt, row.endedAt)
  if (durationMs === undefined) return '已完成'
  const total = Math.max(1, Math.floor(durationMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}小时`)
  if (total >= 60) parts.push(`${minutes}分`)
  parts.push(`${seconds}秒`)
  return `已完成，用时 ${parts.join('')}`
}

function elapsedMs(start: string | undefined, end: string | undefined): number | undefined {
  if (start === undefined || end === undefined) return undefined
  const from = Date.parse(start)
  const to = Date.parse(end)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined
  return Math.max(0, to - from)
}

function visibleRows(rows: readonly Row[], open: Readonly<Record<number, boolean>>): readonly Row[] {
  const out: Row[] = []
  let hiding: number | null = null
  for (const row of rows) {
    if (row.kind === 'seal') {
      out.push(row)
      hiding = sealHides(row, open)
      continue
    }
    if (hiding !== null && row.turn === hiding && isProcessRow(row)) continue
    if (hiding !== null && (row.turn !== hiding || !isProcessRow(row))) hiding = null
    out.push(row)
  }
  return out
}

function sealHides(row: SealRow, open: Readonly<Record<number, boolean>>): number | null {
  return (open[row.turn] ?? CLOSED_SEAL) === false ? row.turn : null
}

function isProcessRow(row: Row): boolean {
  if (row.kind === 'tool' && (row.name === 'intelligent_ui' || row.name === 'intelligent_ui_chart')) {
    if (row.state !== 'error') return false
  }
  return (
    row.kind !== 'assistant' &&
    row.kind !== 'user' &&
    row.kind !== 'notice' &&
    row.kind !== 'retry' &&
    row.kind !== 'link'
  )
}

function ToolGlyphIcon(props: { readonly glyph: ToolGlyph; readonly color: string }) {
  const iconName = (): ToolGlyphIconName => (props.glyph === 'github' ? 'Unplug' : TOOL_GLYPH_ICON_NAMES[props.glyph])
  return (
    <If when={props.glyph === 'github'} else={<Icon name={iconName()} color={props.color} />}>
      <BrandMark name="github" color={props.color} />
    </If>
  )
}
