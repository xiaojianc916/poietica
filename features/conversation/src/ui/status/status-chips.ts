import type { BackgroundTaskItem, TodoItem } from '@poietica/conversation-kit/timeline'
import type { WorkspaceGitStatus } from '../../ui-api'
import type { AgentRow } from './agent-rows'

/*
 * 输入框上沿那排状态胶囊的事实：每件有内容的事各出一枚，全部为空就整排不挂载。
 *
 * 顺序照 ZCode：先报还剩多少事（待办），再报这一轮改了什么（Git），然后是在跑的资源，最后
 * 把已经结束的子代理收成一枚带脸的头像胶囊 —— 它对应 ZCode 截图里第二枚「已结束」。
 */
export type StatusChip =
  | { readonly kind: 'git'; readonly files: number; readonly added: number; readonly removed: number }
  | { readonly kind: 'todos'; readonly done: number; readonly total: number }
  | {
      readonly kind: 'running'
      readonly agents: readonly AgentRow[]
      readonly tasks: readonly BackgroundTaskItem[]
      readonly count: number
    }
  | { readonly kind: 'ended'; readonly agents: readonly AgentRow[] }

export function statusChipsOf(input: {
  readonly git: WorkspaceGitStatus | undefined
  readonly todos: readonly TodoItem[]
  readonly runningAgents: readonly AgentRow[]
  readonly endedAgents: readonly AgentRow[]
  readonly backgroundTasks: readonly BackgroundTaskItem[]
}): readonly StatusChip[] {
  const chips: StatusChip[] = []

  if (input.todos.length > 0) {
    chips.push({
      kind: 'todos',
      done: input.todos.filter((item) => item.status === 'done').length,
      total: input.todos.length,
    })
  }

  /* 干净仓库不挂 Git 胶囊：与旧面板同一道门，0/0 不是内容。 */
  if (input.git !== undefined && input.git.added + input.git.removed > 0) {
    chips.push({
      kind: 'git',
      files: input.git.dirtyFileCount,
      added: input.git.added,
      removed: input.git.removed,
    })
  }

  const runningTasks = input.backgroundTasks.filter((task) => task.status === 'running')
  const count = input.runningAgents.length + runningTasks.length
  if (count > 0) {
    chips.push({ kind: 'running', agents: input.runningAgents, tasks: runningTasks, count })
  }

  if (input.endedAgents.length > 0) {
    chips.push({ kind: 'ended', agents: input.endedAgents })
  }

  return chips
}
