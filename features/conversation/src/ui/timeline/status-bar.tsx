import {
  AgentFace,
  AppMenu,
  AppMenuItem,
  agentColor,
  FileTypeMark,
  hairline,
  Icon,
  Pressable,
  TextField,
} from '@poietica/design-system'
import type { SessionGoalView } from '@poietica/feature-composer/ui'
import { effect, type JSX, Scroll, signal, Text, token, View } from 'nsh'
import { type AgentRow, agentRowsOf, type StatusChip, type StatusChipGit, statusChipsOf } from './agent-rows'
import { GoalStatusChip } from './goal-status'
import type { BackgroundTaskView, TaskState, TodoItemJSON } from './model'
import { createStatusCapsuleShared, StatusCapsule, type StatusCapsuleShared } from './status-capsule'
import type { ThreadSession } from './thread-session'

const ACTIVITY_RESULT_LABEL: Readonly<Record<'completed' | 'stopped' | 'failed', string>> = {
  completed: '完成',
  stopped: '停止',
  failed: '失败',
}
const SUBAGENT_AVATAR_MAX = 3
const SUBAGENT_AVATAR_SIZE = 16
const SUBAGENT_AVATAR_OVERLAP = 6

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
  readonly onCancelSubagent?: (agentId: string) => Promise<boolean>
}

type GitChip = Extract<StatusChip, { kind: 'git' }>
type TodoChip = Extract<StatusChip, { kind: 'todo' }>
type ActivityChip = Extract<StatusChip, { kind: 'activity' }>
type ActivityResult = 'completed' | 'stopped' | 'failed'
type ActivityStatusState = 'running' | 'completed' | 'failed'

export function ConversationStatusBar(props: StatusBarProps) {
  const shared = createStatusCapsuleShared()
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
  const hasKeepLabel = (): boolean => chips().some((chip) => chip.kind === 'activity')
  const visible = (): boolean => props.goal() !== undefined || chips().length > 0

  return (
    <If when={visible()}>
      <View style={{ width: '100%', minWidth: 0, maxWidth: '100%', paddingHorizontal: 12 }}>
        <View
          testID="conversation-status-bar"
          onLayout={(event) => shared.setRowWidth(event.bounds.size.width)}
          style={{
            width: '100%',
            minWidth: 0,
            maxWidth: '100%',
            flexDirection: 'row',
            flexWrap: hasKeepLabel() ? 'wrap' : 'nowrap',
            alignItems: 'center',
            justifyContent: 'center',
            gap: shared.rowGap(),
            paddingBottom: 16,
          }}
        >
          <GoalStatusChip shared={shared} goal={props.goal} onPause={props.onPauseGoal} onResume={props.onResumeGoal} />
          <Each of={chips()} key={(chip) => chip.kind}>
            {(chip) => <StatusChipItem chip={chip} shared={shared} {...props} session={session} git={gitFacts} />}
          </Each>
        </View>
      </View>
    </If>
  )
}

function StatusChipItem(
  props: StatusBarProps & {
    readonly chip: () => StatusChip
    readonly shared: StatusCapsuleShared
    readonly session: () => ThreadSession | null
    readonly git: () => StatusGitData | null
  },
) {
  const todoChip = () => props.chip() as TodoChip
  const gitChip = () => props.chip() as GitChip
  const activityChip = () => props.chip() as ActivityChip
  return (
    <>
      <If when={props.chip().kind === 'todo'}>
        <TodoStatusChip shared={props.shared} chip={todoChip} todos={() => props.session()?.todoItems() ?? []} />
      </If>
      <If when={props.chip().kind === 'git'}>
        <GitStatusChip
          shared={props.shared}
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
      <If when={props.chip().kind === 'activity'}>
        <ActivityStatusChip
          shared={props.shared}
          chip={activityChip}
          onOpenSubagent={props.onOpenSubagent}
          onCancelBackgroundTask={props.onCancelBackgroundTask}
          onCancelSubagent={props.onCancelSubagent}
        />
      </If>
    </>
  )
}

function secondaryTextStyle(color: string): {
  flexShrink: number
  fontSize: number
  lineHeight: number
  fontVariant: 'tabular-nums'
  color: string
} {
  return {
    flexShrink: 0,
    fontSize: 12,
    lineHeight: 14 * 1.625,
    fontVariant: 'tabular-nums',
    color,
  }
}

function addedStyle(size = 14): {
  flexShrink: number
  fontSize: number
  lineHeight: number
  fontVariant: 'tabular-nums'
  color: string
} {
  return {
    flexShrink: 0,
    fontSize: size,
    lineHeight: size * 1.4,
    fontVariant: 'tabular-nums',
    color: token('cp-diff-added-text'),
  }
}

function removedStyle(size = 14): {
  flexShrink: number
  fontSize: number
  lineHeight: number
  fontVariant: 'tabular-nums'
  color: string
} {
  return {
    flexShrink: 0,
    fontSize: size,
    lineHeight: size * 1.4,
    fontVariant: 'tabular-nums',
    color: token('cp-diff-removed-text'),
  }
}

function TodoStatusChip(props: {
  readonly shared: StatusCapsuleShared
  readonly chip: () => TodoChip
  readonly todos: () => readonly TodoItemJSON[]
}) {
  const allDone = (): boolean => {
    const chip = props.chip()
    return chip.total > 0 && chip.done === chip.total
  }
  const inProgress = (): boolean => props.todos().some((todo) => todo.status === 'in_progress')
  const label = (): string => (inProgress() ? '处理中' : allDone() ? '已完成' : '待处理')
  const icon = (): JSX.Element =>
    allDone() ? (
      <Icon name="CheckCircle2" size={16} color={token('success')} />
    ) : (
      <Icon name="ListChecks" size={16} color={token('cp-timeline-body-ink')} />
    )
  const secondary = (): JSX.Element => {
    const chip = props.chip()
    return (
      <Text style={secondaryTextStyle(token('cp-ink-subtle'))}>{`${String(chip.done)}/${String(chip.total)}`}</Text>
    )
  }
  return (
    <StatusCapsule
      shared={props.shared}
      id="todo"
      testID="status-chip-todos"
      icon={icon}
      label={label}
      hasSecondary={() => true}
      secondary={secondary}
      popup={() => <TodoCard todos={props.todos} />}
    />
  )
}

