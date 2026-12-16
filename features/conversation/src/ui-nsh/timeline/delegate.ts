import type { SubagentView, ToolRow } from './model'

/*
 * 派发行的三个读数：谁（类型名，取身份色）、做什么（那次派发的描述）、此刻什么状态（决定脸的表情）。
 * 逐字搬自 `ui/timeline/delegate-rows.ts`；入参按 omp 的 task 形状读，不猜字段名。
 */

export type AgentFaceStatus = 'pending' | 'running' | 'done' | 'failed'

export interface DelegateRow {
  readonly agentId: string
  /** 身份色与类型名同一格：这一行是谁。 */
  readonly type: string
  /** 那次派发要它做的事；两处都问不出来时退回通道号，不留空。 */
  readonly description: string
  readonly status: AgentFaceStatus | undefined
}

/** 类型名的印法：连字符换空格，每个词首字母大写（general-purpose → General Purpose）。 */
export function sayAgentType(name: string): string {
  return name
    .split('-')
    .join(' ')
    .split(' ')
    .map((word) => (word === '' ? word : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`))
    .join(' ')
}

/** 生命周期那一栏报的状态 → 脸的表情档。没报过就不给（脸停在等待那一档）。 */
export function faceStatusOf(status: SubagentView['status'] | undefined): AgentFaceStatus | undefined {
  if (status === undefined) return undefined
  if (status === 'running') return 'running'
  if (status === 'completed') return 'done'
  return 'failed'
}

type Bag = Readonly<Record<string, unknown>>

function bag(value: unknown): Bag {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function taskAt(input: Bag, index: number): Bag | undefined {
  const list = input.tasks
  if (!Array.isArray(list)) return undefined
  const found = list[index]
  return typeof found === 'object' && found !== null ? bag(found) : undefined
}

/** 派发入参里这一条的类型名：批次按序号对，平铺那一档只有顶层一个。 */
function typeNameIn(input: Bag, index: number): string | undefined {
  return text(taskAt(input, index)?.agent) ?? text(input.agent)
}

/** 派发入参里这一条的描述：批次只看这一项自己（描述 → 任务正文首行），平铺那一档才读顶层。 */
function describedIn(input: Bag, index: number): string | undefined {
  const mine = taskAt(input, index)
  const said = text(mine === undefined ? (input.description ?? input.task) : (mine.description ?? mine.task))
  if (said === undefined) return undefined
  const cut = said.indexOf('\n')
  return cut === -1 ? said : said.slice(0, cut)
}

/** 一次派发摊成几行：一个子代理一行。描述取引擎报的生命周期（权威），缺席退回入参里模型写的那句。 */
export function delegateRowsOf(row: ToolRow, subagents: readonly SubagentView[]): readonly DelegateRow[] {
  const refs = row.agentRefs ?? []
  const input = bag(row.input)
  /*
   * 还没报出通道的派发（刚派出去，或老会话没有 agentRefs）：整次调用算一行、没有可点开的地址，
   * 仍是同一套画法（脸 + 类型名 + 那句话），不给按钮。
   */
  if (refs.length === 0) {
    return [
      {
        agentId: '',
        type: sayAgentType(typeNameIn(input, 0) ?? 'task'),
        description: describedIn(input, 0) ?? 'task',
        status: undefined,
      },
    ]
  }
  return refs.map((ref, index) => {
    const listed = subagents.find((one) => one.agentId === ref.agentId)
    const status = listed === undefined ? undefined : faceStatusOf(listed.status)
    return {
      agentId: ref.agentId,
      type: sayAgentType(typeNameIn(input, index) ?? ref.agentId),
      description: listed?.description ?? describedIn(input, index) ?? ref.agentId,
      status,
    }
  })
}

/** 一次调用是不是派发：有 agentRefs，或工具名就是派发那一对（老帧没带 agentRefs 时仍按派发行画）。 */
export function isDelegateCall(row: ToolRow): boolean {
  return (row.agentRefs?.length ?? 0) > 0 || row.name === 'task' || row.name === 'delegate'
}

/** 按 agentId 在时间线行里回查类型名（查不到给 undefined，状态条的行不借 agentId 冒充类型）。 */
export function agentTypeIn(rows: readonly { readonly kind: string }[], agentId: string): string | undefined {
  for (const row of rows) {
    if (row.kind !== 'tool') continue
    const hit = delegateRowsOf(row as ToolRow, []).find((one) => one.agentId === agentId)
    if (hit !== undefined && hit.agentId === agentId) return hit.type
  }
  return undefined
}

/** 一个已知 agentId 的类型名：与派发行同一份读法，右坞标签与通道面板的头都读它取身份色。 */
export function agentTypeOf(
  rows: readonly { readonly kind: string; readonly toolCallId?: string }[],
  agentId: string,
): string {
  return agentTypeIn(rows, agentId) ?? agentId
}
