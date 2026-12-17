import { AppDialog, Button, ConfirmDialog, color, Icon, points, TextField } from '@poietica/design-system/nsh'
import {
  Composer,
  type ComposerAttachment,
  type ComposerCommand,
  type ComposerPastedFile,
} from '@poietica/feature-composer/ui-nsh'
import type { JSX } from 'nsh'
import {
  Clipboard,
  colorScheme,
  effect,
  Image,
  List,
  type ListRef,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
} from 'nsh'
import { DiffView, TextView, type TextViewCodeBlock } from 'nsh/base'
import { ImageLightbox } from './image-lightbox'
import { imagesOfDocument, type LightboxImage, type LightboxRequest, type OpenLightbox } from './lightbox-model'
import { ThreadTitleMenu } from './thread-title-menu'
import { ConversationMinimap } from './timeline/conversation-minimap'
import { isDelegateCall } from './timeline/delegate'
import { DelegateRows } from './timeline/delegate-rows'
import { groupRows, groupSummary, isGroup, type ProcessGroup, type TimelineRow } from './timeline/group'
import { LinkCard } from './timeline/link-card'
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
import { MONO, toolProseStyles } from './timeline/prose-styles'
import { ReplyActionHost, RetryTurn } from './timeline/reply-actions'
import { endsInError, latestReplyTurn, type ReplyPlan, replyPlansOf } from './timeline/reply-plan'
import { RollingThought } from './timeline/rolling-thought'
import { RunningStatus } from './timeline/running-status'
import { ShimmerText } from './timeline/shimmer-text'
import { ConversationStatusBar, type StatusGitData } from './timeline/status-bar'
import { CompactionRowView, ErrorNoticeView, RetryRowView } from './timeline/status-rows'
import { StreamingProse } from './timeline/streaming-prose'
import type { QueueItemView, ThreadSession } from './timeline/thread-session'
import { toolLine } from './timeline/tool-line'
import { facetsOf, type ToolFacets, type ToolImage } from './timeline/tool-view'
import { TurnChangesBar } from './timeline/turn-changes'
import { describeRewind, type TurnChangesView, type TurnRewindPreview } from './timeline/turn-changes-model'

/*
 * 对话页：40 页头（标题在左）、时间线、底部输入卡。
 * 几何照 conversation-kit 的 surface.css：页头 block-size = control + 8、正文列 768、
 * 行距正文 11.55 / 折叠行 4、用户气泡 12 圆角、工具行 24 高。
 */

const GRID = 768
const GUTTER = 24
const PROSE_GAP = 11.55
const GLYPH_GAP = 4
/* 输入卡盖在转录上：末尾留出它的高度，最后一行不会被压住（Electron 实测由 useDockClearance 量）。 */
const DOCK_CLEARANCE = 160
/* 工具抽屉：38rem 量度减掉 22pt 缩进，上限 14rem 产出 / 20rem 差异（assistant.css）。 */
const TOOL_MAX = 608
const TOOL_INDENT = 22
const TOOL_BODY_MAX = TOOL_MAX - TOOL_INDENT
const TOOL_OUTPUT_MAX = 224
const TOOL_DIFF_MAX = 320

/** 一帧工具行的界面态：展开与当前页签都按行存，List 的格子会被复用。 */
interface ToolUIState {
  readonly open: boolean
  readonly tab: 'request' | 'response'
}

const CLOSED_TOOL: ToolUIState = { open: false, tab: 'response' }

/** 封条默认折起来（Electron 只在人点开过之后才摊开）；按轮号记。 */
const CLOSED_SEAL = false

/** 工具行的外部渲染器拿到的绑定：全是取值函数/回调，行更新与悬停都跟着驱动。 */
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

/**
 * 工具卡贡献口：某个功能的工具（如 automations 的 `/^automation_/`）自己画那一行与摊开的面。
 * 没有贡献点机制的 nsh 侧由装配层显式传入；conversation 不认识具体工具名。
 */
export interface ToolCardRenderer {
  readonly handles: (toolName: string) => boolean
  readonly render: (args: ToolCardRenderArgs) => JSX.Element
}

