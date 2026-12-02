import type { BackgroundTaskStatus, SubagentItem, ToolCallTimelineItem } from '@poietica/conversation-kit/timeline'
import { delegateRowsOf } from '../timeline'

/*
 * 子代理行的唯一投影：生命周期帧（detached 子代理的唯一真相）与时间线上的 delegate 调用
 * （重开旧对话时总线上没有任何帧）折成同一形状。状态条只数它们、取三张脸，不画列表。
 */
export interface AgentRow {
  readonly key: string
  readonly title: string
  readonly startedAt: number
  /** 终态行的收尾时刻；只有生命周期帧报过才有（退回 delegate 调用时缺席）。 */
  readonly endedAt?: number
  /** 通道地址：有它这一行才点得开（右坞「子代理」标签）。只有一次没报出子代理的派发调用才缺席。 */
  readonly agentId?: string
  /** 类型名（Scout / General Purpose）：脸的机身色只认它，与时间线那一行同一个 key。 */
  readonly type?: string
  /** 终态行才有：已完成 / 失败 / 已停止 … 画在行尾。 */
  readonly status?: BackgroundTaskStatus
}

/** 一次 task 调用可以派出好几个子代理（channels 一条一个）：按通道拆行；还没报出通道的调用整条算一行。 */
function delegateRows(
  call: ToolCallTimelineItem,
  subagents: readonly SubagentItem[],
  status?: BackgroundTaskStatus,
): AgentRow[] {
  const extra = status === undefined ? {} : { status }
  if (call.channels.length === 0) {
    return [{ key: call.toolCallId, title: call.title, startedAt: call.startedAt, ...extra }]
  }
  /* 类型名与时间线那一行同一份读法：两处画出来的脸才是同一个颜色。 */
  return delegateRowsOf(call, subagents).map((row) => ({
    key: `${call.toolCallId}:${row.agentId}`,
    title: row.description,
    startedAt: call.startedAt,
    agentId: row.agentId,
    type: row.type,
    ...extra,
  }))
}

/** 生命周期那一支没有派发调用在手：从 delegates 里按 agentId 回查类型名。 */
function typeIn(
  calls: { readonly finished: readonly ToolCallTimelineItem[]; readonly running: readonly ToolCallTimelineItem[] },
  agentId: string,
): string | undefined {
  for (const call of [...calls.running, ...calls.finished]) {
    const hit = delegateRowsOf(call, []).find((row) => row.agentId === agentId)
    if (hit !== undefined) return hit.type
  }
  return undefined
}

/* 有总线帧就用总线帧，否则退回 delegate 工具调用：两条都画会在屏幕上把同一个子代理列两遍。 */
export function agentRows(
  subagents: readonly SubagentItem[],
  delegates: {
    readonly finished: readonly ToolCallTimelineItem[]
    readonly running: readonly ToolCallTimelineItem[]
  },
): { readonly ended: readonly AgentRow[]; readonly running: readonly AgentRow[] } {
  if (subagents.length === 0) {
    return {
      ended: delegates.finished.flatMap((call) =>
        delegateRows(call, [], call.status === 'failed' ? 'failed' : 'completed'),
      ),
      running: delegates.running.flatMap((call) => delegateRows(call, [])),
    }
  }

  const running: AgentRow[] = []
  const ended: AgentRow[] = []

  for (const agent of subagents) {
    const type = typeIn(delegates, agent.agentId)
    const row = {
      key: agent.agentId,
      title: agent.description,
      agentId: agent.agentId,
      ...(type === undefined ? {} : { type }),
      /* 启动时刻缺席时用 0：排序稳定；秒针会显示成很大的数，比丢行好。 */
      startedAt: agent.startedAt ?? 0,
      ...(agent.endedAt === undefined ? {} : { endedAt: agent.endedAt }),
    }
    if (agent.status === 'running') {
      running.push(row)
    } else {
      ended.push({ ...row, status: agent.status })
    }
  }

  return { ended, running }
}
