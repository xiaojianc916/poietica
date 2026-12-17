import { color, Icon } from '@poietica/design-system/nsh'
import type { JSX } from 'nsh'
import { Clipboard, effect, signal, Text, View } from 'nsh'
import { type ReplyPlan, usageLabel } from './reply-plan'

/*
 * 回复末端的操作行（照 `ui/timeline/view/reply-actions.tsx` + `.css`）：
 * 28 高一行、左起复制 / 分叉 / 重写（可选）三枚 28×28 图标钮，后面跟 token 用量。
 * 最后一轮常显（data-latest），更早各轮悬停整段末端才淡入；行高始终占位，不引起布局跳动。
 */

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
      <ReplyActionsRow plan={props.plan} visible={visible} onFork={props.onFork} onRewrite={props.onRewrite} />
    </View>
  )
}

function ReplyActionsRow(props: {
  readonly plan: () => ReplyPlan
  readonly visible: () => boolean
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
        minHeight: 28,
        marginTop: 4,
        opacity: props.visible() ? 1 : 0,
        pointerEvents: props.visible() ? 'auto' : 'none',
        transitionProperty: 'opacity',
        transitionDuration: '120ms',
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <CopyReplyButton text={plan().text} turn={plan().turn} />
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
          icon="PenLine"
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
            color: color('cp-timeline-quiet-text'),
          }}
        >
          {usageLabel(plan().usage) ?? ''}
        </Text>
      )}
    </View>
  )
}

function CopyReplyButton(props: { readonly text: string; readonly turn: number }) {
  const copied = signal(false)
  const hovering = signal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  effect(() => () => {
    if (timer !== undefined) clearTimeout(timer)
  })
  const copy = (): void => {
    void Clipboard.writeText(props.text)
      .then((result) => {
        if (result === 'failed') return
        copied.set(true)
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => copied.set(false), COPY_MS)
      })
      .catch(() => undefined)
  }
  const ink = (): string => (hovering() || copied() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  return (
    <View
      testID={`reply-copy-${props.turn}`}
      role="button"
      focusable
      accessibilityLabel={copied() ? '已复制' : '复制回复'}
      onPress={copy}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('cp-hover') }}
      style={actionButtonStyle(hovering() || copied())}
    >
      <Icon name={copied() ? 'Check' : 'Copy'} size={14} color={ink()} />
    </View>
  )
}

function TurnActionButton(props: {
  readonly testID: string
  readonly name: string
  readonly icon: 'Split' | 'PenLine'
  readonly split?: boolean
  readonly turn: number | null
  readonly unavailable: string | null
  readonly onPress?: (turn: number) => void
}) {
  const hovering = signal(false)
  const disabled = (): boolean => props.unavailable !== null
  const label = (): string => (disabled() ? `${props.name}（${props.unavailable ?? ''}）` : props.name)
  const ink = (): string => (hovering() && !disabled() ? color('cp-ink') : color('cp-timeline-quiet-text'))
  return (
    <View
      testID={props.testID}
      role="button"
      focusable={!disabled()}
      accessibilityLabel={label()}
      accessibilityState={{ disabled: disabled() }}
      onPress={() => {
        if (!disabled() && props.turn !== null) props.onPress?.(props.turn)
      }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={disabled() ? undefined : { backgroundColor: color('cp-hover') }}
      style={{
        ...actionButtonStyle(hovering() && !disabled()),
        cursor: disabled() ? 'default' : 'pointer',
      }}
    >
      <View style={props.split === true ? { rotate: 90 } : undefined}>
        <Icon name={props.icon} size={14} color={ink()} />
      </View>
    </View>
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
    borderRadius: 6,
    backgroundColor: lit ? color('cp-hover') : 'transparent',
    cursor: 'pointer' as const,
  }
}

/** 末轮报错后的尾部「重试这一轮」（照 retry-turn.tsx / .css）：24 内距按钮、发丝线框、字色告警行次要墨。 */
export function RetryTurn(props: { readonly onRetry: () => void }) {
  const hovering = signal(false)
  return (
    <View testID="retry-turn" style={{ flexDirection: 'row', paddingTop: 4, paddingBottom: 4 }}>
      <View
        testID="retry-turn-action"
        role="button"
        accessibilityLabel="重试这一轮"
        onPress={props.onRetry}
        onMouseEnter={() => hovering.set(true)}
        onMouseLeave={() => hovering.set(false)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingTop: 4,
          paddingBottom: 4,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: color('cp-hairline'),
          borderRadius: 8,
          backgroundColor: hovering() ? color('cp-hover') : 'transparent',
          cursor: 'pointer',
        }}
      >
        <Icon name="RotateCcw" size={14} color={color('cp-ink-muted')} />
        <Text style={{ fontSize: 13, lineHeight: 18.2, color: color('cp-ink-muted') }}>重试这一轮</Text>
      </View>
    </View>
  )
}
