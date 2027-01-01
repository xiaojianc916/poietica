import { basename } from '@poietica/git/diff'
import {
  BrandMark,
  FileTypeMark,
  Icon,
  MarkdownProse,
  SELECTION_CONTEXT_MENU,
  scrollbarTheme,
  TextField,
  textSelectionMenu,
} from '@poietica/ui/controls'
import type { JSX } from 'nsh'
import {
  cleanup,
  computed,
  effect,
  Image,
  List,
  type ListRef,
  pixelRatio,
  Scroll,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { createRichEditor, DiffView, type DiffViewStyles, RichEditor, TextView, type TextViewCodeBlock } from 'nsh/base'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsList,
  TabsTrigger,
} from 'nsh-ui'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerDelivery,
  type ComposerPastedFile,
  ImageTile,
  type PaletteMcpServer,
  type PaletteSkill,
} from './composer'
import { composerExtensions, promptDocOf } from './composer/prompt-chip'
import { WorktreeProgress, type WorktreeProgressActions } from './composer/worktree-progress'
import { ImageLightbox } from './image-lightbox'
import { imagesOfDocument, type LightboxImage, type LightboxRequest, type OpenLightbox } from './lightbox-model'
import { QuestionDialog } from './question-dialog'
import { QueueBar } from './queue-bar'
import { ThreadTitleMenu } from './thread-title-menu'
import { AnsiOutput } from './timeline/ansi-output'
import { hasAnsi } from './timeline/ansi-text'
import { ConversationMinimap } from './timeline/conversation-minimap'
import { isDelegateCall } from './timeline/delegate'
import { DelegateRows } from './timeline/delegate-rows'
import { groupRows, groupSummary, isGroup, type ProcessGroup, type TimelineRow } from './timeline/group'
import { type InlineImageRefs, imageRefsOf, rewriteInlineImageRefs, sameInlineImageRefs } from './timeline/image-refs'
import { LinkCard } from './timeline/link-card'
import { linkTargetOf } from './timeline/link-target'
import { railHoldsPointer } from './timeline/minimap-geometry'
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
import { endsInError, latestReplyTurn, type ReplyPlan } from './timeline/reply-plan'
import { RollingThought } from './timeline/rolling-thought'
import { RunningStatus } from './timeline/running-status'
import { ShimmerText } from './timeline/shimmer-text'
import { ShowImageBlock } from './timeline/show-image-block'
import { ConversationStatusBar, type StatusGitData } from './timeline/status-bar'
import { CompactionRowView, ErrorNoticeView, RetryRowView } from './timeline/status-rows'
import type { ThreadSession, WithdrawnMessage } from './timeline/thread-session'
import { TOOL_GLYPH_ICON_NAMES, type ToolGlyph, type ToolGlyphIconName, toolGlyphOfRow } from './timeline/tool-glyph'
import { readFilePathOf, toolLine, toolVerb } from './timeline/tool-line'
import {
  facetsDiffStatOf,
  facetsOf,
  type ToolDiffFile,
  type ToolFacets,
  type ToolImage,
  toolDiffStatOf,
} from './timeline/tool-view'
import { TurnChangesBar } from './timeline/turn-changes'
import { describeRewind, type TurnChangesView, type TurnRewindPreview } from './timeline/turn-changes-model'
import { visibleRows } from './timeline/visibility'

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
// 用户消息超过 7 行就在气泡里自己滚：上限由 7 行正文反推（7 × 23.1 ≈ 161.7），再小会让 8 行的话被裁掉一截却看不到滚动条。
const USER_SAID_LINES = 7
const USER_SAID_MAX = 168
// 抽屉里的 diff 只画改动及上下三行（patchOf 生成的补丁），高度随内容铺开、封顶 16 整行，长 diff 才滚动。
const TOOL_DIFF_ROW = 20
const TOOL_DIFF_INSET = 6
const TOOL_DIFF_MAX = 16 * TOOL_DIFF_ROW
// DiffView 的行号列默认铺 theme().background，抽屉表面是 cp-timeline-drawer-surface；
// 让行号列透明，行号与代码行才落在同一个底色上。
const DRAWER_DIFF_STYLES: DiffViewStyles = { gutter: { backgroundColor: 'transparent' } }

interface ToolUIState {
  readonly open: boolean
  readonly tab: 'request' | 'response'
}

const CLOSED_TOOL: ToolUIState = { open: false, tab: 'response' }

const CLOSED_SEAL = false

const EMPTY_REPLY_PLANS: ReadonlyMap<number, ReplyPlan> = new Map()

