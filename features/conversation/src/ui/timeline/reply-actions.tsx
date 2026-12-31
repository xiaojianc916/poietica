import { copyFeedback, Icon } from '@poietica/design-system'
import type { JSX } from 'nsh'
import { reduceMotion, signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import { type ReplyPlan, usageLabel } from './reply-plan'

const FORK = '从这一运行分叉'
const REWRITE = '从这一轮重写'
const COPY_MS = 2000

export interface ReplyActionHostProps {
  readonly plan: () => ReplyPlan
  readonly latest: () => boolean
  readonly onFork?: (keepTurns: number) => void
  readonly onRewrite?: (turn: number) => void
  readonly children: () => JSX.Element
}

export function ReplyActionHost(props: ReplyActionHostProps) {
  const hovering = signal(false)
  const focused = signal(false)
  const visible = (): boolean => props.latest() || hovering() || focused()
  return (
    <View
      testID={`turn-end-${props.plan().turn}`}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      onFocusIn={() => focused.set(true)}
      onFocusOut={() => focused.set(false)}
      style={{ minWidth: 0 }}
    >
      {props.children()}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          minHeight: 28,
          marginTop: 4,
          opacity: visible() ? 1 : 0,
          pointerEvents: visible() ? 'auto' : 'none',
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : '120ms',
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        <If when={visible()}>
          <ReplyActionsRow plan={props.plan} onFork={props.onFork} onRewrite={props.onRewrite} />
        </If>
      </View>
    </View>
  )
}

function ReplyActionsRow(props: {
  readonly plan: () => ReplyPlan
  readonly onFork?: (keepTurns: number) => void
  readonly onRewrite?: (turn: number) => void
}) {
  const plan = () => props.plan()
  return (
    <View
      testID={`reply-actions-${plan().turn}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
      }}
    >
      <CopyReplyButton textOf={plan().textOf} turn={plan().turn} />
      <TurnActionButton
        testID={`reply-fork-${plan().turn}`}
        name={FORK}
        icon="Split"
        split
        turn={plan().keepTurns}
        unavailable={
          props.onFork === undefined
            ? '当前平台不提供分叉操作。'
            : (plan().forkUnavailableReason ?? (plan().keepTurns === null ? '这一轮还不能分叉。' : null))
        }
        onPress={props.onFork}
      />
      {props.onRewrite === undefined ? null : (
        <TurnActionButton
          testID={`reply-rewrite-${plan().turn}`}
          name={REWRITE}
          icon="PencilLine"
          turn={plan().keepTurns}
          unavailable={plan().forkUnavailableReason ?? (plan().keepTurns === null ? '这一轮还不能分叉。' : null)}
          onPress={props.onRewrite}
        />
      )}
      {usageLabel(plan().usage) === null ? null : (
        <Text
          testID={`reply-usage-${plan().turn}`}
          style={{
            marginLeft: 4,
            fontSize: 13,
            lineHeight: 13,
            color: token('cp-ink-subtle'),
          }}
        >
          {usageLabel(plan().usage) ?? ''}
        </Text>
      )}
    </View>
  )
}

function CopyReplyButton(props: { readonly textOf: () => string; readonly turn: number }) {
  const { copied, copy } = copyFeedback(COPY_MS)
  const hovering = signal(false)
  const ink = (): string => (hovering() || copied() ? token('foreground') : token('cp-ink-subtle'))
  return (
    <Button
      variant="ghost"
      iconOnly
      size="md"
      testID={`reply-copy-${props.turn}`}
      accessibilityLabel={copied() ? '已复制' : '复制回复'}
      class="size-7 rounded-md p-0 corner-squircle"
      onPress={() => copy(props.textOf())}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: token('cp-hover') }}
      style={actionButtonStyle(hovering() || copied())}
    >
      <Icon name={copied() ? 'Check' : 'Copy'} size={14} color={ink()} />
    </Button>
  )
}

function TurnActionButton(props: {
  readonly testID: string
  readonly name: string
  readonly icon: 'Split' | 'PencilLine'
  readonly split?: boolean
  readonly turn: number | null
  readonly unavailable: string | null
  readonly onPress?: (turn: number) => void
}) {
  const hovering = signal(false)
  const disabled = (): boolean => props.unavailable !== null
  const label = (): string => (disabled() ? `${props.name}（${props.unavailable ?? ''}）` : props.name)
  const ink = (): string => (hovering() && !disabled() ? token('foreground') : token('cp-ink-subtle'))
  return (
    <Button
      variant="ghost"
      testID={props.testID}
      disabled={disabled()}
      accessibilityLabel={label()}
      class="size-7 rounded-md p-0 font-normal corner-squircle"
      onPress={() => {
        if (props.turn !== null) props.onPress?.(props.turn)
      }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={disabled() ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        ...actionButtonStyle(hovering() && !disabled()),
      }}
    >
      <View style={props.split === true ? { rotate: 90 } : undefined}>
        <Icon name={props.icon} size={14} color={ink()} />
      </View>
    </Button>
  )
}

function actionButtonStyle(lit: boolean) {
  return {
    flexShrink: 0,
    width: 28,
    height: 28,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    padding: 0,
    borderRadius: token('radius-md'),
    borderCurve: 'continuous' as const,
    backgroundColor: lit ? token('cp-hover') : 'transparent',
  }
}

export function RetryTurn(props: { readonly onRetry: () => void }) {
  return (
    <View testID="retry-turn" style={{ flexDirection: 'row', paddingTop: 4, paddingBottom: 4 }}>
      <Button
        testID="retry-turn-action"
        accessibilityLabel="重试这一轮"
        variant="ghost"
        class="justify-start gap-1.5 rounded-lg px-2.5 py-1 font-normal corner-squircle"
        onPress={props.onRetry}
        hoverStyle={{ backgroundColor: token('cp-hover') }}
        style={{
          paddingTop: 4,
          paddingBottom: 4,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: token('divider-subtle'),
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
        }}
      >
        <Icon name="RotateCcw" size={14} color={token('muted-foreground')} />
        <Text style={{ fontSize: 13, lineHeight: 18.2, color: token('muted-foreground') }}>重试这一轮</Text>
      </Button>
    </View>
  )
}
