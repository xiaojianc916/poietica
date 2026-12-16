import {
  AgentFace,
  AppMenu,
  AppMenuItem,
  agentColor,
  color,
  FileTypeMark,
  hairline,
  Icon,
  shadow,
} from '@poietica/design-system/nsh'
import type { SessionGoalView } from '@poietica/feature-composer/ui-nsh'
import { effect, type JSX, Scroll, signal, Text, View } from 'nsh'
import { Input, Popover } from 'nsh/base'
import { type AgentRow, agentRowsOf, type StatusChip, type StatusChipGit, statusChipsOf } from './agent-rows'
import { faceStatusOf } from './delegate'
import { GoalStatusChip } from './goal-status'
import type { BackgroundTaskView, TaskState, TodoItemJSON } from './model'
import type { ThreadSession } from './thread-session'

/*
 * 输入卡上沿的状态条（照 `ui/status/conversation-status-bar.tsx` 与 conversation-status-bar.css）：
 * 目标胶囊 + 待办 / Git / 运行中 / 已结束子代理四类胶囊同排居中；每枚点开一张贴着它上沿的卡。
 * 卡里的动作（打开 diff、切分支、提交推送、停止后台任务、打开子代理通道）都留在卡里。
 */

const CARD_WIDTH = 368
const AGENT_STATUS_LABEL: Readonly<Record<TaskState, string>> = {
  completed: '完成',
  failed: '失败',
  killed: '停止',
  lost: '中断',
  running: '运行中',
  timed_out: '超时',
}
const TASK_STATUS_LABEL: Readonly<Record<TaskState, string>> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  timed_out: '已超时',
  killed: '已停止',
  lost: '已中断',
}

export interface StatusGitFile {
  readonly path: string
  readonly added: number
  readonly removed: number
}

export interface StatusGitStatus {
  readonly branch: string | null
  readonly detachedAt: string | null
  readonly upstream: string | null
  readonly upstreamStat: { readonly added: number; readonly removed: number } | null
  readonly added: number
  readonly removed: number
  readonly dirtyFileCount: number
  readonly stagedCount: number
}

export interface StatusGitData {
  readonly status: StatusGitStatus
  readonly files: readonly StatusGitFile[]
  readonly branches: readonly string[]
  readonly busy?: boolean
}

export interface StatusBarProps {
  readonly session: () => ThreadSession | null
  readonly goal: () => SessionGoalView | undefined
  readonly onPauseGoal: () => Promise<string | null>
  readonly onResumeGoal: () => Promise<string | null>
  readonly git?: () => StatusGitData | null
  readonly workspaceName?: () => string | null
  readonly workspacePath?: () => string | null
  readonly onOpenReview?: () => void
  readonly onOpenReviewFile?: (path: string) => void
  readonly onSwitchBranch?: (branch: string) => Promise<boolean>
  readonly onCreateBranch?: (branch: string) => Promise<boolean>
  readonly onRefreshGit?: () => void
  readonly onCommitGit?: (message: string, stageAll: boolean, push: boolean) => Promise<void>
  readonly onPushGit?: () => Promise<void>
  readonly onOpenSubagent?: (subagent: {
    readonly agentId: string
    readonly title: string
    readonly type: string
  }) => void
  readonly onCancelBackgroundTask?: (taskId: string) => Promise<boolean>
}

type GitChip = Extract<StatusChip, { kind: 'git' }>
type TodosChip = Extract<StatusChip, { kind: 'todos' }>
type RunningChip = Extract<StatusChip, { kind: 'running' }>
type EndedChip = Extract<StatusChip, { kind: 'ended' }>

export function ConversationStatusBar(props: StatusBarProps) {
  const session = (): ThreadSession | null => props.session()
  const gitFacts = (): StatusGitData | null => props.git?.() ?? null
  const rows = () => session()?.rows() ?? []
  const agents = () => agentRowsOf(session()?.subagents() ?? [], rows())
  const ended = (): readonly AgentRow[] => [...agents().ended].sort((left, right) => right.startedAt - left.startedAt)
  const gitChip = (): StatusChipGit | undefined => {
    const facts = gitFacts()
    if (facts === null) return undefined
    return {
      kind: 'git',
      files: facts.status.dirtyFileCount,
      added: facts.status.added,
      removed: facts.status.removed,
    }
  }
  const chips = () =>
    statusChipsOf({
      git: gitChip(),
      todos: session()?.todoItems() ?? [],
      runningAgents: agents().running,
      endedAgents: ended(),
      backgroundTasks: session()?.backgroundTasks() ?? [],
    })
  const goalVisible = () => {
    const goal = props.goal()
    return goal !== undefined && goal.status !== 'complete'
  }
  return (
    <If when={goalVisible() || chips().length > 0}>
      <View
        testID="conversation-status-bar"
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingBottom: 8,
        }}
      >
        <GoalStatusChip goal={props.goal} onPause={props.onPauseGoal} onResume={props.onResumeGoal} />
        <Each of={chips()} key={(chip) => chip.kind}>
          {(chip) => <StatusChipItem chip={chip} {...props} session={session} git={gitFacts} ended={ended} />}
        </Each>
      </View>
    </If>
  )
}