export interface ThreadViewProps {
  readonly session: ThreadSession | null
  readonly title: string
  /** 嵌在右坞子代理格里：不画页头、不画输入卡与状态胶囊，转录占满这一格。 */
  readonly embedded?: boolean
  /** 打开一个子代理的右坞通道（委派行点击）；缺省时委派行不可点。 */
  readonly onOpenSubagent?: (subagent: {
    readonly agentId: string
    readonly title: string
    readonly type: string
  }) => void
  /** 状态条里的 Git 胶囊与卡（事实由外壳的 git.* 读数注入；缺省不画这一枚）。 */
  readonly git?: () => StatusGitData | null
  readonly workspacePath?: string | null
  readonly onOpenReview?: () => void
  readonly onOpenReviewFile?: (path: string) => void
  readonly onSwitchBranch?: (branch: string) => Promise<boolean>
  readonly onCreateBranch?: (branch: string) => Promise<boolean>
  readonly onRefreshGit?: () => void
  readonly onCommitGit?: (message: string, stageAll: boolean, push: boolean) => Promise<void>
  readonly onPushGit?: () => Promise<void>
  readonly onCancelBackgroundTask?: (taskId: string) => Promise<boolean>
  /** 每轮回复下方的文件改动账（review.turnChanges 注入；缺省不画那条）。 */
  readonly turnChanges?: () => readonly TurnChangesView[]
  readonly onOpenTurnDiff?: (turn: number, path: string) => void
  readonly onPreviewRewind?: (turn: number) => Promise<TurnRewindPreview | null>
  readonly onApplyRewind?: (turn: number) => Promise<void>
  /** 回复操作：从这一轮分叉 / 从这一轮重写；缺省时对应按钮按原版不可用或隐藏。 */
  readonly onFork?: (keepTurns: number) => void
  readonly onRewrite?: (turn: number) => void
  /** 末轮报错尾部的「重试这一轮」（omp `/retry`）；缺省不画。 */
  readonly onRetry?: () => void
  readonly workspaceName: string | null
  readonly error: string | null
  readonly draft?: string
  readonly draftRevision?: () => number
  readonly onDraftChange?: (text: string) => void
  readonly toolRenderer?: ToolCardRenderer
  /* 页头标题菜单（原版 ThreadTitleMenu）：动作缺省就不画那一项，绝不摆空按钮。 */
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
  readonly contextOpenRequest?: () => number
  readonly controlsOpenRequest?: () => { readonly seq: number; readonly pane: 'level' | 'model' } | null
  readonly titling?: () => boolean
  readonly onSubmit?: (text: string, skills?: readonly string[]) => void
  readonly attachments?: () => readonly ComposerAttachment[]
  readonly onAddAttachments?: () => void
  readonly onRemoveAttachment?: (attachmentId: string) => void
  readonly onPasteAttachments?: (files: readonly ComposerPastedFile[], tooLarge: readonly string[]) => void
  readonly onDropFiles?: (uris: readonly string[]) => void
}