const EMPTY_TURN_CHANGES: ReadonlyMap<number, TurnChangesView> = new Map()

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
  readonly onShare?: () => void | Promise<void>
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
  readonly worktree?: () => import('@poietica/product-model/worktree').WorktreeUiState | null
  readonly worktreeActions?: WorktreeProgressActions
}

export function ThreadView(props: ThreadViewProps) {
  startReadingStorage()
  const session = () => props.session
  const rows = computed(() => props.session?.rows() ?? [])
  const inlineImageRefs = computed(() => imageRefsOf(rows()), { equals: sameInlineImageRefs })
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
  const questionPending = (): boolean => session()?.approval()?.interactionKind === 'question'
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
  const replyPlans = computed((): ReadonlyMap<number, ReplyPlan> => session()?.replyPlans() ?? EMPTY_REPLY_PLANS)
  const latestReply = computed(() => latestReplyTurn(replyPlans(), turnInfos()))
  const changesByTurn = computed((): ReadonlyMap<number, TurnChangesView> => {
    const list = props.turnChanges?.()
    if (list === undefined || list.length === 0) return EMPTY_TURN_CHANGES
    const map = new Map<number, TurnChangesView>()
    for (const view of list) map.set(view.turn, view)
    return map
  })
  const changesFor = (turn: number): TurnChangesView | undefined => changesByTurn().get(turn)
  const groupCache = new Map<string, ProcessGroup>()
  const timelineRows = computed(() => groupRows(visibleRows(rows(), sealOpen()), groupCache))
  const replyAnchors = computed(() => lastRowKeysOf(timelineRows()), { equals: sameKeySet })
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
  const bodyHeight = signal(0)
  const outlineMarks = computed(() => session()?.outline() ?? [])
  const trackMinimapPointer = (point: { readonly x: number; readonly y: number }): void => {
    const count = outlineMarks().length
    if (count < 2 || !railHoldsPointer(point, bodyHeight(), count, pixelRatio())) {
      if (minimapPointer() !== null) minimapPointer.set(null)
      return
    }
    minimapPointer.set({ x: point.x, y: point.y })
  }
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
    <View testID="thread" style={{ flex: 1, minHeight: 0, backgroundColor: token('background') }}>
      <If when={!embedded()}>
        <View
          testID="thread-header"
          style={{
            height: token('cp-control') + 8,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'flex-end',
            paddingHorizontal: GUTTER,
            backgroundColor: token('background'),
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
        onLayout={(event) => bodyHeight.set(event.bounds.size.height)}
        onMouseMove={(event) => trackMinimapPointer(event.position)}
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
            }}
            onScrollEnd={() => {
              if (!alive()) return
              const current = session()
              if (current === null) return
              const key = readingKeyOf(current.threadId, current.agentId)
              if (placedKey !== key) return
              recordScrollReading(key, atLatest())
            }}
            onViewableItemsChange={trackVisibleRows}
            header={() => <View style={{ height: GUTTER }} />}
            footer={() => (
              <View style={{ flexDirection: 'column' }}>
                <If when={running()}>
                  <View style={{ paddingHorizontal: GUTTER }}>
                    <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
                      <RunningStatus
                        divided={hasProduced()}
                        rows={rows()}
                        approval={session()?.approval() ?? null}
                        startedAt={session()?.startedAt() ?? null}
                      />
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
          <Button
            variant="ghost"
            testID="thread-to-latest"
            accessibilityLabel="回到最新"
            class="h-auto justify-center p-0 hover:bg-transparent active:bg-transparent focus-visible:outline-none"
            onPress={() => {
              followPaused.set(false)
              listRef()?.scrollToEnd({ animated: true })
            }}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: clearance() + 16,
              flexDirection: 'column',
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
                backgroundColor: token('surface'),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ArrowDown" color={token('foreground')} />
            </View>
          </Button>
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
            backgroundColor: token('background'),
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
            {/* 左右让出 GUTTER，避免底部遮罩盖住列表右侧滚动条 */}
            <View
              style={{
                position: 'absolute',
                left: GUTTER,
                right: GUTTER,
                bottom: 0,
                height: GUTTER + token('radius-xl'),
                backgroundColor: token('background'),
              }}
            />
            <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center', pointerEvents: 'auto' }}>
              <View style={{ width: '100%', display: questionPending() ? 'none' : 'flex' }}>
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
              </View>
              <ExtraBars session={session()} onOpenImages={openImages} onRestoreWithdrawn={props.onRestoreWithdrawn} />
              {props.worktree !== undefined && props.worktreeActions !== undefined ? (
                <WorktreeProgress worktree={props.worktree} actions={props.worktreeActions} />
              ) : null}
              <View style={{ width: '100%', display: questionPending() ? 'none' : 'flex' }}>
                {error() === null ? null : (
                  <Text
                    testID="thread-error"
                    style={{ fontSize: 13, lineHeight: 19.5, color: token('destructive'), marginBottom: 8 }}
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
        <Dialog
          open
          onOpenChange={(event) => {
            if (!event.open) props.onCancel()
          }}
        >
          <DialogContent
            testID="turn-rewind-dialog"
            closeButton={false}
            class="shadow-float dark:shadow-float"
            style={{
              maxWidth: 448,
              gap: 20,
              borderWidth: 0,
              backgroundColor: token('popover'),
            }}
          >
            <DialogHeader>
              <DialogTitle>撤销本轮文件改动</DialogTitle>
              <DialogDescription>{description()}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button testID="turn-rewind-blocked-cancel" onPress={props.onCancel} variant="ghost">
                取消
              </Button>
              <Button testID="turn-rewind-blocked-confirm" disabled>
                撤销
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      }
    >
      <AlertDialog
        open
        onOpenChange={(event) => {
          if (!event.open && event.reason !== 'select' && !pending().applying) props.onCancel()
        }}
      >
        <AlertDialogContent testID="turn-rewind-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>撤销本轮文件改动</AlertDialogTitle>
            <AlertDialogDescription>{description()}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" disabled={pending().applying} onPress={props.onCancel}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction testID="confirm-accept" loading={pending().applying} onPress={props.onConfirm}>
              撤销
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </If>
  )
}

function ExtraBars(props: {
  readonly session: ThreadSession | null
  readonly onOpenImages: OpenLightbox
  readonly onRestoreWithdrawn?: (restored: WithdrawnMessage) => void
}) {
  const approval = () => props.session?.approval() ?? null
  const hasQueue = (): boolean => (props.session?.queue().length ?? 0) > 0
  if (props.session === null) return null
  return (
    <>
      {approval() === null ? null : <ApprovalBar session={props.session} interaction={approval() as InteractionJSON} />}
      <If when={hasQueue()}>
        <QueueBar session={props.session} onOpenImages={props.onOpenImages} onRestore={props.onRestoreWithdrawn} />
      </If>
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
  if (kind === 'question') return <QuestionDialog session={props.session} request={props.interaction.request} />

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
      <Icon name="ShieldAlert" color={token('muted-foreground')} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: token('foreground') }}>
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
        <Icon name="ShieldAlert" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: token('foreground') }}>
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
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('foreground') }}>{title}</Text>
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
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('foreground') }}>{title}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ flex: 1 }}>
          <TextField
            testID="input-bar-field"
            value={text()}
            placeholder={placeholder ?? ''}
            multiline={multiline}
            onChange={({ value }) => text.set(value)}
            onSubmit={() => answer(text() === '' ? null : text())}
          />
        </View>
        <ActionPill label="提交" lead onPress={() => answer(text() === '' ? null : text())} />
        <ActionPill label="跳过" onPress={() => answer(null)} />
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

