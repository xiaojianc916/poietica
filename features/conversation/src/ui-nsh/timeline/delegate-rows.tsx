import { AgentFace, agentColor, color } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import type { DelegateRow } from './delegate'
import { delegateRowsOf } from './delegate'
import type { SubagentView, ToolRow } from './model'

/*
 * 派发行的画法（照 `ui/timeline/view/tools/tool-call-card.tsx` 的 DelegateRow / DelegateRows）：
 * 一个子代理一行：瓦片脸（身份色与类型名同一格）+ 类型名（身份色、max 9rem）+ 那次派发的描述（placeholder 色）；
 * 整行可点开右坞里的子代理通道；没有 agentId / 没给回调时画成静态行（不给点了没反应的按钮）。
 */

export interface DelegateRowsProps {
  readonly row: ToolRow
  readonly subagents: () => readonly SubagentView[]
  readonly onOpenSubagent?: (subagent: {
    readonly agentId: string
    readonly title: string
    readonly type: string
  }) => void
}

export function DelegateRows(props: DelegateRowsProps) {
  const rows = () => delegateRowsOf(props.row, props.subagents())
  return (
    <View testID={`delegates-${props.row.key.split(':').join('-')}`} style={{ gap: 4, alignItems: 'flex-start' }}>
      <Each of={rows()} key={(line) => line.agentId}>
        {(line) => <DelegateLine line={line} onOpenSubagent={props.onOpenSubagent} />}
      </Each>
    </View>
  )
}

function DelegateLine(props: {
  readonly line: () => DelegateRow
  readonly onOpenSubagent?: DelegateRowsProps['onOpenSubagent']
}) {
  const openable = () => props.onOpenSubagent !== undefined && props.line().agentId !== ''
  return (
    <View
      testID={`delegate-${props.line().agentId}`}
      role={openable() ? 'button' : undefined}
      focusable={openable()}
      accessibilityLabel={`${props.line().type}：${props.line().description}`}
      onPress={() => {
        const current = props.line()
        props.onOpenSubagent?.({ agentId: current.agentId, title: current.description, type: current.type })
      }}
      style={{
        maxWidth: 608,
        minHeight: 24,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
        cursor: openable() ? 'pointer' : 'auto',
      }}
    >
      <AgentFace
        name={props.line().type}
        status={props.line().status}
        size={16}
        showCompletionMark={props.line().status === 'done'}
      />
      <Text
        style={{
          flexShrink: 0,
          maxWidth: 144,
          fontSize: 14,
          lineHeight: 24,
          numberOfLines: 1,
          color: agentColor(props.line().type),
        }}
      >
        {props.line().type}
      </Text>
      <Text
        style={{
          flexShrink: 1,
          minWidth: 0,
          fontSize: 14,
          lineHeight: 24,
          numberOfLines: 1,
          color: color('cp-placeholder'),
        }}
      >
        {props.line().description}
      </Text>
    </View>
  )
}