export function ThreadView(props: ThreadViewProps) {
  const session = () => props.session
  const rows = () => props.session?.rows() ?? []
  const subagents = () => props.session?.subagents() ?? []
  const embedded = () => props.embedded === true
  const clearance = () => (embedded() ? 0 : DOCK_CLEARANCE)
  const running = () => props.session?.running() === true
  const error = () => props.error
  /*
   * 运行状态行上面那道分隔线的判据（原版 presentation.ts 的 divided）：上方那一格有**看得见的产出**、
   * 且不是「我说的话」才画 —— 直接跟在自己的气泡后面时不画，那一行本来就是「我说完了，它开始动」。
   */
  const hasProduced = (): boolean => {
    const last = rows().at(-1)
    return last !== undefined && last.kind !== 'user'
  }

  /* 展开态与悬停都按行键存在这一层：List 的格子会被下一行复用，状态不能放在格子里。 */
  const toolState = signal<Readonly<Record<string, ToolUIState>>>({})
  const hoveredTool = signal<string | null>(null)
  const sealOpen = signal<Readonly<Record<number, boolean>>>({})
  const lightbox = signal<LightboxRequest | null>(null)
  /* 「回到最新」：列表引用与「是否贴底」两个信号。 */
  const listRef = signal<ListRef | null>(null)
  const atLatest = signal(true)
  const openImages: OpenLightbox = (images, index) => {
    if (images.length === 0) return
    lightbox.set({ images, index: Math.max(0, Math.min(index, images.length - 1)) })
  }
  const toggleSeal = (turn: number) => {
    sealOpen.update((all) => ({ ...all, [turn]: !(all[turn] ?? CLOSED_SEAL) }))
  }
  const stateOf = (key: string): ToolUIState => toolState()[key] ?? CLOSED_TOOL
  const toggleTool = (key: string) => {
    const current = stateOf(key)
    toolState.update((all) => ({ ...all, [key]: { open: !current.open, tab: current.tab } }))
  }
  const chooseToolTab = (key: string, tab: 'request' | 'response') => {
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
  effect(() => () => alive.set(false))
  const turnInfos = () => session()?.turnInfos() ?? []
  const replyPlans = () => replyPlansOf(rows(), turnInfos(), running())
  const latestReply = () => latestReplyTurn(replyPlans(), turnInfos())
  const changesFor = (turn: number): TurnChangesView | undefined =>
    props.turnChanges?.().find((view) => view.turn === turn)
  const timelineRows = () => groupRows(visibleRows(rows(), sealOpen()))
  const replyAnchors = () => lastRowKeysOf(timelineRows())
  const toggleChanges = (turn: number) => {
    changesOpen.update((all) => ({ ...all, [turn]: !(all[turn] ?? false) }))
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
  const outlineMarks = (): readonly TurnMarkView[] => session()?.outline() ?? []
  const fallbackActiveId = (): string | undefined => {
    const infos = turnInfos()
    let latest: { readonly turn: number; readonly turnId: string } | undefined
    for (const info of infos) {
      if (latest === undefined || info.turn > latest.turn) latest = { turn: info.turn, turnId: info.turnId }
    }
    return latest?.turnId
  }
  const minimapActiveId = (): string | undefined => {
    const current = activeTurnId()
    if (current !== null && outlineMarks().some((mark) => mark.turnId === current)) return current
    return fallbackActiveId()
  }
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
  /* 触顶补更早页要等用户真的动过滚动（拖拽/上滚）；首屏的 initialScrollAtEnd 不算。 */
  let allowedEarlierThread: string | null = null
  let lastScrollOffset = Number.NaN
  const allowEarlier = (): void => {
    const current = session()
    allowedEarlierThread = current?.threadId ?? null
  }
  const scrollToTurn = (ordinal: number): void => {
    const index = timelineRows().findIndex((row) => rowTurnOf(row) === ordinal)
    if (index >= 0) listRef()?.scrollToIndex({ index, animated: true, viewPosition: 0 })
  }
  const selectMinimapMark = (mark: TurnMarkView): void => {
    const current = session()
    if (current === null) return
    void current.revealTurn(mark).then(() => {
      if (!alive()) return
      setTimeout(() => {
        if (!alive()) return
        scrollToTurn(mark.ordinal)
        activeTurnId.set(mark.turnId)
      }, 0)
    })
  }

  return (
    <View testID="thread" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <If when={!embedded()}>
        <View
          testID="thread-header"
          style={{
            height: points('cp-control') + 8,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'flex-end',
            paddingHorizontal: GUTTER,
            backgroundColor: color('cp-ground'),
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
        <List
          testID="thread-list"
          each={timelineRows()}
          keyExtractor={(row) => row.key}
          initialScrollAtEnd
          ref={(node) => listRef.set(node)}
          /* 距顶不足一屏就向前翻一页（旧 virtualizer 的 onReachStart 同口径）；没有更早页时 readEarlier 空转。 */
          onLoadMoreAtStart={() => {
            const current = session()
            if (current === null || current.threadId !== allowedEarlierThread) return
            void current.readEarlier()
          }}
          onScrollDragStart={() => allowEarlier()}
          loadMoreAtStartThreshold={1}
          /*
           * 贴底判定照原版（agent-activity-feed 的 virtualizer.isAtEnd()）：**每次滚动都采样**，
           * 距末端 <= 8pt 就算在最新。不走 onViewableItemsChange —— 那条要最后一行整块进入可见区，
           * 得往上滚一大段才触发，按钮就会「消失得太晚」。
           */
          onScroll={(event) => {
            if (!Number.isNaN(lastScrollOffset) && event.offset.y < lastScrollOffset - 0.5) allowEarlier()
            lastScrollOffset = event.offset.y
            const distance = event.contentSize.height - event.size.height - event.offset.y
            atLatest.set(distance <= 8)
          }}
          onViewableItemsChange={trackVisibleRows}
          header={() => <View style={{ height: GUTTER }} />}
          footer={() => (
            <View style={{ flexDirection: 'column' }}>
              {/* 「深度求索中」那一行：只在真在跑时挂上，不住在虚拟列表里（高度不参与行测量）。 */}
              <If when={running()}>
                <View style={{ paddingHorizontal: GUTTER }}>
                  <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
                    <RunningStatus startedAt={session()?.startedAt() ?? null} divided={hasProduced()} />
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

        {/*
         * 「回到最新」：离开末尾时浮在转录底部（原版 agent-activity-feed 的 to-latest）。
         * 32 见方、圆角 50%、一圈 --cp-to-latest-edge 的框、底读 --cp-surface；贴底时收起。
         * 容器**只包住按钮本身**（绝对定位 + 水平居中），不能铺满整宽 ——
         * 早先 left/right 都是 0、又没有高度，那一层把下面的转录整块盖住了。
         */}
        <If when={!atLatest()}>
          <View
            testID="thread-to-latest"
            role="button"
            accessibilityLabel="回到最新"
            onPress={() => listRef()?.scrollToEnd({ animated: true })}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: clearance() + 16,
              alignItems: 'center',
            }}
          >
            <View
              hoverStyle={{ backgroundColor: color('cp-overlay-hover') }}
              style={{
                width: points('cp-control'),
                height: points('cp-control'),
                borderRadius: 999,
                borderWidth: 1,
                borderColor: color('cp-to-latest-edge'),
                backgroundColor: color('cp-surface'),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ArrowDown" color={color('cp-ink')} />
            </View>
          </View>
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
            height: points('cp-line') * 2,
            backgroundColor: color('cp-ground'),
            maskImage:
              'linear-gradient(to bottom, rgb(0 0 0 / 1), rgb(0 0 0 / 0.942) 20%, rgb(0 0 0 / 0.683) 40%, rgb(0 0 0 / 0.317) 60%, rgb(0 0 0 / 0.058) 80%, rgb(0 0 0 / 0) 100%)',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        <If when={!embedded()}>
          <View
            testID="thread-dock"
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
                height: GUTTER + points('cp-radius'),
                backgroundColor: color('cp-ground'),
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
              />
              <ExtraBars session={session()} />
              {error() === null ? null : (
                <Text
                  testID="thread-error"
                  style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-danger-text'), marginBottom: 8 }}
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
                slashCommands={props.slashCommands}
                contextOpenRequest={props.contextOpenRequest}
                controlsOpenRequest={props.controlsOpenRequest}
                onSelectControl={(controlId, value) => void session()?.selectControl(controlId, value)}
                onDraftChange={(text) => props.onDraftChange?.(text)}
                onSubmit={(text, skills) => {
                  if (props.onSubmit !== undefined) props.onSubmit(text, skills)
                  else void session()?.send(text, 'turn', [], undefined, skills ?? [])
                }}
                onStop={() => void session()?.cancel()}
                focusRequest={props.focusRequest}
                attachments={props.attachments}
                onAddAttachments={props.onAddAttachments}
                onRemoveAttachment={props.onRemoveAttachment}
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
            backgroundColor: color('popover'),
            boxShadow: '0 20px 40px rgb(0 0 0 / 20%)',
          }}
        >
          <View style={{ gap: 10 }}>
            <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '600', color: color('foreground') }}>
              撤销本轮文件改动
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 24, color: color('muted-foreground') }}>{description()}</Text>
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
        open
        testID="turn-rewind-dialog"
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

function ExtraBars(props: { session: ThreadSession | null }) {
  const approval = () => props.session?.approval() ?? null
  const queue = () => props.session?.queue() ?? []
  if (props.session === null) return null
  return (
    <>
      {approval() === null ? null : <ApprovalBar session={props.session} interaction={approval() as InteractionJSON} />}
      {queue().length === 0 ? null : <QueueBar session={props.session} items={queue()} />}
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
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        backgroundColor: color('cp-dock-glass'),
      }}
    >
      <Icon name="ShieldAlert" color={color('cp-ink-muted')} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: color('cp-ink') }}>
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

/** 交互卡片共用的底：与批准带同一条玻璃条，纵向排内容。 */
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
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        backgroundColor: color('cp-dock-glass'),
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
        <Icon name="ShieldAlert" color={color('cp-ink-muted')} />
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: color('cp-ink') }}>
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
      <Text style={{ fontSize: 13, lineHeight: 20, color: color('cp-ink') }}>{title}</Text>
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
      <Text style={{ fontSize: 13, lineHeight: 20, color: color('cp-ink') }}>{title}</Text>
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
            <Text style={{ fontSize: 13, lineHeight: 20, color: color('cp-ink') }}>{question().prompt}</Text>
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