function TodoCard(props: { readonly todos: () => readonly TodoItemJSON[] }) {
  return (
    <View testID="todo-card" style={{ width: '100%', minWidth: 0 }}>
      <Each of={props.todos()} key={(todo, index) => `${String(index)}:${todo.title}`}>
        {(todo) => <TodoLine todo={todo} />}
      </Each>
    </View>
  )
}

function TodoLine(props: { readonly todo: () => TodoItemJSON }) {
  let revealed = false
  const status = (): TodoItemJSON['status'] => props.todo().status
  const glyph = (): 'CheckCircle2' | 'ArrowRight' | 'Circle' =>
    status() === 'done' ? 'CheckCircle2' : status() === 'in_progress' ? 'ArrowRight' : 'Circle'
  const glyphInk = (): string =>
    status() === 'done'
      ? token('success')
      : status() === 'in_progress'
        ? token('cp-timeline-body-ink')
        : token('cp-placeholder')
  const textInk = (): string => (status() === 'done' ? token('cp-placeholder') : token('cp-timeline-body-ink'))
  return (
    <View
      ref={(node) => {
        if (node === null || revealed || status() !== 'in_progress') return
        revealed = true
        node.reveal({ vertical: 'nearest' })
      }}
      style={{
        boxSizing: 'border-box',
        minHeight: 32,
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        paddingTop: 6,
        paddingBottom: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
      }}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
    >
      <View style={{ marginTop: 2, width: 14, height: 14, flexShrink: 0, alignItems: 'center' }}>
        <Icon name={glyph()} size={14} color={glyphInk()} />
      </View>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 14,
          lineHeight: 20,
          color: textInk(),
          ...(status() === 'done' ? { textDecorationLine: 'line-through' as const } : {}),
        }}
      >
        {props.todo().title}
      </Text>
    </View>
  )
}

interface GitChipProps {
  readonly shared: StatusCapsuleShared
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
}

