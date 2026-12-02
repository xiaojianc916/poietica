import { AgentFace, agentColor, useSecond } from '@poietica/conversation-kit/primitives'
import type { BackgroundTaskItem, BackgroundTaskStatus, TodoItem } from '@poietica/conversation-kit/timeline'
import {
  FileTypeMark,
  GitBranchPicker,
  type GitBranchPickerProps,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@poietica/design-system'
import { fileNameOf } from '@poietica/design-system/prose'
import { useWorkspacesView, WorkspacesUiToken } from '@poietica/feature-workspaces/ui-api'
import { CommandsToken, useService } from '@poietica/ui-kernel'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Circle,
  FileDiff,
  FolderGit2,
  GitBranch,
  ListChecks,
  Square,
  SquareTerminal,
  Upload,
} from 'lucide-react'
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import {
  useWorkspaceGitFacts,
  type WorkspaceGitFacts,
  type WorkspaceGitFile,
  type WorkspaceGitStatus,
} from '../../ui-api'
import {
  delegateCallsOf,
  faceStatusOf,
  useAgentControls,
  useAssistantBackgroundTasks,
  useAssistantSubagents,
  useAssistantTimeline,
  useAssistantTodos,
  useOptionalDelegateChannel,
} from '../timeline'
import { type AgentRow, agentRows } from './agent-rows'
import './conversation-status-bar.css'
import { type StatusChip, statusChipsOf } from './status-chips'

/*
 * 输入框上沿的状态胶囊（ZCode 的同一套壳）：收在输入卡正上方、水平居中，不再占对话右上角。
 * 每枚胶囊点开一张贴着它上沿的卡 —— Git 的文件账与仓库行、待办清单、运行中/已结束的子代理，
 * 行上的动作（打开 diff、切换分支、提交推送、停止后台任务）都留在卡里。
 */

const AGENT_STATUS_LABEL: Record<BackgroundTaskStatus, string> = {
  completed: '完成',
  failed: '失败',
  killed: '停止',
  lost: '中断',
  running: '运行中',
  timed_out: '超时',
}

export function ConversationStatusBar({
  threadId,
  workspaceId,
}: {
  readonly threadId: string
  readonly workspaceId: string | undefined
}) {
  const todos = useAssistantTodos(threadId)
  const backgroundTasks = useAssistantBackgroundTasks(threadId)
  const subagents = useAssistantSubagents(threadId)
  const timeline = useAssistantTimeline(threadId)
  const agents = useMemo(() => agentRows(subagents, delegateCallsOf(timeline)), [subagents, timeline])
  /* Git 那一格的事实从 Context 读，与右侧审查面板同一份快照；conversation 不认识 review。 */
  const git = useWorkspaceGitFacts()
  const commands = useService(CommandsToken)

  const ended = useMemo<readonly AgentRow[]>(
    () => [...agents.ended].sort((left, right) => right.startedAt - left.startedAt),
    [agents.ended],
  )
  const chips = statusChipsOf({
    git: git?.status,
    todos,
    runningAgents: agents.running,
    endedAgents: ended,
    backgroundTasks,
  })

  /* 审查面由 review 贡献，跨功能只经命令协作；命令失败由 CommandService 自己记账。 */
  const openReview = useCallback(() => {
    void commands.execute('review.openChanges').catch(() => undefined)
  }, [commands])

  if (chips.length === 0) {
    return null
  }

  return (
    <div className="conversation-status-bar">
      {chips.map((chip) => {
        switch (chip.kind) {
          case 'git':
            return git === null ? null : (
              <GitStatusChip
                chip={chip}
                commitPanel={git.commitPanel}
                files={git.files}
                key="git"
                onOpenReview={openReview}
                openFile={git.openFile}
                picker={git.picker}
                status={git.status}
                workspaceId={workspaceId}
              />
            )
          case 'todos':
            return <TodoStatusChip chip={chip} key="todos" todos={todos} />
          case 'running':
            return <RunningStatusChip chip={chip} key="running" threadId={threadId} />
          case 'ended':
            return <EndedStatusChip agents={chip.agents} key="ended" />
          default:
            return null
        }
      })}
    </div>
  )
}

/*
 * 胶囊与卡的共同外壳：触发器就是胶囊本身；卡传送到 body，挂上 data-assistant-skin 才拿得到
 * --cp-* 字阶与墨色。children 收到 close，动作办完就收起卡。
 */
function StatusChipPopover({
  ariaLabel,
  children,
  trigger,
}: {
  readonly ariaLabel: string
  readonly children: (close: () => void) => ReactNode
  readonly trigger: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => {
    setOpen(false)
  }, [])

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger aria-label={ariaLabel} className="conversation-status-bar__chip" type="button">
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        className="ds-menu-card conversation-status-card w-[23rem] max-w-[calc(100vw-2rem)] rounded-xl p-0"
        data-assistant-skin
        side="top"
        sideOffset={8}
      >
        {children(close)}
      </PopoverContent>
    </Popover>
  )
}