function StatusChipItem(
  props: StatusBarProps & {
    readonly chip: () => StatusChip
    readonly session: () => ThreadSession | null
    readonly git: () => StatusGitData | null
    readonly ended: () => readonly AgentRow[]
  },
) {
  const gitChip = () => props.chip() as GitChip
  const todosChip = () => props.chip() as TodosChip
  const runningChip = () => props.chip() as RunningChip
  const endedChip = () => props.chip() as EndedChip
  return (
    <>
      <If when={props.chip().kind === 'git'}>
        <GitStatusChip
          chip={gitChip}
          git={props.git}
          workspaceName={props.workspaceName}
          workspacePath={props.workspacePath}
          onOpenReview={props.onOpenReview}
          onOpenReviewFile={props.onOpenReviewFile}
          onSwitchBranch={props.onSwitchBranch}
          onCreateBranch={props.onCreateBranch}
          onRefreshGit={props.onRefreshGit}
          onCommitGit={props.onCommitGit}
          onPushGit={props.onPushGit}
        />
      </If>
      <If when={props.chip().kind === 'todos'}>
        <TodoStatusChip chip={todosChip} todos={() => props.session()?.todoItems() ?? []} />
      </If>
      <If when={props.chip().kind === 'running'}>
        <RunningStatusChip
          chip={runningChip}
          onOpenSubagent={props.onOpenSubagent}
          onCancelBackgroundTask={props.onCancelBackgroundTask}
        />
      </If>
      <If when={props.chip().kind === 'ended'}>
        <EndedStatusChip chip={endedChip} onOpenSubagent={props.onOpenSubagent} />
      </If>
    </>
  )
}

/* ── 胶囊与弹出卡的外壳：卡面宽 368、圆角 12、实色菜单底、一圈菜单线 ───────────────────── */

interface ChipPopoverProps {
  readonly testID: string
  readonly accessibilityLabel: () => string
  /** 胶囊脸：图标、标签、数字（在 ChipButton 里现读信号，不冻结）。 */
  readonly face: () => JSX.Element
  readonly card: (close: () => void) => JSX.Element
}

function ChipPopover(props: ChipPopoverProps) {
  const open = signal(false)
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="center"
      offset={8}
      margin={12}
      popupStyle={{
        width: CARD_WIDTH,
        padding: 0,
        borderWidth: hairline(),
        borderColor: color('menu-border'),
        borderRadius: 12,
        backgroundColor: color('menu'),
        boxShadow: shadow('md'),
        overflow: 'hidden',
      }}
      trigger={
        <ChipButton testID={props.testID} open={open} accessibilityLabel={props.accessibilityLabel}>
          {props.face}
        </ChipButton>
      }
    >
      <CardSlot open={open} card={props.card} />
    </Popover>
  )
}

function CardSlot(props: {
  readonly open: ReturnType<typeof signal<boolean>>
  readonly card: (close: () => void) => JSX.Element
}) {
  return props.card(() => props.open.set(false))
}

function ChipButton(props: {
  readonly testID: string
  readonly open: () => boolean
  readonly accessibilityLabel: () => string
  readonly children: () => JSX.Element
}) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.open()
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel()}
      accessibilityState={{ expanded: props.open() }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        height: 32,
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: lit() ? color('input-border-hover') : color('input-border'),
        borderRadius: 999,
        backgroundColor: lit()
          ? `color-mix(in srgb, ${color('input-surface')} 50%, transparent)`
          : color('input-surface'),
        cursor: 'pointer',
      }}
    >
      {props.children()}
    </View>
  )
}

function chipLabelStyle(): { readonly fontSize: number; readonly lineHeight: number; readonly color: string } {
  return { fontSize: 14, lineHeight: 14, color: color('cp-timeline-body-ink') }
}

function addedStyle(size = 14) {
  return {
    flexShrink: 0,
    fontSize: size,
    lineHeight: size,
    fontVariant: 'tabular-nums' as const,
    color: color('cp-diff-added-text'),
  }
}

function removedStyle(size = 14) {
  return {
    flexShrink: 0,
    fontSize: size,
    lineHeight: size,
    fontVariant: 'tabular-nums' as const,
    color: color('cp-diff-removed-text'),
  }
}

/* ── 待办胶囊与清单卡 ──────────────────────────────────────────────────────────────── */

function TodoStatusChip(props: { readonly chip: () => TodosChip; readonly todos: () => readonly TodoItemJSON[] }) {
  const finished = () => props.chip().done === props.chip().total
  const label = () => (finished() ? '已完成' : '处理中')
  return (
    <ChipPopover
      testID="status-chip-todos"
      accessibilityLabel={() => `${label()} ${props.chip().done}/${props.chip().total} 项待办`}
      face={() => (
        <>
          <Icon name="ListChecks" color={color('cp-timeline-body-ink')} />
          <Text style={chipLabelStyle()}>
            {label()} {props.chip().done}/{props.chip().total}
          </Text>
        </>
      )}
      card={() => <TodoCard todos={props.todos} />}
    />
  )
}