function GitStatusChip(props: GitChipProps) {
  const label = (): string => `${String(props.chip().files)} 个文件变更`
  const icon = (): JSX.Element => <Icon name="FileDiff" size={16} color={token('cp-timeline-body-ink')} />
  const secondary = (): JSX.Element => (
    <>
      <Text style={secondaryTextStyle(token('cp-diff-added-text'))}>{`+${String(props.chip().added)}`}</Text>
      <Text style={secondaryTextStyle(token('cp-diff-removed-text'))}>{`−${String(props.chip().removed)}`}</Text>
    </>
  )
  return (
    <StatusCapsule
      shared={props.shared}
      id="git"
      testID="status-chip-git"
      icon={icon}
      label={label}
      hasSecondary={() => true}
      secondary={secondary}
      popup={(close) => (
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

interface ActivityStatusItem {
  readonly state: ActivityStatusState
  readonly count: number
}

interface ActivityView {
  readonly runningCount: number
  readonly completed: number
  readonly failed: number
  readonly stopped: number
  readonly statuses: readonly ActivityStatusItem[]
  readonly label: string
  readonly hint: string
  readonly fallbackResult: ActivityResult
}

interface ActivityAvatarView {
  readonly key: string
  readonly name: string
  readonly color: string
  readonly status?: 'pending' | 'running' | 'done' | 'failed'
  readonly idle: boolean
  readonly running: boolean
  readonly result?: ActivityResult
}

type RunningActivityItem =
  | {
      readonly kind: 'agent'
      readonly key: string
      readonly title: string
      readonly startedAt?: number
      readonly agent: AgentRow
    }
  | {
      readonly kind: 'task'
      readonly key: string
      readonly title: string
      readonly startedAt?: number
      readonly task: BackgroundTaskView
    }

type EndedActivityItem =
  | {
      readonly kind: 'agent'
      readonly key: string
      readonly title: string
      readonly startedAt?: number
      readonly endedAt?: number
      readonly result: ActivityResult
      readonly agent: AgentRow
    }
  | {
      readonly kind: 'task'
      readonly key: string
      readonly title: string
      readonly startedAt?: number
      readonly endedAt?: number
      readonly result: ActivityResult
      readonly task: BackgroundTaskView
    }

function activityResultOf(status: TaskState | undefined): ActivityResult | undefined {
  if (status === undefined || status === 'running') return undefined
  if (status === 'completed') return 'completed'
  if (status === 'killed') return 'stopped'
  return 'failed'
}

function countResult(counter: { completed: number; failed: number; stopped: number }, result: ActivityResult): void {
  if (result === 'completed') counter.completed += 1
  else if (result === 'failed') counter.failed += 1
  else counter.stopped += 1
}

interface ActivityCounts {
  readonly completed: number
  readonly failed: number
  readonly stopped: number
}

function activityCountsOf(chip: ActivityChip): ActivityCounts {
  const counts = { completed: 0, failed: 0, stopped: 0 }
  for (const task of chip.endedTasks) countResult(counts, activityResultOf(task.status) ?? 'completed')
  for (const agent of chip.endedAgents) countResult(counts, activityResultOf(agent.status) ?? 'completed')
  return counts
}

function activityStatusesOf(runningCount: number, counts: ActivityCounts): readonly ActivityStatusItem[] {
  const statuses: ActivityStatusItem[] = []
  const finishedCount = counts.completed + counts.failed
  if (runningCount > 0) statuses.push({ state: 'running', count: runningCount })
  else if (finishedCount > 0) statuses.push({ state: 'completed', count: finishedCount })
  if (counts.failed > 0) statuses.push({ state: 'failed', count: counts.failed })
  return statuses
}

function activityHintOf(label: string, runningCount: number, counts: ActivityCounts): string {
  const finishedCount = counts.completed + counts.failed
  const mainCount = runningCount > 0 ? runningCount : finishedCount > 0 ? finishedCount : null
  const failed = counts.failed > 0 ? ` · 失败 ${String(counts.failed)}` : ''
  return `${label}${mainCount === null ? '' : ` ${String(mainCount)}`}${failed}`
}

function activityFallbackResultOf(counts: ActivityCounts): ActivityResult {
  if (counts.failed > 0) return 'failed'
  return counts.completed === 0 && counts.stopped > 0 ? 'stopped' : 'completed'
}

function activityViewOf(chip: ActivityChip): ActivityView {
  const runningCount = chip.runningAgents.length + chip.runningTasks.length
  const counts = activityCountsOf(chip)
  const label = runningCount > 0 ? '活跃中' : '已结束'
  return {
    runningCount,
    ...counts,
    statuses: activityStatusesOf(runningCount, counts),
    label,
    hint: activityHintOf(label, runningCount, counts),
    fallbackResult: activityFallbackResultOf(counts),
  }
}

function activitySummaryPlain(view: ActivityView): string {
  const parts = view.statuses.map((item) => (item.state === 'failed' ? `· ${String(item.count)}` : String(item.count)))
  return parts.length === 0 ? view.label : `${view.label} ${parts.join(' ')}`
}

function avatarOf(agent: AgentRow, result: ActivityResult | undefined): ActivityAvatarView {
  const name = agent.type ?? agent.title
  const status: ActivityAvatarView['status'] =
    result === undefined ? 'running' : result === 'completed' ? 'done' : result === 'failed' ? 'failed' : undefined
  return {
    key: agent.key,
    name,
    color: agent.type === undefined ? token('cp-ink-subtle') : agentColor(agent.type),
    status,
    idle: result === 'stopped',
    running: result === undefined,
    ...(result === undefined ? {} : { result }),
  }
}

function activityAvatarsOf(chip: ActivityChip): readonly ActivityAvatarView[] {
  const entries = [
    ...chip.runningAgents.map((agent) => avatarOf(agent, undefined)),
    ...chip.endedAgents.map((agent) => avatarOf(agent, activityResultOf(agent.status))),
  ]
  const priority = [...entries].sort((left, right) => {
    const leftResult = left.result === undefined ? 0 : 1
    const rightResult = right.result === undefined ? 0 : 1
    if (leftResult !== rightResult) return leftResult - rightResult
    const leftRunning = left.running ? 0 : 1
    const rightRunning = right.running ? 0 : 1
    return leftRunning - rightRunning
  })
  const selected = priority.slice(0, SUBAGENT_AVATAR_MAX)
  return [...selected].sort((left, right) => {
    const leftResult = left.result === undefined ? 0 : 1
    const rightResult = right.result === undefined ? 0 : 1
    return rightResult - leftResult
  })
}

function runningActivitiesOf(chip: ActivityChip): readonly RunningActivityItem[] {
  const list: RunningActivityItem[] = [
    ...chip.runningTasks.map((task) => ({
      kind: 'task' as const,
      key: `task:${task.taskId}`,
      title: task.description,
      ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
      task,
    })),
    ...chip.runningAgents.map((agent) => ({
      kind: 'agent' as const,
      key: `agent:${agent.key}`,
      title: agent.title,
      ...(agent.startedAt > 0 ? { startedAt: agent.startedAt } : {}),
      agent,
    })),
  ]
  return list.sort((left, right) => {
    const leftStart = left.startedAt ?? Number.MAX_SAFE_INTEGER
    const rightStart = right.startedAt ?? Number.MAX_SAFE_INTEGER
    if (leftStart !== rightStart) return leftStart - rightStart
    return left.key.localeCompare(right.key)
  })
}

function endedActivitiesOf(chip: ActivityChip): readonly EndedActivityItem[] {
  return [
    ...chip.endedTasks.map((task) => ({
      kind: 'task' as const,
      key: `task:${task.taskId}`,
      title: task.description,
      ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
      ...(task.endedAt === undefined ? {} : { endedAt: task.endedAt }),
      result: activityResultOf(task.status) ?? 'completed',
      task,
    })),
    ...chip.endedAgents.map((agent) => ({
      kind: 'agent' as const,
      key: `agent:${agent.key}`,
      title: agent.title,
      ...(agent.startedAt > 0 ? { startedAt: agent.startedAt } : {}),
      ...(agent.endedAt === undefined ? {} : { endedAt: agent.endedAt }),
      result: activityResultOf(agent.status) ?? 'completed',
      agent,
    })),
  ]
}

function ActivityStatusChip(props: {
  readonly shared: StatusCapsuleShared
  readonly chip: () => ActivityChip
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
  readonly onCancelSubagent?: StatusBarProps['onCancelSubagent']
}) {
  const now = signal(Date.now())
  effect(() => {
    const chip = props.chip()
    if (chip.runningAgents.length + chip.runningTasks.length === 0) return undefined
    now.set(Date.now())
    const timer = setInterval(() => now.set(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  const view = (): ActivityView => activityViewOf(props.chip())
  return (
    <StatusCapsule
      shared={props.shared}
      id="activity"
      testID="status-chip-activity"
      keepLabel
      icon={() => <ActivityIcon chip={props.chip} />}
      summary={() => <ActivitySummary chip={props.chip} />}
      measure={() => activitySummaryPlain(view())}
      hint={() => view().hint}
      popup={(close) => (
        <ActivityCard
          chip={props.chip}
          now={now}
          onOpenSubagent={props.onOpenSubagent}
          onCancelBackgroundTask={props.onCancelBackgroundTask}
          onCancelSubagent={props.onCancelSubagent}
          close={close}
        />
      )}
    />
  )
}

function ActivityIcon(props: { readonly chip: () => ActivityChip }) {
  const avatars = (): readonly ActivityAvatarView[] => activityAvatarsOf(props.chip())
  const fallback = () => avatars().length === 0
  return (
    <If when={fallback()} else={<AvatarStack avatars={avatars} />}>
      <ActivityFallbackIcon chip={props.chip} />
    </If>
  )
}

function AvatarStack(props: { readonly avatars: () => readonly ActivityAvatarView[] }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Each of={props.avatars()} key={(avatar) => avatar.key}>
        {(avatar, index) => (
          <View
            style={{
              width: SUBAGENT_AVATAR_SIZE,
              height: SUBAGENT_AVATAR_SIZE,
              marginLeft: index() === 0 ? 0 : -SUBAGENT_AVATAR_OVERLAP,
              zIndex: index() + 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <AgentFace
              name={avatar().name}
              color={avatar().color}
              status={avatar().status}
              idle={avatar().idle}
              result={avatar().result === 'completed' ? 'completed' : undefined}
              outlineColor={token('input-surface')}
              size={SUBAGENT_AVATAR_SIZE}
            />
          </View>
        )}
      </Each>
    </View>
  )
}

function ActivityFallbackIcon(props: { readonly chip: () => ActivityChip }) {
  const completedBadge = (): boolean => {
    const chip = props.chip()
    const totalEnded = chip.endedAgents.length + chip.endedTasks.length
    const running = chip.runningAgents.length + chip.runningTasks.length
    return running === 0 && totalEnded > 0 && activityViewOf(chip).fallbackResult === 'completed'
  }
  return (
    <View style={{ position: 'relative', width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="MonitorActivity" size={16} color={token('cp-timeline-body-ink')} />
      {completedBadge() ? (
        <View
          style={{
            position: 'absolute',
            left: -2,
            bottom: -2,
            width: 10,
            height: 10,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: token('input-surface'),
            backgroundColor: token('success'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="Check" size={7} color={token('success-foreground')} />
        </View>
      ) : null}
    </View>
  )
}

function activityLabelStyle(): {
  fontSize: number
  lineHeight: number
  numberOfLines: number
  color: string
} {
  return { fontSize: 14, lineHeight: 14 * 1.625, numberOfLines: 1, color: token('cp-timeline-body-ink') }
}

function activityCountStyle(): {
  fontSize: number
  lineHeight: number
  numberOfLines: number
  color: string
  fontVariant: 'tabular-nums'
} {
  return {
    fontSize: 12,
    lineHeight: 14 * 1.625,
    numberOfLines: 1,
    color: token('cp-ink-subtle'),
    fontVariant: 'tabular-nums',
  }
}

function activityDotStyle(): {
  fontSize: number
  lineHeight: number
  numberOfLines: number
  color: string
} {
  return { fontSize: 14, lineHeight: 14 * 1.625, numberOfLines: 1, color: token('cp-placeholder') }
}

function ActivitySummary(props: { readonly chip: () => ActivityChip }) {
  const view = (): ActivityView => activityViewOf(props.chip())
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text style={activityLabelStyle()}>{view().label}</Text>
      <Each of={view().statuses} key={(item) => item.state}>
        {(item) => <ActivityStatusPart item={item} />}
      </Each>
    </View>
  )
}

function ActivityStatusPart(props: { readonly item: () => ActivityStatusItem }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {props.item().state === 'failed' ? (
        <>
          <Text style={activityDotStyle()}>·</Text>
          <Icon name="CircleAlert" size={12} color={token('destructive')} />
        </>
      ) : null}
      <Text style={activityCountStyle()}>{String(props.item().count)}</Text>
    </View>
  )
}

function ActivityCard(props: {
  readonly chip: () => ActivityChip
  readonly now: () => number
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
  readonly onCancelSubagent?: StatusBarProps['onCancelSubagent']
  readonly close: () => void
}) {
  const running = (): readonly RunningActivityItem[] => runningActivitiesOf(props.chip())
  const ended = (): readonly EndedActivityItem[] => endedActivitiesOf(props.chip())
  return (
    <View testID="activity-card" style={{ width: '100%', minWidth: 0 }}>
      <Each of={running()} key={(item) => item.key}>
        {(item) => (
          <RunningActivityRow
            item={item}
            now={props.now}
            onOpenSubagent={props.onOpenSubagent}
            onCancelBackgroundTask={props.onCancelBackgroundTask}
            onCancelSubagent={props.onCancelSubagent}
            close={props.close}
          />
        )}
      </Each>
      <Each of={ended()} key={(item) => item.key}>
        {(item) => <EndedActivityRow item={item} onOpenSubagent={props.onOpenSubagent} close={props.close} />}
      </Each>
    </View>
  )
}

function activityRowStyle(): {
  position: 'relative'
  minWidth: number
  flexDirection: 'row'
  alignItems: 'flex-start'
  gap: number
  padding: number
  borderRadius: number
} {
  return {
    position: 'relative',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 8,
    borderRadius: 8,
  }
}

function activityIconColumnStyle(): {
  height: number
  marginTop: number
  flexShrink: number
  alignItems: 'center'
} {
  return { height: 16, marginTop: 2, flexShrink: 0, alignItems: 'center' }
}

function activityBodyStyle(): {
  flex: number
  minWidth: number
  gap: number
} {
  return { flex: 1, minWidth: 0, gap: 6 }
}

function activityTitleStyle(): {
  fontSize: number
  lineHeight: number
  numberOfLines: number
  color: string
} {
  return { fontSize: 14, lineHeight: 20, numberOfLines: 2, color: token('cp-timeline-body-ink') }
}

function activityMetaStyle(): {
  minWidth: number
  flexDirection: 'row'
  alignItems: 'center'
  flexWrap: 'wrap'
  columnGap: number
  rowGap: number
} {
  return {
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 4,
  }
}

function activityMetaTextStyle(): {
  flexShrink: number
  fontSize: number
  lineHeight: number
  fontVariant: 'tabular-nums'
  color: string
} {
  return {
    flexShrink: 0,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: 'tabular-nums',
    color: token('cp-ink-subtle'),
  }
}

function RunningActivityRow(props: {
  readonly item: () => RunningActivityItem
  readonly now: () => number
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
  readonly onCancelSubagent?: StatusBarProps['onCancelSubagent']
  readonly close: () => void
}) {
  const task = () => props.item() as Extract<RunningActivityItem, { kind: 'task' }>
  const agent = () => props.item() as Extract<RunningActivityItem, { kind: 'agent' }>
  return (
    <>
      <If when={props.item().kind === 'task'}>
        <RunningTaskRow item={task} now={props.now} onCancelBackgroundTask={props.onCancelBackgroundTask} />
      </If>
      <If when={props.item().kind === 'agent'}>
        <RunningAgentRow
          item={agent}
          now={props.now}
          onOpenSubagent={props.onOpenSubagent}
          onCancelSubagent={props.onCancelSubagent}
          close={props.close}
        />
      </If>
    </>
  )
}

function RunningTaskRow(props: {
  readonly item: () => Extract<RunningActivityItem, { kind: 'task' }>
  readonly now: () => number
  readonly onCancelBackgroundTask?: StatusBarProps['onCancelBackgroundTask']
}) {
  const task = (): BackgroundTaskView => props.item().task
  const elapsed = (): string | null => {
    const startedAt = task().startedAt
    return startedAt === undefined ? null : formatRunningElapsed(props.now() - startedAt)
  }
  const cancel = (): void => {
    const result = props.onCancelBackgroundTask?.(task().taskId)
    if (result !== undefined) void result.catch(() => undefined)
  }
  return (
    <View style={activityRowStyle()} hoverStyle={{ backgroundColor: token('cp-hover') }}>
      <View style={activityIconColumnStyle()}>
        <Icon name="SquareTerminal" size={16} color={token('cp-ink-subtle')} />
      </View>
      <View style={activityBodyStyle()}>
        <Text style={activityTitleStyle()}>{task().description}</Text>
        <View style={activityMetaStyle()}>
          {elapsed() === null ? null : <Text style={activityMetaTextStyle()}>{elapsed() ?? ''}</Text>}
          {props.onCancelBackgroundTask === undefined ? null : (
            <StopActivityButton
              testID={`activity-stop-${task().taskId}`}
              accessibilityLabel="停止运行中的后台任务"
              onPress={cancel}
            />
          )}
        </View>
      </View>
    </View>
  )
}

function StopActivityButton(props: {
  readonly testID: string
  readonly accessibilityLabel: string
  readonly disabled?: boolean
  readonly onPress: () => void
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled === true }}
      focusable={props.disabled !== true}
      onPress={() => {
        if (props.disabled === true) return
        props.onPress()
      }}
      hoverStyle={props.disabled === true ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        marginLeft: 'auto',
        height: 24,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 6,
        borderRadius: token('radius-sm'),
        opacity: props.disabled === true ? 0.5 : 1,
      }}
    >
      <Icon name="CircleStop" size={12} color={token('cp-timeline-body-ink')} />
      <Text style={{ fontSize: 14, lineHeight: 14, color: token('cp-timeline-body-ink') }}>停止</Text>
    </Pressable>
  )
}

function RunningAgentRow(props: {
  readonly item: () => Extract<RunningActivityItem, { kind: 'agent' }>
  readonly now: () => number
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly onCancelSubagent?: StatusBarProps['onCancelSubagent']
  readonly close: () => void
}) {
  const agent = (): AgentRow => props.item().agent
  const pending = signal(false)
  let alive = true
  effect(() => () => {
    alive = false
  })
  const openable = (): boolean => agent().agentId !== undefined && props.onOpenSubagent !== undefined
  const open = (): void => {
    const current = agent()
    if (current.agentId === undefined || props.onOpenSubagent === undefined) return
    props.close()
    props.onOpenSubagent({ agentId: current.agentId, title: current.title, type: current.type ?? '' })
  }
  const stoppable = (): boolean => agent().agentId !== undefined && props.onCancelSubagent !== undefined
  const stop = (): void => {
    const agentId = agent().agentId
    if (agentId === undefined || props.onCancelSubagent === undefined || pending()) return
    pending.set(true)
    void props
      .onCancelSubagent(agentId)
      .catch(() => false)
      .finally(() => {
        if (alive) pending.set(false)
      })
  }
  const elapsed = (): string => {
    const startedAt = props.item().startedAt
    return formatRunningElapsed(startedAt === undefined ? 0 : props.now() - startedAt)
  }
  return (
    <View style={activityRowStyle()} hoverStyle={{ backgroundColor: token('cp-hover') }}>
      {openable() ? (
        <Pressable
          accessibilityLabel={`打开子智能体 ${agent().title}`}
          onPress={open}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            borderRadius: 8,
          }}
        />
      ) : null}
      <View style={[activityIconColumnStyle(), { pointerEvents: 'none' }]}>
        <AgentFace
          name={agent().type ?? agent().title}
          color={agentFaceColor(agent().type)}
          status="running"
          size={16}
        />
      </View>
      <View style={[activityBodyStyle(), { pointerEvents: 'none' }]}>
        <Text style={activityTitleStyle()}>{agent().title}</Text>
        <View style={activityMetaStyle()}>
          <Text style={activityMetaTextStyle()}>{elapsed()}</Text>
          {stoppable() ? (
            <View style={{ marginLeft: 'auto', pointerEvents: 'auto', zIndex: 2 }}>
              <StopActivityButton
                testID={`activity-stop-agent-${agent().agentId ?? ''}`}
                accessibilityLabel="停止运行中的智能体"
                disabled={pending()}
                onPress={stop}
              />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  )
}

function EndedActivityRow(props: {
  readonly item: () => EndedActivityItem
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly close: () => void
}) {
  const agent = () => props.item() as Extract<EndedActivityItem, { kind: 'agent' }>
  const task = () => props.item() as Extract<EndedActivityItem, { kind: 'task' }>
  return (
    <>
      <If when={props.item().kind === 'agent'}>
        <EndedAgentRow item={agent} onOpenSubagent={props.onOpenSubagent} close={props.close} />
      </If>
      <If when={props.item().kind === 'task'}>
        <EndedTaskRow item={task} />
      </If>
    </>
  )
}

function activityDuration(item: EndedActivityItem): string | null {
  const startedAt = item.startedAt
  const endedAt = item.endedAt
  if (startedAt === undefined || endedAt === undefined || endedAt < startedAt) return null
  return formatDuration(Math.max(0, Math.floor((endedAt - startedAt) / 1000)))
}

function EndedActivityMeta(props: { readonly item: () => EndedActivityItem }) {
  const duration = (): string | null => activityDuration(props.item())
  return (
    <View style={activityMetaStyle()}>
      <Text style={activityMetaTextStyle()}>{ACTIVITY_RESULT_LABEL[props.item().result]}</Text>
      {duration() === null ? null : <Text style={activityMetaTextStyle()}>{duration() ?? ''}</Text>}
    </View>
  )
}

function EndedAgentRow(props: {
  readonly item: () => Extract<EndedActivityItem, { kind: 'agent' }>
  readonly onOpenSubagent?: StatusBarProps['onOpenSubagent']
  readonly close: () => void
}) {
  const agent = (): AgentRow => props.item().agent
  const result = (): ActivityResult => props.item().result
  const openable = (): boolean => agent().agentId !== undefined && props.onOpenSubagent !== undefined
  const open = (): void => {
    const current = agent()
    if (current.agentId === undefined || props.onOpenSubagent === undefined) return
    props.close()
    props.onOpenSubagent({ agentId: current.agentId, title: current.title, type: current.type ?? '' })
  }
  const status = (): 'done' | 'failed' | undefined =>
    result() === 'completed' ? 'done' : result() === 'failed' ? 'failed' : undefined
  const content = () => (
    <>
      <View style={activityIconColumnStyle()}>
        <AgentFace
          name={agent().type ?? agent().title}
          color={agentFaceColor(agent().type)}
          status={status()}
          idle={result() === 'stopped'}
          result={result()}
          size={16}
        />
      </View>
      <View style={activityBodyStyle()}>
        <Text style={activityTitleStyle()}>{agent().title}</Text>
        <EndedActivityMeta item={props.item} />
      </View>
    </>
  )
  return (
    <If
      when={openable()}
      else={
        <View style={activityRowStyle()} hoverStyle={{ backgroundColor: token('cp-hover') }}>
          {content()}
        </View>
      }
    >
      <Pressable
        accessibilityLabel={`打开子智能体 ${agent().title}`}
        onPress={open}
        hoverStyle={{ backgroundColor: token('cp-hover') }}
        style={activityRowStyle()}
      >
        {content()}
      </Pressable>
    </If>
  )
}

function EndedTaskRow(props: { readonly item: () => Extract<EndedActivityItem, { kind: 'task' }> }) {
  const task = (): BackgroundTaskView => props.item().task
  const summary = (): string | null => {
    const value = task().resultSummary?.trim() ?? ''
    return value === '' || value === task().description.trim() ? null : value
  }
  return (
    <View style={activityRowStyle()} hoverStyle={{ backgroundColor: token('cp-hover') }}>
      <View style={activityIconColumnStyle()}>
        <Icon name="SquareTerminal" size={16} color={token('cp-ink-subtle')} />
      </View>
      <View style={activityBodyStyle()}>
        <Text style={activityTitleStyle()}>{task().description}</Text>
        {summary() === null ? null : (
          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              numberOfLines: 2,
              color: token('cp-ink-subtle'),
            }}
          >
            {summary() ?? ''}
          </Text>
        )}
        <EndedActivityMeta item={props.item} />
      </View>
    </View>
  )
}

function agentFaceColor(type: string | undefined): string {
  return type === undefined ? token('cp-ink-subtle') : agentColor(type)
}

function formatDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${String(hours)}小时`)
  if (minutes > 0) parts.push(`${String(minutes)}分`)
  if (rest > 0 || parts.length === 0) parts.push(`${String(rest)}秒`)
  return parts.join(' ')
}

function formatRunningElapsed(elapsedMs: number): string {
  const total = Math.max(1, Math.floor(elapsedMs / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes > 0) return `已运行 ${String(minutes)} 分 ${String(seconds)} 秒`
  return `已运行 ${String(total)} 秒`
}

export function formatSpan(elapsedMs: number): string {
  return formatDuration(Math.max(1, Math.floor(elapsedMs / 1000)))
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
  const openFile = (path: string): void => {
    props.close()
    props.onOpenReviewFile?.(path)
  }
  const openReview = (): void => {
    props.close()
    props.onOpenReview?.()
  }
  return (
    <View testID="git-card" style={{ width: '100%', minWidth: 0, flexDirection: 'column' }}>
      {files().length === 0 ? null : (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 4,
              paddingLeft: 8,
              paddingRight: 4,
              paddingTop: 4,
              paddingBottom: 4,
            }}
          >
            <Text
              style={{
                flexShrink: 1,
                minWidth: 0,
                fontSize: 12,
                lineHeight: 16,
                numberOfLines: 1,
                color: token('cp-ink-subtle'),
              }}
            >
              最近一次文件修改
            </Text>
            <Pressable
              testID="git-card-open-review"
              accessibilityLabel="查看全部变更"
              hoverStyle={{ backgroundColor: token('cp-hover') }}
              onPress={openReview}
              style={{
                height: 24,
                flexShrink: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingLeft: 8,
                paddingRight: 4,
                borderRadius: token('radius-sm'),
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('cp-timeline-body-ink') }}>查看全部变更</Text>
              <Icon name="ChevronRight" size={16} color={token('cp-ink-subtle')} />
            </Pressable>
          </View>
          <GitFileList
            files={files}
            openable={props.onOpenReviewFile !== undefined}
            onOpen={(path) => openFile(path)}
          />
          <View style={{ height: hairline(), marginTop: 8, backgroundColor: token('menu-border') }} />
        </>
      )}
      <View style={{ gap: 2, paddingTop: 8, paddingBottom: 0 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 8,
            paddingTop: 4,
            paddingBottom: 4,
            paddingHorizontal: 8,
          }}
        >
          <View style={{ width: 16, height: 16, marginTop: 2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="FolderGit2" size={16} color={token('cp-ink-subtle')} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, lineHeight: 19.6, color: token('cp-ink') }}>
              Git · {props.workspaceName?.() ?? '工作区'}
            </Text>
            {props.workspacePath?.() === undefined || props.workspacePath?.() === null ? null : (
              <Text style={{ fontSize: 12, lineHeight: 16.8, numberOfLines: 1, color: token('cp-ink-subtle') }}>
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
            height: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
          }}
        >
          <Icon name="FileDiff" size={16} color={token('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, color: token('cp-ink') }}>待同步</Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
            <SyncStat status={status} />
          </View>
        </View>

        <Pressable
          testID="git-card-commit-push"
          accessibilityLabel="提交并推送"
          onPress={() => props.onCommitView()}
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{
            height: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
            borderRadius: token('radius-sm'),
          }}
        >
          <Icon name="Upload" size={16} color={token('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, color: token('cp-ink') }}>提交并推送</Text>
        </Pressable>
      </View>
    </View>
  )
}

function scrollMaskStyle(offsetY: number, viewportHeight: number, contentHeight: number): string | undefined {
  if (contentHeight <= viewportHeight + 1) return undefined
  const hasTop = offsetY > 1
  const hasBottom = offsetY + viewportHeight < contentHeight - 1
  if (hasTop && hasBottom)
    return 'linear-gradient(to bottom, transparent 0, black 24px, black calc(100% - 24px), transparent 100%)'
  if (hasTop) return 'linear-gradient(to bottom, transparent 0, black 24px, black 100%)'
  if (hasBottom) return 'linear-gradient(to bottom, black 0, black calc(100% - 24px), transparent 100%)'
  return undefined
}

function GitFileList(props: {
  readonly files: () => readonly StatusGitFile[]
  readonly openable: boolean
  readonly onOpen: (path: string) => void
}) {
  const offsetY = signal(0)
  const viewportHeight = signal(0)
  const contentHeight = signal(0)
  const mask = (): string | undefined => scrollMaskStyle(offsetY(), viewportHeight(), contentHeight())
  return (
    <Scroll
      onLayout={(event) => viewportHeight.set(event.bounds.size.height)}
      onScroll={(event) => {
        offsetY.set(event.offset.y)
        viewportHeight.set(event.size.height)
        contentHeight.set(event.contentSize.height)
      }}
      style={{
        maxHeight: 256,
        marginHorizontal: -8,
        ...(mask() === undefined ? {} : { maskImage: mask() }),
      }}
    >
      <View onLayout={(event) => contentHeight.set(event.bounds.size.height)} style={{ gap: 1, paddingHorizontal: 8 }}>
        <Each of={props.files()} key={(file) => file.path}>
          {(file) => <GitFileRow file={file} openable={props.openable} onOpen={() => props.onOpen(file().path)} />}
        </Each>
      </View>
    </Scroll>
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
    <Pressable
      disabled={!props.openable}
      accessibilityLabel={props.openable ? `打开 ${path()} 的改动` : undefined}
      onPress={props.onOpen}
      hoverStyle={props.openable ? { backgroundColor: token('cp-hover') } : undefined}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: token('radius-sm'),
      }}
    >
      <FileTypeMark name={path()} size={16} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontSize: 14,
            lineHeight: 19.6,
            numberOfLines: 1,
            color: token('cp-timeline-body-ink'),
          }}
        >
          {name()}
        </Text>
        {directory() === '' ? null : (
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: 14,
              lineHeight: 19.6,
              numberOfLines: 1,
              color: token('cp-placeholder'),
            }}
          >
            {directory()}
          </Text>
        )}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', gap: 4 }}>
        <Text style={addedStyle(12)}>+{props.file().added}</Text>
        <Text style={removedStyle(12)}>−{props.file().removed}</Text>
      </View>
    </Pressable>
  )
}

function SyncStat(props: { readonly status: () => StatusGitStatus | undefined }) {
  const stat = () => props.status()?.upstreamStat ?? null
  const upstream = () => props.status()?.upstream ?? null
  if (props.status() === undefined) return null
  return stat() === null ? (
    <Text style={{ fontSize: 12, lineHeight: 16.8, color: token('cp-placeholder') }}>
      {upstream() === null ? '未设置上游' : '没有可比较的提交'}
    </Text>
  ) : (
    <>
      <Text style={addedStyle(12)}>+{grouped(stat()?.added ?? 0)}</Text>
      <Text style={removedStyle(12)}>−{grouped(stat()?.removed ?? 0)}</Text>
    </>
  )
}

function grouped(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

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
        <Pressable
          testID="git-card-branch"
          accessibilityLabel="切换分支"
          hoverStyle={interactive ? { backgroundColor: token('cp-hover') } : undefined}
          style={{
            width: '100%',
            height: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
            borderRadius: token('radius-sm'),
          }}
        >
          <Icon name="GitBranch" size={16} color={token('cp-ink-subtle')} />
          <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 19.6, numberOfLines: 1, color: token('cp-ink') }}>
            {label()}
          </Text>
          {interactive ? <Icon name="ChevronDown" size={14} color={token('cp-ink-subtle')} /> : null}
        </Pressable>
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
          borderBottomColor: token('cp-picker-rule'),
        }}
      >
        <Icon name="Search" color={token('cp-ink-subtle')} />
        <TextField
          variant="bare"
          testID="git-card-branch-search"
          accessibilityLabel="搜索或新建分支"
          placeholder="搜索或新建分支…"
          value={props.query()}
          onChange={(value) => props.query.set(value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: token('cp-ink'),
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
                <Icon name="GitBranch" color={token('cp-ink-muted')} />
                <Text
                  style={{
                    flexShrink: 1,
                    fontSize: 13,
                    lineHeight: 19.5,
                    numberOfLines: 1,
                    color: token('foreground'),
                  }}
                >
                  {name()}
                </Text>
                <View style={{ flex: 1 }} />
                {name() === props.current() ? <Icon name="Check" color={token('foreground')} /> : null}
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
                color: token('cp-ink-subtle'),
              }}
            >
              没有匹配的分支。
            </Text>
          ) : null}
        </View>
      </Scroll>
      <View style={{ height: hairline(), marginTop: 4, marginBottom: 6, backgroundColor: token('menu-border') }} />
      <AppMenuItem
        testID="git-branch-create"
        disabled={!props.creatable() || props.busy()}
        onSelect={() => props.onCreate(props.draft())}
      >
        <Icon name="Plus" color={token('cp-ink-muted')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>
          {props.creatable() ? `创建并检出「${props.draft()}」` : '创建并检出新分支…'}
        </Text>
      </AppMenuItem>
    </>
  )
}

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
      style={{
        width: '100%',
        minWidth: 0,
        flexDirection: 'column',
        paddingTop: 6,
        paddingBottom: 4,
        paddingHorizontal: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
          <Icon name="GitBranch" size={16} color={token('cp-ink-subtle')} />
          <Text style={{ fontSize: 14, lineHeight: 19.6, numberOfLines: 1, color: token('cp-ink') }}>
            {status()?.branch ?? '分离 HEAD'}
          </Text>
          <Icon name="ChevronDown" size={14} color={token('cp-ink-subtle')} />
        </View>
        <View style={{ flexShrink: 0, flexDirection: 'row', gap: 8 }}>
          <Text style={addedStyle(13)}>+{grouped(status()?.added ?? 0)}</Text>
          <Text style={removedStyle(13)}>-{grouped(status()?.removed ?? 0)}</Text>
        </View>
      </View>

      <View style={{ position: 'relative', marginTop: 6, marginBottom: 2 }}>
        <TextField
          variant="bare"
          testID="git-commit-message"
          accessibilityLabel="提交信息"
          multiline
          value={draft()}
          placeholder="提交信息（留空将自动生成）"
          onChange={(value) => draft.set(value)}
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
            color: token('cp-ink'),
            placeholderColor: token('cp-placeholder'),
            caretColor: token('cp-ink'),
          }}
        />
        <Pressable
          testID="git-commit-suggest"
          accessibilityLabel="自动生成提交信息"
          onPress={() => draft.set(`更新 ${files().length} 个文件`)}
          hoverStyle={{ backgroundColor: token('menu-hover') }}
          style={{
            position: 'absolute',
            top: 6,
            right: 0,
            width: 24,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 999,
          }}
        >
          <Icon name="Sparkles" size={16} color={token('cp-ink-subtle')} />
        </Pressable>
      </View>

      <Pressable
        testID="git-commit-stage-all"
        accessibilityLabel="包含未暂存的更改"
        accessibilityState={{ checked: stageAll() }}
        onPress={() => stageAll.set(!stageAll())}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingTop: 8,
          paddingBottom: 8,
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
            borderColor: stageAll() ? token('cp-ink') : `color-mix(in srgb, ${token('cp-ink')} 30%, transparent)`,
            borderRadius: 999,
            backgroundColor: stageAll() ? token('cp-ink') : 'transparent',
          }}
        >
          {stageAll() ? <Icon name="Check" size={11} color={token('cp-ground')} /> : null}
        </View>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18.2, color: token('cp-ink') }}>
          包含未暂存的更改
        </Text>
        <Text
          style={{
            flexShrink: 0,
            fontSize: 13,
            lineHeight: 18.2,
            fontVariant: 'tabular-nums',
            color: token('cp-ink-subtle'),
          }}
        >
          {files().length} 个文件
        </Text>
      </Pressable>

      <View style={{ height: hairline(), marginTop: 4, marginBottom: 8, backgroundColor: token('menu-border') }} />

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
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onPress()
      }}
      hoverStyle={props.disabled ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        boxSizing: 'border-box',
        minHeight: 36,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 4,
        paddingBottom: 4,
        paddingHorizontal: 8,
        borderRadius: 8,
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <Icon name={props.icon} size={16} color={token('cp-ink-subtle')} />
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 19.6, color: token('cp-ink') }}>{props.label}</Text>
      {props.kbd === undefined ? null : (
        <Text style={{ fontSize: 11, lineHeight: 14, color: token('cp-ink-subtle') }}>{props.kbd}</Text>
      )}
    </Pressable>
  )
}