function GitStatusChip({
  chip,
  commitPanel,
  files,
  onOpenReview,
  openFile,
  picker,
  status,
  workspaceId,
}: {
  readonly chip: Extract<StatusChip, { kind: 'git' }>
  readonly commitPanel: WorkspaceGitFacts['commitPanel']
  readonly files: readonly WorkspaceGitFile[]
  readonly onOpenReview: () => void
  readonly openFile: ((path: string) => void) | undefined
  readonly picker: GitBranchPickerProps | undefined
  readonly status: WorkspaceGitStatus
  readonly workspaceId: string | undefined
}) {
  const label = chip.files > 0 ? `${chip.files} 个文件变更` : '文件变更'

  return (
    <StatusChipPopover
      ariaLabel={`${label}，新增 ${chip.added} 行，删除 ${chip.removed} 行`}
      trigger={
        <>
          <FileDiff aria-hidden />
          <span className="conversation-status-bar__label">{label}</span>
          <span className="conversation-status-bar__added">+{chip.added}</span>
          <span className="conversation-status-bar__removed">-{chip.removed}</span>
        </>
      }
    >
      {(close) => (
        <GitCard
          commitPanel={commitPanel}
          files={files}
          onClose={close}
          onOpenReview={() => {
            close()
            onOpenReview()
          }}
          openFile={openFile}
          picker={picker}
          status={status}
          workspaceId={workspaceId}
        />
      )}
    </StatusChipPopover>
  )
}