function TodoCard(props: { readonly todos: () => readonly TodoItemJSON[] }) {
  return (
    <Scroll style={{ maxHeight: 360 }}>
      <View testID="todo-card" style={{ gap: 2, padding: 8 }}>
        <Each of={props.todos()} key={(todo, index) => `${String(index)}:${todo.title}`}>
          {(todo) => <TodoLine todo={todo} />}
        </Each>
      </View>
    </Scroll>
  )
}

function TodoLine(props: { readonly todo: () => TodoItemJSON }) {
  const status = (): TodoItemJSON['status'] => props.todo().status
  const ink = (): string =>
    status() === 'done'
      ? color('cp-placeholder')
      : status() === 'in_progress'
        ? color('cp-timeline-body-ink')
        : color('cp-ink-subtle')
  const glyph = (): 'CheckCircle2' | 'ArrowRight' | 'Circle' =>
    status() === 'done' ? 'CheckCircle2' : status() === 'in_progress' ? 'ArrowRight' : 'Circle'
  const glyphInk = (): string =>
    status() === 'done'
      ? color('cp-diff-added-text')
      : status() === 'in_progress'
        ? color('cp-timeline-body-ink')
        : ink()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        paddingTop: 6,
        paddingBottom: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
      }}
    >
      <View style={{ marginTop: 2, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={glyph()} size={16} color={glyphInk()} />
      </View>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 14,
          lineHeight: 21,
          color: ink(),
          ...(status() === 'done' ? { textDecorationLine: 'line-through' as const } : {}),
        }}
      >
        {props.todo().title}
      </Text>
    </View>
  )
}

/* ── 运行中 / 已结束子代理胶囊与名单 ───────────────────────────────────────────────── */

function RunningStatusChip(props: {
  readonly chip: () => RunningChip
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
}) {
  const now = useNow()
  return (
    <ChipPopover
      testID="status-chip-running"
      accessibilityLabel={() => `${props.chip().count} 项任务运行中`}
      face={() => (
        <>
          {props.chip().agents.length > 0 ? (
            <AgentAvatars agents={() => props.chip().agents} />
          ) : (
            <Icon name="Activity" color={color('cp-timeline-body-ink')} />
          )}
          <Text style={chipLabelStyle()}>{props.chip().count} 运行中</Text>
        </>
      )}
      card={(close) => (
        <RunningCard
          chip={props.chip}
          now={now}
          onOpenSubagent={props.onOpenSubagent}
          onCancelBackgroundTask={props.onCancelBackgroundTask}
          close={close}
        />
      )}
    />
  )
}

function RunningCard(props: {
  readonly chip: () => RunningChip
  readonly now: () => number
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
  readonly close: () => void
}) {
  return (
    <Scroll style={{ maxHeight: 380 }}>
      <View testID="running-card" style={{ gap: 2, padding: 8 }}>
        <Each of={props.chip().agents} key={(agent) => agent.key}>
          {(agent) => (
            <AgentCardRow agent={agent} now={props.now} close={props.close} onOpenSubagent={props.onOpenSubagent} />
          )}
        </Each>
        <Each of={props.chip().tasks} key={(task) => task.taskId}>
          {(task) => (
            <BackgroundTaskCardRow
              task={task}
              now={props.now}
              onStop={
                props.onCancelBackgroundTask === undefined
                  ? undefined
                  : () => void props.onCancelBackgroundTask?.(task().taskId)
              }
            />
          )}
        </Each>
      </View>
    </Scroll>
  )
}

function EndedStatusChip(props: {
  readonly chip: () => EndedChip
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
}) {
  return (
    <ChipPopover
      testID="status-chip-ended"
      accessibilityLabel={() => `${props.chip().agents.length} 个子代理已结束`}
      face={() => (
        <>
          <AgentAvatars agents={() => props.chip().agents} />
          <Text style={chipLabelStyle()}>已结束</Text>
        </>
      )}
      card={(close) => (
        <Scroll style={{ maxHeight: 380 }}>
          <View testID="ended-card" style={{ gap: 2, padding: 8 }}>
            <Each of={props.chip().agents} key={(agent) => agent.key}>
              {(agent) => <AgentCardRow agent={agent} close={close} onOpenSubagent={props.onOpenSubagent} />}
            </Each>
          </View>
        </Scroll>
      )}
    />
  )
}

function AgentAvatars(props: { readonly agents: () => readonly AgentRow[] }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
      <Each of={props.agents().slice(0, 3)} key={(agent) => agent.key}>
        {(agent, index) => (
          <View
            style={{
              width: 20,
              height: 20,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              borderWidth: hairline(),
              borderColor: color('input-surface'),
              borderRadius: 999,
              marginLeft: index() === 0 ? 0 : -6,
            }}
          >
            <AgentFace
              name={agent().type ?? agent().title}
              color={agentFaceColor(agent().type)}
              status={faceStatusOf(agent().status)}
              size={20}
            />
          </View>
        )}
      </Each>
    </View>
  )
}

