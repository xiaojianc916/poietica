import { AgentFace, agentColor } from '@poietica/ui/controls'
import { signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import type { DelegateRow } from './delegate'
import { delegateRowsOf } from './delegate'
import type { SubagentView, ToolRow } from './model'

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

const DELEGATE_ROW_CLASS =
  'h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent'

function DelegateLine(props: {
  readonly line: () => DelegateRow
  readonly onOpenSubagent?: DelegateRowsProps['onOpenSubagent']
}) {
  const openable = () => props.onOpenSubagent !== undefined && props.line().agentId !== ''
  const hovering = signal(false)
  const descriptionInk = (): string => (openable() && hovering() ? token('foreground') : token('cp-placeholder'))
  return (
    <Button
      variant="ghost"
      class={DELEGATE_ROW_CLASS}
      testID={`delegate-${props.line().agentId}`}
      disabled={!openable()}
      accessibilityLabel={`${props.line().type}：${props.line().description}`}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      onPress={() => {
        const current = props.line()
        props.onOpenSubagent?.({ agentId: current.agentId, title: current.description, type: current.type })
      }}
      style={{
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: 608,
        minHeight: 24,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        alignSelf: 'flex-start',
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
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text
          style={{
            fontSize: 14,
            lineHeight: 24,
            numberOfLines: 1,
            textOverflow: 'ellipsis',
            color: descriptionInk(),
          }}
        >
          {props.line().description}
        </Text>
      </View>
    </Button>
  )
}