function ActionPill(props: { label: string; lead?: boolean; onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
      accessibilityLabel={props.label}
      onPress={props.onPress}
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
      <View>
        <Text
          style={{
            fontSize: 13,
            lineHeight: 13,
            fontWeight: props.lead === true ? '600' : '500',
            color: token('foreground'),
          }}
        >
          {props.label}
        </Text>
      </View>
    </Button>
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
  const inlineImage = () => props.row.image !== undefined
  const prose = () => props.row.name === 'intelligent_ui' || props.row.name === 'intelligent_ui_chart'
  const pending = () => prose() && props.row.state === 'running'
  return (
    <If when={!pending()}>
      <View style={{ paddingVertical: props.inGroup === true ? 0 : prose() || inlineImage() ? PROSE_GAP : GLYPH_GAP }}>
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
  const facets = computed(() => facetsOf(props.row))
  const readPath = computed(() => (props.row.name === 'read' ? readFilePathOf(props.row.input) : undefined))
  return (
    <If
      when={props.row.image !== undefined}
      else={
        <If
          when={facets().diffs.length > 0}
          else={
            <If when={readPath() !== undefined} else={<PlainToolCard {...props} facets={() => facets()} />}>
              <ReadToolCard {...props} facets={() => facets()} path={() => readPath()!} />
            </If>
          }
        >
          <EditToolCard {...props} facets={() => facets()} />
        </If>
      }
    >
      {() => <ShowImageBlock rowKey={props.row.key} image={() => props.row.image} onOpenImage={props.onOpenImage} />}
    </If>
  )
}

function PlainToolCard(props: ToolCardProps & { readonly facets: () => ToolFacets }) {
  const state = () => props.toolState()[props.row.key] ?? CLOSED_TOOL
  const open = () => state().open
  const hovered = () => props.hoveredTool() === props.row.key
  const ink = () => (hovered() ? token('foreground') : token('cp-ink-subtle'))
  const stat = (): { readonly added: number; readonly removed: number } | null => facetsDiffStatOf(props.facets())
  const added = (): number => stat()?.added ?? 0
  const deleted = (): number => stat()?.removed ?? 0
  return (
    <>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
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
          base={props.row.state === 'running' ? token('cp-ink-subtle') : ink()}
          sweep={token('foreground')}
          shrink
          testID={`tool-label-${props.row.key}`}
          text={toolLine(props.row.name, props.row.input)}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
        <DiffStat added={added} removed={deleted} />
        <ToolChevron testID={`tool-chevron-${props.row.key}`} open={open} visible={() => open() || hovered()} />
      </Button>
      {open() ? (
        <ToolDrawer
          row={props.row}
          facets={props.facets()}
          state={state()}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          onChooseTab={props.onChooseToolTab}
        />
      ) : null}
    </>
  )
}

function ReadToolCard(props: ToolCardProps & { readonly facets: () => ToolFacets; readonly path: () => string }) {
  const state = () => props.toolState()[props.row.key] ?? CLOSED_TOOL
  const open = () => state().open
  const hovered = () => props.hoveredTool() === props.row.key
  const ink = () => (hovered() ? token('foreground') : token('cp-ink-subtle'))
  const running = (): boolean => props.row.state === 'running'
  const path = (): string => props.path()
  const verb = (): string => toolVerb(props.row.name)
  const label = (): string => `${verb()} ${path()}`
  return (
    <>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
        testID={`tool-${props.row.key}`}
        focusable
        accessibilityLabel={label()}
        accessibilityState={{ expanded: open() }}
        onPress={() => props.onToggleTool(props.row.key)}
        onMouseEnter={() => props.onHoverTool(props.row.key)}
        onMouseLeave={() => props.onHoverTool(null)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <ToolGlyphIcon glyph={toolGlyphOfRow(props.row)} color={ink()} />
        <Text style={{ flexShrink: 0, fontSize: 14, lineHeight: 24, color: ink() }}>{verb()}</Text>
        <FileMark path={path} />
        <ShimmerText
          active={running()}
          base={running() ? token('cp-ink-subtle') : token('cp-timeline-body-ink')}
          sweep={token('foreground')}
          shrink
          testID={`tool-file-${props.row.key}`}
          text={basename(path())}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
        <ToolChevron testID={`tool-chevron-${props.row.key}`} open={open} visible={() => open() || hovered()} />
      </Button>
      {open() ? (
        <ToolDrawer
          row={props.row}
          facets={props.facets()}
          state={state()}
          onOpenImage={props.onOpenImage}
          onOpenLink={props.onOpenLink}
          onChooseTab={props.onChooseToolTab}
        />
      ) : null}
    </>
  )
}

function EditToolCard(props: ToolCardProps & { readonly facets: () => ToolFacets }) {
  const diffs = (): readonly ToolDiffFile[] => props.facets().diffs
  const single = (): ToolDiffFile | undefined => (diffs().length === 1 ? diffs()[0] : undefined)
  const state = () => props.toolState()[props.row.key] ?? CLOSED_TOOL
  const open = () => state().open
  const hovered = () => props.hoveredTool() === props.row.key
  const running = (): boolean => props.row.state === 'running'
  const verb = (): string => toolVerb(props.row.name)
  const toggle = () => props.onToggleTool(props.row.key)
  const hover = (hovering: boolean) => props.onHoverTool(hovering ? props.row.key : null)
  return (
    <If
      when={single() !== undefined}
      else={
        <MultiFileEditRow
          row={props.row}
          files={diffs}
          verb={verb}
          running={running}
          open={open}
          hovered={hovered}
          onToggle={toggle}
          onHover={hover}
          toolState={props.toolState}
          hoveredTool={props.hoveredTool}
          onToggleTool={props.onToggleTool}
          onHoverTool={props.onHoverTool}
        />
      }
    >
      <SingleFileEditRow
        row={props.row}
        file={() => single()!}
        verb={verb}
        running={running}
        open={open}
        hovered={hovered}
        onToggle={toggle}
        onHover={hover}
      />
    </If>
  )
}

function SingleFileEditRow(props: {
  readonly row: ToolRow
  readonly file: () => ToolDiffFile
  readonly verb: () => string
  readonly running: () => boolean
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
}) {
  const ink = () => (props.hovered() ? token('foreground') : token('cp-ink-subtle'))
  const added = (): number => props.file().added
  const removed = (): number => props.file().removed
  return (
    <>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
        testID={`tool-${props.row.key}`}
        focusable
        accessibilityLabel={`${props.verb()} ${props.file().path}`}
        accessibilityState={{ expanded: props.open() }}
        onPress={props.onToggle}
        onMouseEnter={() => props.onHover(true)}
        onMouseLeave={() => props.onHover(false)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <ToolGlyphIcon glyph={toolGlyphOfRow(props.row)} color={ink()} />
        <View style={{ flexShrink: 0 }}>
          <Text style={{ fontSize: 14, lineHeight: 24, color: ink() }}>{props.verb()}</Text>
        </View>
        <FileMark path={() => props.file().path} />
        <ShimmerText
          active={props.running()}
          base={props.running() ? token('cp-ink-subtle') : token('cp-timeline-body-ink')}
          sweep={token('foreground')}
          shrink
          testID={`tool-file-${props.row.key}`}
          text={basename(props.file().path)}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
        <DiffStat added={added} removed={removed} />
        <ToolChevron
          testID={`tool-chevron-${props.row.key}`}
          open={props.open}
          visible={() => props.open() || props.hovered()}
        />
      </Button>
      <If when={props.open()}>
        <FileDiffDrawer
          testID={`tool-diff-${props.row.key}`}
          patch={() => props.file().patch}
          path={() => props.file().path}
        />
      </If>
    </>
  )
}

function MultiFileEditRow(props: {
  readonly row: ToolRow
  readonly files: () => readonly ToolDiffFile[]
  readonly verb: () => string
  readonly running: () => boolean
  readonly open: () => boolean
  readonly hovered: () => boolean
  readonly onToggle: () => void
  readonly onHover: (hovering: boolean) => void
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly onToggleTool: (key: string) => void
  readonly onHoverTool: (key: string | null) => void
}) {
  const ink = () => (props.hovered() ? token('foreground') : token('cp-ink-subtle'))
  const label = (): string => `${props.verb()} ${String(props.files().length)} 个文件`
  const added = (): number => props.files().reduce((sum, file) => sum + file.added, 0)
  const removed = (): number => props.files().reduce((sum, file) => sum + file.removed, 0)
  return (
    <>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
        testID={`tool-${props.row.key}`}
        focusable
        accessibilityLabel={label()}
        accessibilityState={{ expanded: props.open() }}
        onPress={props.onToggle}
        onMouseEnter={() => props.onHover(true)}
        onMouseLeave={() => props.onHover(false)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <ToolGlyphIcon glyph={toolGlyphOfRow(props.row)} color={ink()} />
        <ShimmerText
          active={props.running()}
          base={props.running() ? token('cp-ink-subtle') : ink()}
          sweep={token('foreground')}
          shrink
          testID={`tool-label-${props.row.key}`}
          text={label()}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
        <DiffStat added={added} removed={removed} />
        <ToolChevron
          testID={`tool-chevron-${props.row.key}`}
          open={props.open}
          visible={() => props.open() || props.hovered()}
        />
      </Button>
      <If when={props.open()}>
        <Scroll testID={`tool-files-${props.row.key}`} style={{ marginTop: 2, maxHeight: 240, width: '100%' }}>
          <View style={{ gap: 2 }}>
            <Each of={props.files()} key={(file) => file.path}>
              {(file) => (
                <FileChangeItem
                  rowKey={props.row.key}
                  file={file}
                  verb={props.verb}
                  toolState={props.toolState}
                  hoveredTool={props.hoveredTool}
                  onToggleTool={props.onToggleTool}
                  onHoverTool={props.onHoverTool}
                />
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </>
  )
}

function FileChangeItem(props: {
  readonly rowKey: string
  readonly file: () => ToolDiffFile
  readonly verb: () => string
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly onToggleTool: (key: string) => void
  readonly onHoverTool: (key: string | null) => void
}) {
  const key = (): string => `${props.rowKey}:file:${props.file().path}`
  const id = (): string => `${props.rowKey}-${props.file().path}`
  const open = (): boolean => (props.toolState()[key()] ?? CLOSED_TOOL).open
  const hovered = (): boolean => props.hoveredTool() === key()
  const added = (): number => props.file().added
  const removed = (): number => props.file().removed
  return (
    <View>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
        testID={`tool-file-${id()}`}
        focusable
        accessibilityLabel={`${props.verb()} ${props.file().path}`}
        accessibilityState={{ expanded: open() }}
        onPress={() => props.onToggleTool(key())}
        onMouseEnter={() => props.onHoverTool(key())}
        onMouseLeave={() => props.onHoverTool(null)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <FileMark path={() => props.file().path} />
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 24,
              numberOfLines: 1,
              color: token('cp-timeline-body-ink'),
            }}
          >
            {basename(props.file().path)}
          </Text>
        </View>
        <DiffStat added={added} removed={removed} />
        <ToolChevron testID={`tool-chevron-${id()}`} open={open} visible={() => open() || hovered()} />
      </Button>
      <If when={open()}>
        <FileDiffDrawer testID={`tool-diff-${id()}`} patch={() => props.file().patch} path={() => props.file().path} />
      </If>
    </View>
  )
}

function FileMark(props: { readonly path: () => string }) {
  return (
    <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
      <FileTypeMark name={props.path()} size={16} />
    </View>
  )
}

function DiffStat(props: { readonly added: () => number; readonly removed: () => number }) {
  return (
    <>
      <If when={props.added() > 0}>
        <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 17, color: token('cp-diff-added-text') }}>
          +{props.added()}
        </Text>
      </If>
      <If when={props.removed() > 0}>
        <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 17, color: token('cp-diff-removed-text') }}>
          −{props.removed()}
        </Text>
      </If>
    </>
  )
}

function ToolChevron(props: {
  readonly testID: string
  readonly open: () => boolean
  readonly visible: () => boolean
}) {
  return (
    <View
      testID={props.testID}
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: props.visible() ? 1 : 0,
        rotate: props.open() ? 0 : -90,
      }}
    >
      <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
    </View>
  )
}

