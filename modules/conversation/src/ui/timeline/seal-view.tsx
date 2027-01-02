import { Icon } from '@poietica/ui/controls'
import { Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import type { SealRow } from './model'
import { sealLabel } from './seal'

export const CLOSED_SEAL = false

export function SealView(props: {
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