function QueueBar(props: { session: ThreadSession; items: readonly QueueItemView[] }) {
  return (
    <View
      testID="queue-bar"
      style={{
        width: '100%',
        maxWidth: GRID - 32,
        alignSelf: 'center',
        marginBottom: -3,
        paddingTop: 4,
        paddingBottom: 4,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        backgroundColor: color('cp-dock-glass'),
        gap: 2,
      }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <View
            style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 5 }}
          >
            <Icon name="Clock" color={color('cp-ink-muted')} />
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, numberOfLines: 1, color: color('cp-ink-muted') }}>
              {item().text}
            </Text>
            <View
              role="button"
              accessibilityLabel="撤回"
              onPress={() => void props.session.withdraw(item().id)}
              hoverStyle={{ backgroundColor: color('cp-hover') }}
              style={{ width: 28, height: 28, borderRadius: 999, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="X" color={color('cp-ink-muted')} size={14} />
            </View>
          </View>
        )}
      </Each>
    </View>
  )
}

function ActionPill(props: { label: string; lead?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-input-hover') }}
      style={{
        height: 28,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 10,
        borderRadius: 999,
        backgroundColor: props.lead === true ? color('sidebar-accent') : color('cp-hover'),
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          fontWeight: props.lead === true ? '600' : '500',
          color: color('cp-ink'),
        }}
      >
        {props.label}
      </Text>
    </View>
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

/*
 * 工具行：收起时 24 高的一句话，点开就地展开抽屉。
 * 展开态按行键存（List 复用格子），箭头与文字颜色跟悬停/展开走，与 Electron 的 button.timeline-row 一致。
 */
interface ToolCardProps {
  readonly row: ToolRow
  /** 组内成员与组头同一起点、行距收紧到 2pt；单独的 feed 行才留 4pt 上下内边距。 */
  readonly inGroup?: boolean
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly subagents: () => readonly SubagentView[]
  readonly onOpenImage: OpenLightbox
  readonly onToggleTool: (key: string) => void
  readonly onChooseToolTab: (key: string, tab: 'request' | 'response') => void
  readonly onHoverTool: (key: string | null) => void
  readonly toolRenderer?: ToolCardRenderer
  readonly onOpenSubagent?: ThreadViewProps['onOpenSubagent']
}

function ToolCard(props: ToolCardProps) {
  const custom = () => props.toolRenderer?.handles(props.row.name) === true
  const delegate = () => isDelegateCall(props.row)
  return (
    <View style={{ paddingVertical: props.inGroup === true ? 0 : GLYPH_GAP }}>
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
  )
}

function StandardToolCard(props: ToolCardProps) {
  const facets = () => facetsOf(props.row)
  const state = () => props.toolState()[props.row.key] ?? CLOSED_TOOL
  const open = () => state().open
  const hovered = () => props.hoveredTool() === props.row.key
  const ink = () =>
    props.row.state === 'error'
      ? color('cp-timeline-danger-text')
      : hovered()
        ? color('cp-ink')
        : color('cp-timeline-quiet-text')

  return (
    <>
      <View
        testID={`tool-${props.row.key}`}
        role="button"
        focusable
        accessibilityLabel={toolLine(props.row.name, props.row.input)}
        accessibilityState={{ expanded: open() }}
        onPress={() => props.onToggleTool(props.row.key)}
        onMouseEnter={() => props.onHoverTool(props.row.key)}
        onMouseLeave={() => props.onHoverTool(null)}
        style={{ minHeight: 24, maxWidth: TOOL_MAX, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <Icon name={toolIcon(props.row.name)} color={ink()} />
        <ShimmerText
          active={props.row.state === 'running'}
          base={props.row.state === 'running' ? color('cp-timeline-quiet-text') : ink()}
          sweep={color('cp-ink')}
          shrink
          testID={`tool-label-${props.row.key}`}
          text={toolLine(props.row.name, props.row.input)}
          textStyle={{ fontSize: 14, lineHeight: 24, numberOfLines: 1 }}
        />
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
          <Icon name="ChevronDown" color={color('cp-timeline-quiet-text')} />
        </View>
      </View>

      {open() ? (
        <ToolDrawer
          row={props.row}
          facets={facets()}
          state={state()}
          onOpenImage={props.onOpenImage}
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
  readonly onChooseTab: (key: string, tab: 'request' | 'response') => void
}) {
  const emptyNote = () => (props.row.state === 'running' ? 'Running...' : '这次调用没有返回内容。')
  const response = () => props.facets.response ?? emptyNote()

  return (
    <View
      testID={`tool-drawer-${props.row.key}`}
      style={{
        marginTop: points('cp-control-gap'),
        marginLeft: TOOL_INDENT,
        maxWidth: TOOL_BODY_MAX,
        borderRadius: points('cp-radius-item'),
        backgroundColor: color('cp-timeline-drawer-surface'),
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
          onChooseTab={props.onChooseTab}
        />
      ) : props.facets.shape === 'flow' ? (
        <>
          <ToolPanel
            row={props.row}
            part="request"
            text={props.facets.request ?? emptyNote()}
            onOpenImage={props.onOpenImage}
          />
          <ToolPanel
            row={props.row}
            part="response"
            text={response()}
            images={props.facets.images}
            onOpenImage={props.onOpenImage}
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
  readonly onChooseTab: (key: string, tab: 'request' | 'response') => void
}) {
  const active = () => (props.facets.response === null ? 'request' : props.state.tab)
  const emptyNote = () => (props.row.state === 'running' ? 'Running...' : '这次调用没有返回内容。')
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12 }}>
        <TabButton
          label="输入"
          selected={active() === 'request'}
          onPress={() => props.onChooseTab(props.row.key, 'request')}
        />
        <TabButton
          label="输出"
          selected={active() === 'response'}
          onPress={() => props.onChooseTab(props.row.key, 'response')}
        />
      </View>
      <ToolPanel
        row={props.row}
        part={active()}
        text={active() === 'request' ? (props.facets.request ?? '') : (props.facets.response ?? emptyNote())}
        images={active() === 'response' ? props.facets.images : undefined}
        onOpenImage={props.onOpenImage}
      />
    </>
  )
}

function TabButton(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <View
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-timeline-output-surface') }}
      style={{
        height: points('cp-control-sm'),
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 10,
        borderRadius: points('cp-radius-item'),
        backgroundColor: props.selected ? color('cp-timeline-tabs-active') : 'transparent',
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          color: props.selected ? color('cp-ink') : color('cp-ink-subtle'),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}

function ToolPanel(props: {
  readonly row: ToolRow
  readonly part: string
  readonly text: string
  readonly images?: readonly ToolImage[]
  readonly onOpenImage: OpenLightbox
  readonly seam?: boolean
}) {
  const slides = (): readonly LightboxImage[] =>
    (props.images ?? []).map((image, at) => ({
      src: `data:${image.mimeType};base64,${image.data}`,
      alt: `截图 ${String(at + 1)}`,
    }))
  const panel = (
    <Scroll testID={`tool-scroll-${props.row.key}-${props.part}`} style={{ maxHeight: TOOL_OUTPUT_MAX }}>
      <View style={{ paddingVertical: 10, paddingHorizontal: 12 }}>
        <TextView
          testID={`tool-panel-${props.row.key}-${props.part}`}
          markdown={props.text}
          selectable
          codeBlockLanguageLabel={false}
          codeBlockScrollbar={false}
          styles={toolProseStyles()}
        />
        {props.images === undefined || props.images.length === 0 ? null : (
          <View style={{ flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <Each of={props.images} key="index">
              {(image, index) => (
                <View
                  testID={`tool-image-${props.row.key}-${index()}`}
                  role="button"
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
                      borderRadius: points('cp-radius-item'),
                    }}
                  />
                </View>
              )}
            </Each>
          </View>
        )}
      </View>
    </Scroll>
  )
  /* 上下相接的第二面隔一条发丝线：Electron 用 inset box-shadow 不占高度，这里用绝对定位的同一条线。 */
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
          backgroundColor: color('cp-timeline-seam'),
          pointerEvents: 'none',
        }}
      />
    </View>
  )
}

/** 一处改动：文件名一行 + 行带；与 Electron 的 timeline-tool__file/__path 同量。 */
function DiffFilePanel(props: {
  readonly file: { readonly path: string; readonly oldText: string; readonly newText: string }
}) {
  const height = () => diffHeight(diffVisibleRows(props.file.oldText, props.file.newText))
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: color('cp-hairline') }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12 }}>
        <Icon name="FileText" color={color('cp-ink-subtle')} />
        <Text
          style={{
            fontFamily: MONO,
            fontSize: 12,
            lineHeight: 18,
            color: color('cp-timeline-quiet-text'),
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

/** DiffView 必须拿到高度（它自己滚）；按折叠后的行数算，超过 20rem 就封顶。 */
function diffHeight(rows: number): number {
  return Math.min(TOOL_DIFF_MAX, Math.max(20, rows * 20 + 12))
}

function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/u)
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * 两段文本折起来后占几行：首尾相同的行对比出改动区间，上下各留 3 行上下文。
 * 多处分离的改动会被低估 —— DiffView 自己还能滚，宁可少算也不留一片空白。
 */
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

/** 一份统一补丁的行数：hunk 头算一条分隔，文件头与元信息不占行。 */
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

/** 只取路径末段：抽屉里文件名比全路径好读（与 Electron basename 一致）。 */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut === -1 ? path : path.slice(cut + 1)
}

const CODE_BLOCK_MAX = 512

/*
 * 回答里的围栏：抬头 24（语言在左、复制在右）+ 正文 12 内边距，与 Electron 的 prose.css 同量。
 * 代码本身仍交给 TextView 画（围栏结构与语法高亮都是它的），这里只把外框与抬头摆成产品要的样子。
 */
function CodeBlock(props: { readonly code: TextViewCodeBlock }) {
  const copied = signal(false)
  const copy = () => {
    void Clipboard.writeText(props.code.code)
      .then((result) => {
        if (result === 'failed') return
        copied.set(true)
        setTimeout(() => copied.set(false), 1500)
      })
      // 剪贴板被系统拒绝不影响阅读；平台已用返回值说了失败，这里只收掉拒绝。
      .catch(() => copied.set(false))
  }

  return (
    <View
      testID="code-block"
      style={{
        marginTop: 9.8,
        borderWidth: 1,
        borderColor: color('region-divider-color'),
        borderRadius: points('radius-xl'),
        overflow: 'hidden',
      }}
    >
      <View
        testID="code-block-header"
        style={{
          height: 24,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 12,
          paddingRight: 8,
          backgroundColor: colorScheme() === 'dark' ? color('popover') : color('cp-timeline-output-surface'),
          borderBottomWidth: 1,
          borderBottomColor: colorScheme() === 'dark' ? 'transparent' : color('region-divider-color'),
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 24, color: color('cp-timeline-quiet-text') }}>
          {props.code.language ?? 'text'}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          testID="code-block-copy"
          role="button"
          accessibilityLabel={copied() ? '已复制' : '复制代码'}
          onPress={copy}
          hoverStyle={{ backgroundColor: color('cp-hover') }}
          style={{ width: 20, height: 20, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name={copied() ? 'Check' : 'Copy'} color={color('cp-timeline-quiet-text')} size={14} />
        </View>
      </View>
      <Scroll style={{ maxHeight: CODE_BLOCK_MAX }}>
        <View style={{ padding: 12 }}>
          <TextView
            document={{
              blocks: [
                {
                  type: 'codeBlock',
                  code: props.code.code,
                  ...(props.code.language === undefined ? {} : { language: props.code.language }),
                },
              ],
            }}
            selectable
            codeBlockLanguageLabel={false}
            codeBlockScrollbar={false}
            styles={codeOnlyStyles()}
          />
        </View>
      </Scroll>
    </View>
  )
}

/** 围栏内层只留代码：外框、抬头与内边距都由 CodeBlock 持有。 */
function codeOnlyStyles() {
  return {
    root: { fontFamily: MONO, fontSize: 13, lineHeight: 19.5 },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      backgroundColor: 'transparent',
    },
    codeBlockScroll: { padding: 0, margin: 0, backgroundColor: 'transparent' },
    codeBlockCode: { padding: 0, margin: 0, fontFamily: MONO, fontSize: 13, lineHeight: 19.5 },
  }
}

interface ToolContentProps {
  readonly toolState: () => Readonly<Record<string, ToolUIState>>
  readonly hoveredTool: () => string | null
  readonly sealOpen: () => Readonly<Record<number, boolean>>
  readonly subagents: () => readonly SubagentView[]
  readonly onOpenImage: OpenLightbox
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

/** 每个轮次在渲染行序列里的最后一行键：回复操作行与文件账挂在这一行下面。 */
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
        {/* 用 If 而不是三元：三元在每次 row 更新时重建元素，会把过程组 / 流式子组件连同动画状态一起重挂。 */}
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

/*
 * 过程组：组头一行（图标 + 一句滚动的话 + 加减数 + 箭头），点开才是成员列表。
 *
 * 照原版的 tool-group-card：思考从不单独上屏，只借这一行一闪（组头那一句在跑时报现场、落定后报账目）。
 * 组头的句子在思考流式时从左往右推、最新的字永远完整（nsh 的 Text 没有逐字滚动能力，这里用
 * 左裁剪 + 单行省略表达同一条「最新在右」；逐字滚动见 refactor-log 的偏差记录）。
 */
function ProcessGroupRow(
  props: ToolContentProps & {
    readonly group: ProcessGroup
  },
) {
  /* 不能把 props.group 抄进局部变量：格子复用或同一组原地长大时，读它要在绑定里现读。 */
  const group = () => props.group
  const state = () => props.toolState()[group().key] ?? CLOSED_TOOL
  const hovering = () => props.hoveredTool() === group().key
  const summary = () => groupSummary(group())
  const liveThought = () => group().liveThought
  const liveTool = () => group().liveTool
  const thinking = () => liveThought() !== null
  const glyph = () => toolIcon(group().tools[0]?.name ?? '')
  const additions = () => group().tools.reduce((sum, tool) => sum + diffCount(tool, 'add'), 0)
  const deletions = () => group().tools.reduce((sum, tool) => sum + diffCount(tool, 'del'), 0)
  const testKey = () => group().key.split(':').join('-')
  const rowWidth = () => (thinking() ? GRID : TOOL_MAX)
  const labelColor = () =>
    hovering() || group().live ? color('cp-timeline-body-ink') : color('cp-timeline-quiet-text')
  return (
    <View style={{ paddingVertical: GLYPH_GAP }}>
      {/* 纯思考：原版只画 RollingLine，没有按钮、没有图标、没有箭头、不可折叠 —— 它只是一格正在刷新的现场。 */}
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
        <View
          testID={`group-${testKey()}`}
          role="button"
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
          {/* 思考在流时原版不给图标（这行本身在换字，再挂一枚不动的字形读起来像「有东西在动」）；落在工具上才显示首条工具的字形。 */}
          <If when={!thinking()}>
            <Icon name={glyph()} color={color('cp-timeline-quiet-text')} />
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
                base={color('cp-timeline-quiet-text')}
                sweep={color('cp-ink')}
                shrink
                testID={`group-label-${testKey()}`}
                text={liveTool() === null ? summary() : toolLine(liveTool()!.name, liveTool()!.input)}
                textStyle={{ fontSize: 14, lineHeight: 23.1, numberOfLines: 1 }}
              />
            </If>
          </If>
          <If when={additions() > 0}>
            <Text style={{ fontSize: 13, lineHeight: 17, color: color('cp-diff-added-text') }}>+{additions()}</Text>
          </If>
          <If when={deletions() > 0}>
            <Text style={{ fontSize: 13, lineHeight: 17, color: color('cp-diff-removed-text') }}>−{deletions()}</Text>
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
            <Icon name="ChevronDown" color={color('cp-timeline-quiet-text')} />
          </View>
        </View>
      </If>

      <If when={group().tools.length > 0 && state().open}>
        {/*
         * 成员与组头**同一起点、不缩进**（原版 tool-group.css 的注释：从属关系已由展开这个动作说清）。
         * 组内行距 2pt、首成员上距 2pt，一条命令本身不再套 feed 级 4pt 内边距；上限 15rem 后自己滚。
         */}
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

/* 组头那对加减数：只数带差异的工具（edit/write 的 diff）。 */
function diffCount(tool: ToolRow, which: 'add' | 'del'): number {
  const facets = facetsOf(tool)
  let total = 0
  for (const diff of facets.diffs) {
    const lines = diff.newText.split('\n').length
    total += which === 'add' ? Math.max(0, lines - 1) : 0
  }
  return total
}

function RowBody(props: ToolContentProps & { readonly row: Row }) {
  /*
   * List 会复用格子，组件体只跑一次：这里不再 `const row = props.row` / `switch (row.kind)` 冻住首帧。
   * 每一支都在响应式绑定里读 props.row，换行（或同一个键下从思考变成工具）时自然切到新内容。
   */
  return (
    <>
      <If when={props.row.kind === 'user'}>
        <UserMessageRow row={props.row as UserRow} onOpenImage={props.onOpenImage} />
      </If>
      <If when={props.row.kind === 'assistant'}>
        <AssistantMessageRow row={props.row as AssistantRow} onOpenImage={props.onOpenImage} />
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
          borderColor: color('cp-hairline'),
          gap: 2,
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 23.1, color: color('cp-ink-subtle') }}>定时任务触发</Text>
        <Text style={{ fontSize: 14, lineHeight: 23.1, color: color('cp-timeline-body-ink') }}>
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
          borderRadius: points('radius-xl'),
          backgroundColor: color('cp-timeline-user-surface'),
          borderWidth: props.row.undelivered === true ? 1 : 0,
          borderColor: color('cp-edge'),
          borderStyle: props.row.undelivered === true ? 'dashed' : 'solid',
        }}
      >
        {props.row.text === '' ? null : (
          <Text style={{ fontSize: 14, lineHeight: 23.1, color: color('cp-timeline-body-ink') }}>{props.row.text}</Text>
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
                  borderRadius: 6,
                  backgroundColor: color('cp-hover'),
                }}
              >
                {image.previewData === undefined ? (
                  <Icon name="Image" color={color('cp-ink-muted')} size={12} />
                ) : (
                  <View
                    testID={`said-image-${props.row.key.split(':').join('-')}-${image.name}`}
                    role="button"
                    accessibilityLabel={`预览 ${image.name}`}
                    onPress={() => openUserImage(image)}
                    style={{ width: 18, height: 18 }}
                  >
                    <Image src={image.previewData} style={{ width: 18, height: 18, borderRadius: 4 }} />
                  </View>
                )}
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: color('cp-timeline-body-ink'),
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
                  borderRadius: 6,
                  backgroundColor: color('cp-hover'),
                }}
              >
                <Icon name="Paperclip" color={color('cp-ink-muted')} size={12} />
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    color: color('cp-timeline-body-ink'),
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

function AssistantMessageRow(props: { readonly row: AssistantRow; readonly onOpenImage: OpenLightbox }) {
  const openMarkdownImage = (src: string): void => {
    const images = imagesOfDocument(TextView.parse(props.row.text))
    if (images.length === 0) {
      props.onOpenImage([{ src, alt: '' }], 0)
      return
    }
    const at = images.findIndex((image) => image.src === src)
    props.onOpenImage(images, at === -1 ? 0 : at)
  }
  /* 流式结束后再留一会儿给最后一批字的波浪淡完（原版 useWaveReveal 的 lingering≈400ms），再接回完整 TextView。 */
  const lingering = signal(false)
  let lastKey = props.row.key
  effect(() => {
    const key = props.row.key
    const streaming = props.row.streaming
    if (key !== lastKey) {
      lastKey = key
      lingering.set(streaming)
    }
    if (streaming) {
      lingering.set(true)
      return
    }
    if (!lingering()) return
    const timer = setTimeout(() => lingering.set(false), 420)
    return () => clearTimeout(timer)
  })
  const waveView = () => !reduceMotion() && (props.row.streaming || lingering())
  return (
    <View style={{ paddingVertical: PROSE_GAP }}>
      {/* 首段自带的 9.8 上距不是这一行的空白：整块上提这一个值，段间距仍在（实测 Electron 首段 margin 为 0）。 */}
      <View style={{ marginTop: -9.8 }}>
        <If
          when={waveView()}
          else={
            <TextView
              testID={`reply-${props.row.key}`}
              markdown={props.row.text}
              selectable
              options={{ streaming: props.row.streaming }}
              renderCodeBlock={(code) => <CodeBlock code={code} />}
              onImagePress={(event) => openMarkdownImage(event.image.src)}
              styles={proseStyles()}
            />
          }
        >
          <StreamingProse
            text={props.row.text}
            streaming={props.row.streaming}
            renderCodeBlock={(code) => <CodeBlock code={code} />}
            onImagePress={openMarkdownImage}
          />
        </If>
      </View>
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
  /* 任何终局都能折叠：中途被叫停或处理失败时，过程照样先收进封条，点开再看停在哪。 */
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
        borderBottomColor: color('cp-turn-seal-rule'),
      }}
    >
      <View
        testID={`seal-label-${id()}`}
        role="button"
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
            color: hovered() ? color('cp-ink') : color('cp-timeline-quiet-text'),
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
          <Icon name="ChevronDown" color={color('cp-timeline-quiet-text')} />
        </View>
      </View>
    </View>
  )
}