function AgentCardRow(props: {
  readonly agent: () => AgentRow
  readonly now?: () => number
  readonly close: () => void
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
}) {
  const agent = () => props.agent()
  const openable = () => agent().agentId !== undefined && props.onOpenSubagent !== undefined
  const open = (): void => {
    const current = agent()
    if (current.agentId === undefined || props.onOpenSubagent === undefined) return
    props.close()
    props.onOpenSubagent({ agentId: current.agentId, title: current.title, type: current.type ?? '' })
  }
  return (
    <View
      testID={`agent-row-${agent().key}`}
      role={openable() ? 'button' : undefined}
      focusable={openable()}
      accessibilityLabel={openable() ? `打开子代理 ${agent().title}` : undefined}
      onPress={open}
      hoverStyle={openable() ? { backgroundColor: color('menu-hover') } : undefined}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
        padding: 8,
        borderRadius: 10,
        cursor: openable() ? 'pointer' : 'auto',
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          borderRadius: 999,
        }}
      >
        <AgentFace
          name={agent().type ?? agent().title}
          color={agentFaceColor(agent().type)}
          status={faceStatusOf(agent().status)}
          size={32}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text
          style={{
            fontSize: 16,
            fontWeight: '600',
            lineHeight: 21.6,
            numberOfLines: 1,
            color: color('cp-timeline-body-ink'),
          }}
        >
          {agent().title}
        </Text>
        {agent().type === undefined ? null : (
          <Text style={{ fontSize: 14, lineHeight: 19.6, numberOfLines: 1, color: color('cp-ink-subtle') }}>
            {agent().type}
          </Text>
        )}
        <Text
          style={{
            fontSize: 13,
            lineHeight: 18.2,
            fontVariant: 'tabular-nums',
            color: color('cp-ink-subtle'),
          }}
        >
          {cardMetaOf(agent(), props.now?.())}
        </Text>
      </View>
    </View>
  )
}

function BackgroundTaskCardRow(props: {
  readonly task: () => BackgroundTaskView
  readonly now: () => number
  readonly onStop?: () => void
}) {
  const elapsed = (): number | undefined => {
    const start = props.task().startedAt
    return start === undefined || start <= 0 ? undefined : props.now() - start
  }
  const meta = (): string => {
    const span = elapsed()
    return `${TASK_STATUS_LABEL[props.task().status]}${span === undefined ? '' : ` ${formatSpan(span)}`}`
  }
  return (
    <View
      testID={`background-task-${props.task().taskId}`}
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 8, borderRadius: 10 }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 10,
          backgroundColor: color('cp-tile-face'),
        }}
      >
        <Icon name="SquareTerminal" size={18} color={color('cp-ink')} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text
          style={{
            fontSize: 16,
            fontWeight: '600',
            lineHeight: 21.6,
            numberOfLines: 1,
            color: color('cp-timeline-body-ink'),
          }}
        >
          {props.task().description}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 18.2, fontVariant: 'tabular-nums', color: color('cp-ink-subtle') }}>
          {meta()}
        </Text>
      </View>
      {props.onStop === undefined ? null : (
        <View
          testID={`background-task-stop-${props.task().taskId}`}
          role="button"
          accessibilityLabel={`停止「${props.task().description}」`}
          onPress={props.onStop}
          hoverStyle={{ backgroundColor: color('menu-hover') }}
          style={{
            width: 24,
            height: 24,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 999,
          }}
        >
          <Icon name="Square" size={14} color={color('cp-ink-subtle')} />
        </View>
      )}
    </View>
  )
}

function agentFaceColor(type: string | undefined): string {
  return type === undefined ? color('cp-ink-subtle') : agentColor(type)
}

function cardMetaOf(agent: AgentRow, now: number | undefined): string {
  if (agent.status === undefined) {
    if (now === undefined || agent.startedAt <= 0) return '运行中'
    return `运行中 ${formatSpan(now - agent.startedAt)}`
  }
  const label = AGENT_STATUS_LABEL[agent.status]
  if (agent.endedAt === undefined || agent.startedAt <= 0) return label
  return `${label} ${formatSpan(agent.endedAt - agent.startedAt)}`
}