function GitCard({
  commitPanel,
  files,
  onClose,
  onOpenReview,
  openFile,
  picker,
  status,
  workspaceId,
}: {
  readonly commitPanel: WorkspaceGitFacts['commitPanel']
  readonly files: readonly WorkspaceGitFile[]
  readonly onClose: () => void
  readonly onOpenReview: () => void
  readonly openFile: ((path: string) => void) | undefined
  readonly picker: GitBranchPickerProps | undefined
  readonly status: WorkspaceGitStatus
  readonly workspaceId: string | undefined
}) {
  const workspacesUi = useService(WorkspacesUiToken)
  const workspaces = useWorkspacesView(workspacesUi)
  const workspace = workspaces.items.find((item) => item.id === workspaceId)
  const [view, setView] = useState<'changes' | 'commit'>('changes')
  const CommitPanel = commitPanel

  if (view === 'commit' && CommitPanel !== undefined) {
    return <CommitPanel onDone={onClose} />
  }

  const openDiff = (path: string): void => {
    if (openFile === undefined) return
    onClose()
    openFile(path)
  }

  return (
    <div className="conversation-status-card__body">
      {files.length === 0 ? null : (
        <>
          <div className="conversation-status-card__header">
            <span>最近一次文件修改</span>
            <button className="conversation-status-card__link" onClick={onOpenReview} type="button">
              查看全部变更
              <ChevronRight aria-hidden />
            </button>
          </div>
          <div className="conversation-status-card__scroll">
            <ul className="conversation-status-card__files">
              {files.map((file) => {
                const cut = file.path.lastIndexOf('/')
                const directory = cut === -1 ? '' : file.path.slice(0, cut)
                const row = (
                  <>
                    <FileTypeMark className="conversation-status-card__file-mark" name={file.path} />
                    <span className="conversation-status-card__file-path">
                      <span className="conversation-status-card__file-name">{fileNameOf(file.path)}</span>
                      {directory === '' ? null : (
                        <span className="conversation-status-card__file-dir">{directory}</span>
                      )}
                    </span>
                    <span className="conversation-status-card__stats">
                      <span className="conversation-status-bar__added">+{file.added}</span>
                      <span className="conversation-status-bar__removed">-{file.removed}</span>
                    </span>
                  </>
                )
                return (
                  <li key={file.path}>
                    {openFile === undefined ? (
                      <div className="conversation-status-card__file">{row}</div>
                    ) : (
                      <button
                        className="conversation-status-card__file"
                        onClick={() => {
                          openDiff(file.path)
                        }}
                        title={`在右窗打开 ${file.path} 的改动`}
                        type="button"
                      >
                        {row}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
          <div className="conversation-status-card__rule" />
        </>
      )}

      <div className="conversation-status-card__git">
        <div className="conversation-status-card__repo">
          <FolderGit2
            aria-hidden
            className="conversation-status-card__row-icon conversation-status-card__row-icon--repo"
          />
          <div className="conversation-status-card__repo-text">
            <span className="conversation-status-card__repo-name">Git · {workspace?.name ?? '工作区'}</span>
            {workspace === undefined ? null : (
              <span className="conversation-status-card__repo-path">{workspace.path}</span>
            )}
          </div>
        </div>

        <div className="conversation-status-card__branch">
          {picker === undefined ? (
            <span className="conversation-status-card__row">
              <GitBranch aria-hidden className="conversation-status-card__row-icon" />
              <span>{status.branch ?? '分离 HEAD'}</span>
            </span>
          ) : (
            <GitBranchPicker {...picker} variant="row" />
          )}
        </div>

        <div className="conversation-status-card__row">
          <FileDiff aria-hidden className="conversation-status-card__row-icon" />
          <span>待同步</span>
          <span className="conversation-status-card__trailing" title="本地分支相对上游的逐行增删">
            {status.upstreamStat === null ? (
              <span className="conversation-status-card__quiet">
                {status.upstream === null ? '未设置上游' : '没有可比较的提交'}
              </span>
            ) : (
              <>
                <span className="conversation-status-bar__added">+{grouped(status.upstreamStat.added)}</span>
                <span className="conversation-status-bar__removed">-{grouped(status.upstreamStat.removed)}</span>
              </>
            )}
          </span>
        </div>

        <button
          className="conversation-status-card__row conversation-status-card__row--action"
          onClick={() => {
            if (commitPanel === undefined) {
              onOpenReview()
              return
            }
            setView('commit')
          }}
          type="button"
        >
          <Upload aria-hidden className="conversation-status-card__row-icon" />
          <span>提交并推送</span>
        </button>
      </div>
    </div>
  )
}

function TodoStatusChip({
  chip,
  todos,
}: {
  readonly chip: Extract<StatusChip, { kind: 'todos' }>
  readonly todos: readonly TodoItem[]
}) {
  const finished = chip.done === chip.total
  const label = finished ? '已完成' : '处理中'

  return (
    <StatusChipPopover
      ariaLabel={`${label} ${chip.done}/${chip.total} 项待办`}
      trigger={
        <>
          <ListChecks aria-hidden />
          <span className="conversation-status-bar__label">
            {label} {chip.done}/{chip.total}
          </span>
        </>
      }
    >
      {() => (
        <ul className="conversation-status-card__todos">
          {todos.map((todo, index) => (
            <li
              className="conversation-status-card__todo"
              data-status={todo.status}
              key={[`todo-${index}`, todo.title].join(':')}
            >
              <span aria-hidden className="conversation-status-card__todo-glyph">
                {todo.status === 'done' ? (
                  <CheckCircle2 />
                ) : todo.status === 'in_progress' ? (
                  <ArrowRight />
                ) : (
                  <Circle />
                )}
              </span>
              <span className="conversation-status-card__todo-text">{todo.title}</span>
            </li>
          ))}
        </ul>
      )}
    </StatusChipPopover>
  )
}

function RunningStatusChip({
  chip,
  threadId,
}: {
  readonly chip: Extract<StatusChip, { kind: 'running' }>
  readonly threadId: string
}) {
  const openAgent = useOptionalDelegateChannel() ?? undefined
  const agentControls = useAgentControls()
  const now = useSecond(true)

  const stopTask = (taskId: string): void => {
    if (agentControls === null) return
    void agentControls.cancelBackgroundTask(threadId, taskId).catch(() => undefined)
  }

  return (
    <StatusChipPopover
      ariaLabel={`${chip.count} 项任务运行中`}
      trigger={
        <>
          {chip.agents.length > 0 ? <AgentAvatars agents={chip.agents} /> : <Activity aria-hidden />}
          <span className="conversation-status-bar__label">{chip.count} 运行中</span>
        </>
      }
    >
      {(close) => (
        <ul className="conversation-status-card__agents">
          {chip.agents.map((agent) => (
            <AgentCardRow
              agent={agent}
              key={agent.key}
              now={now}
              onOpen={
                openAgent === undefined
                  ? undefined
                  : () => {
                      if (agent.agentId === undefined) return
                      close()
                      openAgent(agent.agentId, agent.title)
                    }
              }
            />
          ))}
          {chip.tasks.map((task) => (
            <BackgroundTaskCardRow
              key={task.taskId}
              now={now}
              onStop={agentControls === null ? undefined : () => stopTask(task.taskId)}
              task={task}
            />
          ))}
        </ul>
      )}
    </StatusChipPopover>
  )
}

function EndedStatusChip({ agents }: { readonly agents: readonly AgentRow[] }) {
  const openAgent = useOptionalDelegateChannel() ?? undefined

  return (
    <StatusChipPopover
      ariaLabel={`${agents.length} 个子代理已结束`}
      trigger={
        <>
          <AgentAvatars agents={agents} />
          <span className="conversation-status-bar__label">已结束</span>
        </>
      }
    >
      {(close) => (
        <ul className="conversation-status-card__agents">
          {agents.map((agent) => (
            <AgentCardRow
              agent={agent}
              key={agent.key}
              onOpen={
                openAgent === undefined
                  ? undefined
                  : () => {
                      if (agent.agentId === undefined) return
                      close()
                      openAgent(agent.agentId, agent.title)
                    }
              }
            />
          ))}
        </ul>
      )}
    </StatusChipPopover>
  )
}

function AgentAvatars({ agents }: { readonly agents: readonly AgentRow[] }) {
  return (
    <span aria-hidden="true" className="conversation-status-bar__avatars">
      {agents.slice(0, 3).map((agent) => (
        <span className="conversation-status-bar__avatar" key={agent.key}>
          <AgentFace
            color={agent.type === undefined ? 'var(--cp-ink-subtle)' : agentColor(agent.type)}
            name={agent.type ?? agent.title}
            status={faceStatusOf(agent.status)}
          />
        </span>
      ))}
    </span>
  )
}

function AgentCardRow({
  agent,
  now,
  onOpen,
}: {
  readonly agent: AgentRow
  readonly now?: number | undefined
  readonly onOpen?: (() => void) | undefined
}) {
  const meta = cardMetaOf(agent, now)

  const body = (
    <>
      <span className="conversation-status-card__agent-face">
        <AgentFace
          color={agent.type === undefined ? 'var(--cp-ink-subtle)' : agentColor(agent.type)}
          name={agent.type ?? agent.title}
          status={faceStatusOf(agent.status)}
        />
      </span>
      <span className="conversation-status-card__agent-body">
        <span className="conversation-status-card__agent-title" title={agent.title}>
          {agent.title}
        </span>
        {agent.type === undefined ? null : (
          <span className="conversation-status-card__agent-subtitle">{agent.type}</span>
        )}
        <span className="conversation-status-card__agent-meta">{meta}</span>
      </span>
    </>
  )

  return (
    <li className="conversation-status-card__agent">
      {onOpen === undefined ? (
        <div className="conversation-status-card__agent-row">{body}</div>
      ) : (
        <button
          className="conversation-status-card__agent-row conversation-status-card__agent-row--action"
          onClick={onOpen}
          type="button"
        >
          {body}
        </button>
      )}
    </li>
  )
}

function BackgroundTaskCardRow({
  now,
  onStop,
  task,
}: {
  readonly now: number
  readonly onStop: (() => void) | undefined
  readonly task: BackgroundTaskItem
}) {
  const elapsed = task.startedAt === undefined ? undefined : now - task.startedAt

  return (
    <li className="conversation-status-card__agent" data-kind="task">
      <div className="conversation-status-card__agent-row">
        <span className="conversation-status-card__agent-face conversation-status-card__agent-face--task">
          <SquareTerminal aria-hidden />
        </span>
        <span className="conversation-status-card__agent-body">
          <span className="conversation-status-card__agent-title" title={task.description}>
            {task.description}
          </span>
          <span className="conversation-status-card__agent-meta">
            {AGENT_STATUS_LABEL[task.status]}
            {elapsed === undefined ? '' : ` ${formatSpan(elapsed)}`}
          </span>
        </span>
        {onStop === undefined ? null : (
          <button
            aria-label={`停止「${task.description}」`}
            className="conversation-status-card__stop"
            onClick={onStop}
            title="停止"
            type="button"
          >
            <Square aria-hidden />
          </button>
        )}
      </div>
    </li>
  )
}

/** 卡里的千位数照 ZCode 的写法加逗号（+1,880 -5,988）；胶囊里保持紧凑不加。 */
function grouped(value: number): string {
  return value.toLocaleString('en-US')
}

/** 终态行报「状态 + 用了多久」；运行中的行从 now 推秒针。 */
function cardMetaOf(agent: AgentRow, now: number | undefined): string {
  if (agent.status === undefined) {
    return now === undefined ? '运行中' : `运行中 ${formatSpan(now - agent.startedAt)}`
  }
  const label = AGENT_STATUS_LABEL[agent.status]
  return agent.endedAt === undefined ? label : `${label} ${formatSpan(agent.endedAt - agent.startedAt)}`
}

/** 时长读法照 ZCode 的「10分 / 9分59秒」：分是最常用的刻度，秒只在不满一分钟或分钟有余数时出现。 */
function formatSpan(elapsedMs: number): string {
  const totalSeconds = Math.max(1, Math.floor(elapsedMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}小时`
  if (minutes === 0) return `${seconds}秒`
  return seconds === 0 ? `${minutes}分` : `${minutes}分${seconds}秒`
}