/** 封条文案：被打断与出错不报时长；不足一秒按一秒算（DSH 的 MIN_RUN_MS）。 */
function sealLabel(row: SealRow): string {
  if (row.outcome === 'aborted') return '已停止'
  if (row.outcome === 'error') return '处理失败'
  if (row.durationMs === undefined) return '已完成'
  const total = Math.max(1, Math.floor(row.durationMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}小时`)
  if (total >= 60) parts.push(`${minutes}分`)
  parts.push(`${seconds}秒`)
  return `已完成，用时 ${parts.join('')}`
}

/** 折起来的轮只留开场、封条与回答；过程行（思考/工具）不上屏。 */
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

/** 折起来藏的是过程；回答、人的话、错误提示与重试状态总在屏幕上（原版 ASIDE）。 */
function isProcessRow(row: Row): boolean {
  /* 智能界面是内联内容（不是过程）：轮次折起来时它仍留在时间线上。 */
  if (row.kind === 'tool' && row.name === 'intelligent_ui' && row.state !== 'error') return false
  return (
    row.kind !== 'assistant' &&
    row.kind !== 'user' &&
    row.kind !== 'notice' &&
    row.kind !== 'retry' &&
    row.kind !== 'link'
  )
}

function toolIcon(name: string): Parameters<typeof Icon>[0]['name'] {
  if (name === 'bash' || name === 'eval' || name === 'python' || name === 'js' || name === 'notebook')
    return 'SquareTerminal'
  if (name === 'read' || name === 'write' || name === 'edit' || name === 'apply_patch') return 'FileText'
  if (name === 'grep' || name === 'search' || name === 'web_search' || name === 'ast_grep') return 'Search'
  if (name === 'glob' || name === 'find') return 'FolderTree'
  if (name === 'fetch' || name === 'browser') return 'Globe'
  if (name === 'todo' || name === 'task') return 'ListChecks'
  if (name === 'think') return 'Brain'
  return 'SlidersHorizontal'
}

function proseStyles() {
  return {
    root: { fontSize: 14, lineHeight: 23.1, color: color('cp-timeline-body-ink') },
    paragraph: { marginTop: 9.8 },
    heading: { marginTop: 13.7, fontWeight: '600' as const },
    heading1: { fontSize: '1.231em' as const, lineHeight: 21.5 },
    heading2: { fontSize: '1.077em' as const, lineHeight: 18.8 },
    heading3: { fontSize: '1em' as const, lineHeight: 17.5 },
    strong: { fontWeight: '600' as const, color: color('cp-timeline-body-ink') },
    link: { color: color('cp-timeline-link-ink'), textDecorationLine: 'underline' as const },
    /*
     * 列表：缩进与项间距照 prose.css（`ul` 1.35em = 18.9px @14px、项间距 0.25em = 3.5px）。
     *
     * 布局不要自己写：nsh 的 listItem 本身就是「marker + 内容列」的一行，listMarker
     * 「落在缩进之上、右对齐贴着内容」（base.d.ts 的原话）。塞 flexDirection / marker 宽度 /
     * content flex 是 View 样式套在 TextStyle 上，会把 nsh 自己的对齐压掉。
     *
     * marker 要补段距：nsh 把 marker 钉在行的顶边，而项内首段的 paragraph.marginTop 把正文
     * 推下去 9.8 —— 不补，bullet 就浮在首行上方一行处（实测 dy=10）。补上后 dy=0，且首行距
     * 列表顶 19.3（列表上距 9.8 + 段上距 9.8），与原版 `ul` + `li > p` 的堆叠一致。
     */
    list: { marginTop: 9.8 },
    /* 项间距 nsh 自己给了 0.25em（实测两项首行相距 36.7 = 行高 23.1 + 13.6 的项内上距），
     * 原版也是 0.25em —— 这里不再叠加。 */
    listItem: { marginTop: 0 },
    listMarker: { marginTop: 9.8, color: color('cp-timeline-quiet-text') },
    blockquote: {
      paddingLeft: 12.3,
      borderLeftWidth: 2,
      borderLeftColor: color('cp-hairline'),
      color: color('cp-timeline-quiet-text'),
    },
    code: {
      fontFamily: 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace',
      fontSize: '0.857em' as const,
      backgroundColor: color('cp-timeline-inline-code-surface'),
      borderRadius: 4,
      paddingHorizontal: 4,
    },
    codeBlock: {
      marginTop: 9.8,
      borderWidth: 1,
      borderColor: color('cp-edge'),
      borderRadius: points('radius-xl'),
      padding: 12,
      backgroundColor: color('cp-timeline-output-surface'),
    },
    codeBlockCode: {
      fontFamily: 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace',
      fontSize: 12,
      lineHeight: 19,
    },
    image: { borderRadius: points('radius-md') },
  }
}