/** 时长读法照 ZCode 的「10分 / 9分59秒」。 */
export function formatSpan(elapsedMs: number): string {
  const totalSeconds = Math.max(1, Math.floor(elapsedMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}小时`
  if (minutes === 0) return `${seconds}秒`
  return seconds === 0 ? `${minutes}分` : `${minutes}分${seconds}秒`
}

function useNow(): () => number {
  const now = signal(Date.now())
  effect(() => {
    const timer = setInterval(() => now.set(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  return now
}

/* ── Git 胶囊与卡：最近文件 / 仓库 / 分支 / 待同步 / 提交并推送 ───────────────────────── */

function GitStatusChip(props: {
  readonly chip: () => GitChip
  readonly git: () => StatusGitData | null
  readonly workspaceName?: () => string | null
  readonly workspacePath?: () => string | null
  readonly onOpenReview?: () => void
  readonly onOpenReviewFile?: (path: string) => void
  readonly onSwitchBranch?: (branch: string) => Promise<boolean>
  readonly onCreateBranch?: (branch: string) => Promise<boolean>
  readonly onRefreshGit?: () => void
  readonly onCommitGit?: (message: string, stageAll: boolean, push: boolean) => Promise<void>
  readonly onPushGit?: () => Promise<void>
}) {
  const label = () => (props.chip().files > 0 ? `${props.chip().files} 个文件变更` : '文件变更')
  return (
    <ChipPopover
      testID="status-chip-git"
      accessibilityLabel={() => `${label()}，新增 ${props.chip().added} 行，删除 ${props.chip().removed} 行`}
      face={() => (
        <>
          <Icon name="FileDiff" color={color('cp-timeline-body-ink')} />
          <Text style={chipLabelStyle()}>{label()}</Text>
          <Text style={addedStyle()}>+{props.chip().added}</Text>
          <Text style={removedStyle()}>-{props.chip().removed}</Text>
        </>
      )}
      card={(close) => (
        <GitCard
          git={props.git}
          workspaceName={props.workspaceName}
          workspacePath={props.workspacePath}
          onOpenReview={props.onOpenReview}
          onOpenReviewFile={props.onOpenReviewFile}
          onSwitchBranch={props.onSwitchBranch}
          onCreateBranch={props.onCreateBranch}
          onRefreshGit={props.onRefreshGit}
          onCommitGit={props.onCommitGit}
          onPushGit={props.onPushGit}
          close={close}
        />
      )}
    />
  )
}

interface GitCardProps {
  readonly git: () => StatusGitData | null
  readonly workspaceName?: () => string | null
  readonly workspacePath?: () => string | null
  readonly onOpenReview?: () => void
  readonly onOpenReviewFile?: (path: string) => void
  readonly onSwitchBranch?: (branch: string) => Promise<boolean>
  readonly onCreateBranch?: (branch: string) => Promise<boolean>
  readonly onRefreshGit?: () => void
  readonly onCommitGit?: (message: string, stageAll: boolean, push: boolean) => Promise<void>
  readonly onPushGit?: () => Promise<void>
  readonly close: () => void
}

function GitCard(props: GitCardProps) {
  const view = signal<'changes' | 'commit'>('changes')
  return (
    <If when={view() === 'commit'} else={<GitChangesView {...props} onCommitView={() => view.set('commit')} />}>
      <GitCommitView {...props} onDone={props.close} />
    </If>
  )
}

function GitChangesView(props: GitCardProps & { readonly onCommitView: () => void }) {
  const data = () => props.git()
  const files = () => data()?.files ?? []
  const status = () => data()?.status
  const reviewHover = signal(false)
  const openFile = (path: string): void => {
    props.close()
    props.onOpenReviewFile?.(path)
  }
  const openReview = (): void => {
    props.close()
    props.onOpenReview?.()
  }
  return (
    <View testID="git-card" style={{ flexDirection: 'column' }}>
      {files().length === 0 ? null : (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 12,
              paddingHorizontal: 16,
              paddingBottom: 6,
            }}
          >
            <Text style={{ fontSize: 14, lineHeight: 19.6, color: color('cp-ink-subtle') }}>最近一次文件修改</Text>
            <View
              testID="git-card-open-review"
              role="button"
              accessibilityLabel="查看全部变更"
              onPress={openReview}
              onMouseEnter={() => reviewHover.set(true)}
              onMouseLeave={() => reviewHover.set(false)}
              style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 2, cursor: 'pointer' }}
            >
              <Text
                style={{
                  fontSize: 14,
                  lineHeight: 19.6,
                  color: reviewHover() ? color('cp-ink-subtle') : color('cp-timeline-body-ink'),
                }}
              >
                查看全部变更
              </Text>
              <Icon
                name="ChevronRight"
                size={14}
                color={reviewHover() ? color('cp-ink-subtle') : color('cp-timeline-body-ink')}
              />
            </View>
          </View>
          <Scroll style={{ maxHeight: 264 }}>
            <View style={{ gap: 1, paddingTop: 10, paddingBottom: 14, paddingHorizontal: 8 }}>
              <Each of={files()} key={(file) => file.path}>
                {(file) => (
                  <GitFileRow
                    file={file}
                    openable={props.onOpenReviewFile !== undefined}
                    onOpen={() => openFile(file().path)}
                  />
                )}
              </Each>
            </View>
          </Scroll>
          <View style={{ height: hairline(), marginTop: 4, marginBottom: 8, backgroundColor: color('menu-border') }} />
        </>
      )}
      <View style={{ gap: 2, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 8 }}>
        <View
          style={{
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 12,
            paddingTop: 6,
            paddingBottom: 6,
            paddingHorizontal: 8,
          }}
        >
          <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="FolderGit2" size={20} color={color('cp-ink-subtle')} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 14, lineHeight: 19.6, color: color('cp-ink') }}>
              Git · {props.workspaceName?.() ?? '工作区'}
            </Text>
            {props.workspacePath?.() === undefined || props.workspacePath?.() === null ? null : (
              <Text style={{ fontSize: 13, lineHeight: 18.2, numberOfLines: 1, color: color('cp-ink-subtle') }}>
                {props.workspacePath?.() ?? ''}
              </Text>
            )}
          </View>
        </View>

        <GitBranchRow
          status={status}
          branches={() => data()?.branches ?? []}
          busy={() => data()?.busy === true}
          onSwitch={props.onSwitchBranch}
          onCreate={props.onCreateBranch}
          onRefresh={props.onRefreshGit}
        />

        <View
          style={{
            minHeight: 36,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingTop: 4,
            paddingBottom: 4,
            paddingHorizontal: 8,
          }}
        >
          <Icon name="FileDiff" size={16} color={color('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, color: color('cp-ink') }}>待同步</Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <SyncStat status={status} />
          </View>
        </View>

        <View
          testID="git-card-commit-push"
          role="button"
          accessibilityLabel="提交并推送"
          onPress={() => props.onCommitView()}
          hoverStyle={{ backgroundColor: color('menu-hover') }}
          style={{
            minHeight: 36,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingTop: 4,
            paddingBottom: 4,
            paddingHorizontal: 8,
            borderRadius: 8,
            cursor: 'pointer',
          }}
        >
          <Icon name="Upload" size={16} color={color('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, color: color('cp-ink') }}>提交并推送</Text>
        </View>
      </View>
    </View>
  )
}

function GitFileRow(props: {
  readonly file: () => StatusGitFile
  readonly openable: boolean
  readonly onOpen: () => void
}) {
  const path = (): string => props.file().path
  const cut = (): number => path().lastIndexOf('/')
  const directory = (): string => (cut() === -1 ? '' : path().slice(0, cut()))
  const name = (): string => (cut() === -1 ? path() : path().slice(cut() + 1))
  return (
    <View
      role={props.openable ? 'button' : undefined}
      focusable={props.openable}
      accessibilityLabel={props.openable ? `打开 ${path()} 的改动` : undefined}
      onPress={props.onOpen}
      hoverStyle={props.openable ? { backgroundColor: color('menu-hover') } : undefined}
      style={{
        minHeight: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingTop: 4,
        paddingBottom: 4,
        paddingHorizontal: 8,
        borderRadius: 8,
        cursor: props.openable ? 'pointer' : 'auto',
      }}
    >
      <FileTypeMark name={path()} size={16} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8, overflow: 'hidden' }}>
        <Text
          style={{
            flexShrink: 0,
            maxWidth: 80,
            fontSize: 14,
            lineHeight: 19.6,
            numberOfLines: 1,
            color: color('cp-timeline-body-ink'),
          }}
        >
          {name()}
        </Text>
        {directory() === '' ? null : (
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: 13,
              lineHeight: 18.2,
              numberOfLines: 1,
              color: color('cp-ink-subtle'),
            }}
          >
            {directory()}
          </Text>
        )}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', gap: 6 }}>
        <Text style={addedStyle(13)}>+{props.file().added}</Text>
        <Text style={removedStyle(13)}>-{props.file().removed}</Text>
      </View>
    </View>
  )
}

function SyncStat(props: { readonly status: () => StatusGitStatus | undefined }) {
  const stat = () => props.status()?.upstreamStat ?? null
  const upstream = () => props.status()?.upstream ?? null
  if (props.status() === undefined) return null
  return stat() === null ? (
    <Text style={{ fontSize: 13, lineHeight: 18.2, color: color('cp-placeholder') }}>
      {upstream() === null ? '未设置上游' : '没有可比较的提交'}
    </Text>
  ) : (
    <>
      <Text style={addedStyle(13)}>+{grouped(stat()?.added ?? 0)}</Text>
      <Text style={removedStyle(13)}>-{grouped(stat()?.removed ?? 0)}</Text>
    </>
  )
}

function grouped(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

/* 分支行：占满一行（variant=row），点开弹层搜索 / 切换 / 新建并检出。 */
function GitBranchRow(props: {
  readonly status: () => StatusGitStatus | undefined
  readonly branches: () => readonly string[]
  readonly busy: () => boolean
  readonly onSwitch?: (branch: string) => Promise<boolean>
  readonly onCreate?: (branch: string) => Promise<boolean>
  readonly onRefresh?: () => void
}) {
  const open = signal(false)
  const query = signal('')
  const draft = (): string => query().trim()
  const matches = (): readonly string[] => {
    const needle = draft().toLowerCase()
    if (needle === '') return props.branches()
    return props.branches().filter((name) => name.toLowerCase().includes(needle))
  }
  const creatable = (): boolean => draft().length > 0 && !props.branches().includes(draft())
  const label = (): string => {
    const status = props.status()
    if (status === undefined) return ''
    return status.branch ?? (status.detachedAt === null ? '分离 HEAD' : `分离于 ${status.detachedAt}`)
  }
  const interactive = props.onSwitch !== undefined
  return (
    <AppMenu
      testID="git-card-branch-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        query.set('')
        if (event.open) props.onRefresh?.()
      }}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ width: 240 }}
      trigger={
        <View
          testID="git-card-branch"
          role="button"
          accessibilityLabel="切换分支"
          hoverStyle={interactive ? { backgroundColor: color('menu-hover') } : undefined}
          style={{
            width: '100%',
            minHeight: 36,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingTop: 4,
            paddingBottom: 4,
            paddingHorizontal: 8,
            borderRadius: 8,
            cursor: interactive ? 'pointer' : 'default',
          }}
        >
          <Icon name="GitBranch" size={16} color={color('cp-ink-subtle')} />
          <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 19.6, numberOfLines: 1, color: color('cp-ink') }}>
            {label()}
          </Text>
          {interactive ? <Icon name="ChevronDown" size={14} color={color('cp-ink-subtle')} /> : null}
        </View>
      }
    >
      <GitBranchMenuBody
        query={query}
        matches={matches}
        creatable={creatable}
        draft={draft}
        current={() => props.status()?.branch ?? null}
        busy={props.busy}
        onSwitch={(branch) => {
          open.set(false)
          query.set('')
          void props.onSwitch?.(branch)
        }}
        onCreate={(branch) => {
          open.set(false)
          query.set('')
          void props.onCreate?.(branch)
        }}
      />
    </AppMenu>
  )
}

function GitBranchMenuBody(props: {
  readonly query: ReturnType<typeof signal<string>>
  readonly matches: () => readonly string[]
  readonly creatable: () => boolean
  readonly draft: () => string
  readonly current: () => string | null
  readonly busy: () => boolean
  readonly onSwitch: (branch: string) => void
  readonly onCreate: (branch: string) => void
}) {
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginTop: 2,
          marginHorizontal: 4,
          marginBottom: 4,
          paddingTop: 4,
          paddingBottom: 8,
          paddingHorizontal: 4,
          borderBottomWidth: hairline(),
          borderBottomColor: color('cp-picker-rule'),
        }}
      >
        <Icon name="Search" color={color('cp-ink-subtle')} />
        <Input
          testID="git-card-branch-search"
          accessibilityLabel="搜索或新建分支"
          placeholder="搜索或新建分支…"
          value={props.query()}
          onChange={(event) => props.query.set(event.value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: color('cp-ink'),
            backgroundColor: 'transparent',
          }}
        />
      </View>
      <Scroll style={{ maxHeight: 168 }}>
        <View>
          <Each of={props.matches()} key={(name) => name}>
            {(name) => (
              <AppMenuItem
                testID={`git-branch-option-${name()}`}
                disabled={props.busy()}
                onSelect={() => props.onSwitch(name())}
              >
                <Icon name="GitBranch" color={color('cp-ink-muted')} />
                <Text
                  style={{
                    flexShrink: 1,
                    fontSize: 13,
                    lineHeight: 19.5,
                    numberOfLines: 1,
                    color: color('foreground'),
                  }}
                >
                  {name()}
                </Text>
                <View style={{ flex: 1 }} />
                {name() === props.current() ? <Icon name="Check" color={color('foreground')} /> : null}
              </AppMenuItem>
            )}
          </Each>
          {props.matches().length === 0 && !props.creatable() ? (
            <Text
              style={{
                paddingTop: 4,
                paddingBottom: 8,
                paddingHorizontal: 8,
                fontSize: 12,
                lineHeight: 18,
                color: color('cp-ink-subtle'),
              }}
            >
              没有匹配的分支。
            </Text>
          ) : null}
        </View>
      </Scroll>
      <View style={{ height: hairline(), marginTop: 4, marginBottom: 6, backgroundColor: color('menu-border') }} />
      <AppMenuItem
        testID="git-branch-create"
        disabled={!props.creatable() || props.busy()}
        onSelect={() => props.onCreate(props.draft())}
      >
        <Icon name="Plus" color={color('cp-ink-muted')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: color('foreground') }}>
          {props.creatable() ? `创建并检出「${props.draft()}」` : '创建并检出新分支…'}
        </Text>
      </AppMenuItem>
    </>
  )
}

/* 提交卡（照 workspace-commit-panel.tsx）：分支与统计、提交信息与自动生成、包含未暂存、三条动作。 */
function GitCommitView(props: GitCardProps & { readonly onDone: () => void }) {
  const draft = signal('')
  const stageAll = signal(true)
  const busy = signal(false)
  const data = () => props.git()
  const files = () => data()?.files ?? []
  const status = () => data()?.status
  const canCommit = (): boolean => !busy() && files().length > 0 && (stageAll() || (status()?.stagedCount ?? 0) > 0)
  const run = (kind: 'commit' | 'push'): void => {
    if (busy()) return
    if (kind === 'commit' && !canCommit()) return
    busy.set(true)
    props.onDone()
    const task =
      kind === 'commit'
        ? (props.onCommitGit?.(draft(), stageAll(), false) ?? Promise.resolve())
        : (props.onPushGit?.() ?? Promise.resolve())
    void task
      .catch(() => undefined)
      .finally(() => {
        busy.set(false)
      })
  }
  const runPushAfter = (): void => {
    if (!canCommit()) return
    busy.set(true)
    props.onDone()
    void (props.onCommitGit?.(draft(), stageAll(), true) ?? Promise.resolve())
      .catch(() => undefined)
      .finally(() => busy.set(false))
  }
  return (
    <View
      testID="git-commit-panel"
      style={{ minWidth: 0, flexDirection: 'column', paddingTop: 14, paddingBottom: 8, paddingHorizontal: 16 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
          <Icon name="GitBranch" size={16} color={color('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, numberOfLines: 1, color: color('cp-ink') }}>
            {status()?.branch ?? '分离 HEAD'}
          </Text>
          <Icon name="ChevronDown" size={14} color={color('cp-ink-subtle')} />
        </View>
        <View style={{ flexShrink: 0, flexDirection: 'row', gap: 8 }}>
          <Text style={addedStyle(13)}>+{grouped(status()?.added ?? 0)}</Text>
          <Text style={removedStyle(13)}>-{grouped(status()?.removed ?? 0)}</Text>
        </View>
      </View>

      <View style={{ position: 'relative', marginTop: 6, marginBottom: 2 }}>
        <Input
          testID="git-commit-message"
          accessibilityLabel="提交信息"
          multiline
          value={draft()}
          placeholder="提交信息（留空将自动生成）"
          onChange={(event) => draft.set(event.value)}
          style={{
            minHeight: 92,
            width: '100%',
            paddingTop: 8,
            paddingBottom: 8,
            paddingLeft: 0,
            paddingRight: 28,
            borderWidth: 0,
            backgroundColor: 'transparent',
            fontSize: 14,
            lineHeight: 22.4,
            color: color('cp-ink'),
            placeholderColor: color('cp-placeholder'),
            caretColor: color('cp-ink'),
          }}
        />
        <View
          testID="git-commit-suggest"
          role="button"
          accessibilityLabel="自动生成提交信息"
          onPress={() => draft.set(`更新 ${files().length} 个文件`)}
          hoverStyle={{ backgroundColor: color('menu-hover') }}
          style={{
            position: 'absolute',
            top: 6,
            right: 0,
            width: 24,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 999,
            cursor: 'pointer',
          }}
        >
          <Icon name="Sparkles" size={16} color={color('cp-ink-subtle')} />
        </View>
      </View>

      <View
        testID="git-commit-stage-all"
        role="button"
        accessibilityLabel="包含未暂存的更改"
        accessibilityState={{ checked: stageAll() }}
        onPress={() => stageAll.set(!stageAll())}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingTop: 8,
          paddingBottom: 8,
          cursor: 'default',
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: hairline(),
            borderColor: stageAll() ? color('cp-ink') : `color-mix(in srgb, ${color('cp-ink')} 30%, transparent)`,
            borderRadius: 999,
            backgroundColor: stageAll() ? color('cp-ink') : 'transparent',
          }}
        >
          {stageAll() ? <Icon name="Check" size={11} color={color('cp-ground')} /> : null}
        </View>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18.2, color: color('cp-ink') }}>
          包含未暂存的更改
        </Text>
        <Text
          style={{
            flexShrink: 0,
            fontSize: 13,
            lineHeight: 18.2,
            fontVariant: 'tabular-nums',
            color: color('cp-ink-subtle'),
          }}
        >
          {files().length} 个文件
        </Text>
      </View>

      <View style={{ height: hairline(), marginTop: 4, marginBottom: 8, backgroundColor: color('menu-border') }} />

      <CommitActionRow
        testID="git-commit-submit"
        icon="GitCommitHorizontal"
        label="提交"
        kbd="Ctrl+↵"
        disabled={!canCommit()}
        onPress={() => run('commit')}
      />
      <CommitActionRow
        testID="git-commit-push"
        icon="ArrowUp"
        label="提交并推送"
        disabled={!canCommit()}
        onPress={runPushAfter}
      />
      <CommitActionRow
        testID="git-commit-push-only"
        icon="Upload"
        label="推送"
        disabled={busy()}
        onPress={() => run('push')}
      />
    </View>
  )
}

function CommitActionRow(props: {
  readonly testID: string
  readonly icon: 'GitCommitHorizontal' | 'ArrowUp' | 'Upload'
  readonly label: string
  readonly kbd?: string
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onPress()
      }}
      hoverStyle={props.disabled ? undefined : { backgroundColor: color('menu-hover') }}
      style={{
        minHeight: 36,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 4,
        paddingBottom: 4,
        paddingHorizontal: 8,
        borderRadius: 8,
        opacity: props.disabled ? 0.5 : 1,
        cursor: props.disabled ? 'default' : 'pointer',
      }}
    >
      <Icon name={props.icon} size={16} color={color('cp-ink-subtle')} />
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 19.6, color: color('cp-ink') }}>{props.label}</Text>
      {props.kbd === undefined ? null : (
        <Text style={{ fontSize: 11, lineHeight: 14, color: color('cp-ink-subtle') }}>{props.kbd}</Text>
      )}
    </View>
  )
}