function FileDiffDrawer(props: { readonly testID: string; readonly patch: () => string; readonly path: () => string }) {
  return (
    <View
      testID={props.testID}
      style={{
        marginTop: token('cp-control-gap'),
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-drawer-surface'),
        overflow: 'hidden',
        paddingBottom: TOOL_DIFF_INSET,
      }}
    >
      {/* DiffView 为补丁首个 hunk 头保留一行分隔行，上移并裁掉这一行，diff 从卡片顶部直接开始 */}
      <View style={{ marginTop: -TOOL_DIFF_ROW }}>
        <DiffView
          patch={props.patch()}
          language={props.path()}
          layout="unified"
          fontSize={12}
          lineHeight={TOOL_DIFF_ROW}
          contentInset={{ top: TOOL_DIFF_INSET }}
          style={{ maxHeight: TOOL_DIFF_MAX + TOOL_DIFF_INSET }}
          styles={DRAWER_DIFF_STYLES}
          renderSeparator={() => <View />}
        />
      </View>
    </View>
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
  const emptyNote = () => (props.row.state === 'running' ? '正在运行…' : '这次调用没有返回内容。')
  const response = () => props.facets.response ?? emptyNote()

  return (
    <View
      testID={`tool-drawer-${props.row.key}`}
      style={{
        marginTop: token('cp-control-gap'),
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-drawer-surface'),
        overflow: 'hidden',
      }}
    >
      {props.facets.patch !== null ? (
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
  const emptyNote = () => (props.row.state === 'running' ? '正在运行…' : '这次调用没有返回内容。')
  return (
    <>
      <Tabs
        value={active()}
        onChange={(event) => {
          if (event.value === 'request' || event.value === 'response') {
            props.onChooseTab(props.row.key, event.value)
          }
        }}
        class="px-3 py-1.5"
      >
        <TabsList variant="default" size="sm" accessibilityLabel="工具调用详情">
          <TabsTrigger value="request">输入</TabsTrigger>
          <TabsTrigger value="response">输出</TabsTrigger>
        </TabsList>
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

function renderWrappedToolCodeBlock(code: TextViewCodeBlock) {
  return (
    <TextView
      document={{
        blocks: [
          {
            type: 'codeBlock',
            code: code.code,
            ...(code.language === undefined ? {} : { language: code.language }),
            wrap: true,
          },
        ],
      }}
      selectable
      codeBlockLanguageLabel={false}
      codeBlockScrollbar={false}
      styles={toolProseStyles()}
    />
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
              contextMenu={menu.contextMenu}
              onContextMenuSelect={menu.onContextMenuSelect}
              codeBlockLanguageLabel={false}
              codeBlockScrollbar={false}
              renderCodeBlock={renderWrappedToolCodeBlock}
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
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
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
                      borderRadius: token('radius-md'),
                      borderCurve: 'continuous',
                    }}
                  />
                </Button>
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

function PatchPanel(props: { readonly patch: string }) {
  return (
    <View style={{ paddingBottom: TOOL_DIFF_INSET }}>
      <DiffView
        testID="tool-patch"
        patch={props.patch}
        layout="unified"
        fontSize={12}
        lineHeight={TOOL_DIFF_ROW}
        contentInset={{ top: TOOL_DIFF_INSET }}
        style={{ maxHeight: TOOL_DIFF_MAX + TOOL_DIFF_INSET }}
        styles={DRAWER_DIFF_STYLES}
      />
    </View>
  )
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

function sameKeySet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true
  if (left.size !== right.size) return false
  for (const key of left) {
    if (!right.has(key)) return false
  }
  return true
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
  const summary = computed(() => groupSummary(group()))
  const liveThought = () => group().liveThought
  const liveTool = () => group().liveTool
  const thinking = () => liveThought() !== null
  const glyph = () => toolGlyphOfRow(group().tools[0])
  const stat = computed(() =>
    group().tools.reduce(
      (total, tool) => {
        const next = toolDiffStatOf(tool)
        if (next === null) return total
        total.added += next.added
        total.removed += next.removed
        return total
      },
      { added: 0, removed: 0 },
    ),
  )
  const additions = () => stat().added
  const deletions = () => stat().removed
  const testKey = () => group().key.split(':').join('-')
  const rowWidth = () => (thinking() ? GRID : TOOL_MAX)
  const labelColor = () => (hovering() || group().live ? token('cp-timeline-body-ink') : token('cp-ink-subtle'))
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
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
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
            <ToolGlyphIcon glyph={glyph()} color={token('cp-ink-subtle')} />
          </If>
          <If when={thinking()}>
            <RollingThought frameKey={liveThought()?.key ?? ''} text={liveThought()?.text ?? ''} />
          </If>
          <If when={!thinking()}>
            <If
              when={liveTool() !== null}
              else={
                <View style={{ flexShrink: 1, minWidth: 0 }}>
                  <Text
                    testID={`group-label-${testKey()}`}
                    style={{
                      fontSize: 14,
                      lineHeight: 23.1,
                      numberOfLines: 1,
                      color: labelColor(),
                    }}
                  >
                    {summary()}
                  </Text>
                </View>
              }
            >
              <ShimmerText
                active
                base={token('cp-ink-subtle')}
                sweep={token('foreground')}
                shrink
                testID={`group-label-${testKey()}`}
                text={liveTool() === null ? summary() : toolLine(liveTool()!.name, liveTool()!.input)}
                textStyle={{ fontSize: 14, lineHeight: 23.1, numberOfLines: 1 }}
              />
            </If>
          </If>
          <If when={additions() > 0}>
            <View>
              <Text style={{ fontSize: 13, lineHeight: 17, color: token('cp-diff-added-text') }}>+{additions()}</Text>
            </View>
          </If>
          <If when={deletions() > 0}>
            <View>
              <Text style={{ fontSize: 13, lineHeight: 17, color: token('cp-diff-removed-text') }}>−{deletions()}</Text>
            </View>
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
            <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
          </View>
        </Button>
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
  if (props.row.automation !== undefined) {
    return (
      <View
        style={{
          paddingVertical: PROSE_GAP,
          paddingTop: 4,
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: token('divider-subtle'),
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
  const openUserImage = (target: UserRow['images'][number]): void => {
    if (target.previewData === undefined) return
    const slides: LightboxImage[] = []
    let slideIndex = 0
    for (const [at, candidate] of props.row.images.entries()) {
      if (candidate.previewData === undefined) continue
      if (candidate === target) slideIndex = slides.length
      slides.push({ src: candidate.previewData, alt: `图片 ${String(at + 1)}` })
    }
    props.onOpenImage(slides, slideIndex)
  }
  const saidKey = props.row.key.split(':').join('-')
  return (
    <View style={{ paddingVertical: PROSE_GAP, alignItems: 'flex-end', gap: token('cp-control-gap') }}>
      <UserImageTiles images={props.row.images} saidKey={saidKey} onOpen={openUserImage} />
      <UserBubble row={props.row} saidKey={saidKey} />
    </View>
  )
}

function UserImageTiles(props: {
  readonly images: UserRow['images']
  readonly saidKey: string
  readonly onOpen: (target: UserRow['images'][number]) => void
}) {
  if (props.images.length === 0) return null
  return (
    <View
      testID={`said-images-${props.saidKey}`}
      style={{
        maxWidth: 512,
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        gap: token('cp-control-gap'),
      }}
    >
      {props.images.map((image, index) => (
        <ImageTile
          testID={`said-image-${props.saidKey}-${String(index)}`}
          label={image.name === '' ? '预览图片' : `预览 ${image.name}`}
          name={image.name}
          previewData={image.previewData}
          onPress={() => props.onOpen(image)}
        />
      ))}
    </View>
  )
}

function UserBubble(props: { readonly row: UserRow; readonly saidKey: string }) {
  if (props.row.text === '' && props.row.files.length === 0 && props.row.skills.length === 0) return null
  const scrolls = props.row.text.split('\n').length > USER_SAID_LINES
  const said = (
    <View selectable contextMenu={SELECTION_CONTEXT_MENU}>
      <Text style={{ fontSize: 14, lineHeight: 23.1, color: token('cp-timeline-body-ink') }}>{props.row.text}</Text>
    </View>
  )
  return (
    <View
      testID={`said-${props.saidKey}`}
      style={{
        maxWidth: 512,
        width: scrolls ? '100%' : undefined,
        paddingVertical: 10,
        paddingLeft: 14,
        paddingRight: scrolls ? 4 : 14,
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-timeline-user-surface'),
        borderWidth: props.row.undelivered === true ? 1 : 0,
        borderColor: token('cp-edge'),
        borderStyle: props.row.undelivered === true ? 'dashed' : 'solid',
      }}
    >
      {props.row.skills.length > 0 ? (
        <UserPromptRich text={props.row.text} skills={props.row.skills} scrolls={scrolls} />
      ) : props.row.text === '' ? null : scrolls ? (
        <Scroll scrollbar={scrollbarTheme(false)} style={{ maxHeight: USER_SAID_MAX, paddingRight: 8 }}>
          {said}
        </Scroll>
      ) : (
        said
      )}
      {props.row.files.length === 0 ? null : (
        <View
          testID={`said-attachments-${props.saidKey}`}
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: 4,
            marginTop: props.row.text === '' ? 0 : 6,
          }}
        >
          {props.row.files.map((file) => (
            <UserFileChip name={file.name} />
          ))}
        </View>
      )}
    </View>
  )
}

function UserPromptRich(props: {
  readonly text: string
  readonly skills: readonly string[]
  readonly scrolls: boolean
}) {
  const editor = createRichEditor({
    doc: promptDocOf(props.text, props.skills),
    extensions: composerExtensions(),
    editable: false,
  })
  cleanup(() => editor.dispose())
  return (
    <RichEditor
      editor={editor}
      editable={false}
      style={props.scrolls ? { maxHeight: USER_SAID_MAX } : undefined}
      styles={{
        root: { fontSize: 14, color: token('cp-timeline-body-ink') },
        content: { padding: 0, lineHeight: 23.1 },
      }}
    />
  )
}

function UserFileChip(props: { readonly name: string }) {
  return (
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
      <Icon name="Paperclip" color={token('muted-foreground')} size={12} />
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          color: token('cp-timeline-body-ink'),
          maxWidth: 140,
          numberOfLines: 1,
        }}
      >
        {props.name}
      </Text>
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
  const canCollapse = () => props.row.canCollapse
  const open = () => !canCollapse() || (props.sealOpen()[props.row.turn] ?? CLOSED_SEAL)
  const hovered = () => canCollapse() && props.hoveredTool() === props.row.key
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
      <If
        when={canCollapse()}
        else={
          <View
            testID={`seal-label-${id()}`}
            style={{ minHeight: 16, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' }}
          >
            <Text style={{ fontSize: 14, lineHeight: 17.5, color: token('cp-ink-subtle') }}>
              {sealLabel(props.row)}
            </Text>
          </View>
        }
      >
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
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
          <View>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 17.5,
                color: hovered() ? token('foreground') : token('cp-ink-subtle'),
              }}
            >
              {sealLabel(props.row)}
            </Text>
          </View>
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: 'center',
              justifyContent: 'center',
              rotate: open() ? 0 : -90,
            }}
          >
            <Icon name="ChevronDown" color={token('cp-ink-subtle')} />
          </View>
        </Button>
      </If>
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

function ToolGlyphIcon(props: { readonly glyph: ToolGlyph; readonly color: string }) {
  const iconName = (): ToolGlyphIconName => (props.glyph === 'github' ? 'Unplug' : TOOL_GLYPH_ICON_NAMES[props.glyph])
  return (
    <If when={props.glyph === 'github'} else={<Icon name={iconName()} color={props.color} />}>
      <BrandMark name="github" color={props.color} />
    </If>
  )
}
