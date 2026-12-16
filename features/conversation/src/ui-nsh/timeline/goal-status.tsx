import { color, Icon, points, shadow } from '@poietica/design-system/nsh'
import type { SessionGoalStatus, SessionGoalView } from '@poietica/feature-composer/ui-nsh'
import { effect, signal, Text, View } from 'nsh'
import { Popover } from 'nsh/base'

/*
 * 输入卡上沿的目标胶囊与它的卡片（照 `ui/status/goal/goal-status.tsx` + `conversation-status-bar.css`）：
 * 胶囊高 32 / 最大 256 / 圆角 999 / 1px input-border + input-surface，图标 + 目标正文（超出右侧渐隐）+ 状态副字；
 * 点开是 320 宽、12 圆角、menu-border 边、goal-bar-surface 底的卡：正文、已运行时长、暂停 / 继续与失败红字。
 * 状态只在 active 时每秒走一次；失败 4.5 秒自退。没有目标或已完成整条不画。
 */

const STATUS_TEXT: Readonly<Record<SessionGoalStatus, string>> = {
  active: '进行中',
  paused: '已暂停',
  blocked: '受阻',
  complete: '已完成',
}

const ERROR_LIFETIME_MS = 4_500

function goalSpan(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${String(hours)}小时`)
  if (minutes > 0) parts.push(`${String(minutes)}分`)
  if (rest > 0 || parts.length === 0) parts.push(`${String(rest)}秒`)
  return parts.join(' ')
}

export interface GoalStatusBarProps {
  readonly goal: () => SessionGoalView | undefined
  readonly onPause: () => Promise<string | null>
  readonly onResume: () => Promise<string | null>
}

export function GoalStatusBar(props: GoalStatusBarProps) {
  const visible = () => {
    const goal = props.goal()
    return goal !== undefined && goal.status !== 'complete'
  }
  return <If when={visible()}>{() => <GoalChip {...props} />}</If>
}

function GoalChip(props: GoalStatusBarProps) {
  const open = signal(false)
  const hovering = signal(false)
  const pending = signal(false)
  const error = signal<string | null>(null)
  const now = signal(Date.now())
  const natural = signal(0)
  const available = signal(0)
  let errorTimer: ReturnType<typeof setTimeout> | undefined

  /* 跑着的目标每秒走一次秒针；暂停/完成时停在引擎报的墙钟上。 */
  effect(() => {
    const goal = props.goal()
    now.set(Date.now())
    if (goal?.status !== 'active') return undefined
    const timer = setInterval(() => now.set(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  effect(() => () => {
    if (errorTimer !== undefined) clearTimeout(errorTimer)
  })

  const elapsedSeconds = (): number => {
    const goal = props.goal()
    if (goal === undefined) return 0
    const base = Math.max(0, Math.floor(goal.wallClockMs / 1000))
    if (goal.status !== 'active') return base
    return base + Math.max(0, Math.floor((now() - goal.receivedAt) / 1000))
  }
  const elapsed = (): string => goalSpan(elapsedSeconds())
  const secondary = (): string => {
    const goal = props.goal()
    if (goal === undefined) return ''
    return goal.status === 'active' ? `已运行 ${elapsed()}` : STATUS_TEXT[goal.status]
  }
  const overflow = (): boolean => natural() > available() + 1

  const fail = (message: string): void => {
    error.set(message)
    if (errorTimer !== undefined) clearTimeout(errorTimer)
    errorTimer = setTimeout(() => {
      errorTimer = undefined
      error.set(null)
    }, ERROR_LIFETIME_MS)
  }
  const run = (kind: 'pause' | 'resume'): void => {
    if (pending()) return
    pending.set(true)
    error.set(null)
    const task = kind === 'pause' ? props.onPause() : props.onResume()
    void task
      .then((failure) => {
        if (failure !== null) fail(failure)
      })
      .catch((cause: unknown) => {
        fail(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => pending.set(false))
  }

  const chipBackground = (): string =>
    open() || hovering() ? `color-mix(in srgb, ${color('input-surface')} 50%, transparent)` : color('input-surface')
  const chipBorder = (): string => (open() || hovering() ? color('input-border-hover') : color('input-border'))

  return (
    <View style={{ paddingBottom: 8, flexDirection: 'row', justifyContent: 'center' }}>
      <Popover
        open={open()}
        onOpenChange={(event) => open.set(event.open)}
        placement="top"
        align="center"
        offset={8}
        margin={12}
        popupStyle={{
          width: 320,
          padding: 0,
          borderWidth: 1,
          borderColor: color('menu-border'),
          borderRadius: 12,
          backgroundColor: color('cp-goal-bar-surface'),
          boxShadow: shadow('md'),
          overflow: 'hidden',
        }}
        trigger={
          <View
            testID="goal-chip"
            role="button"
            accessibilityLabel={`目标：${props.goal()?.objective ?? ''}，${secondary()}`}
            accessibilityState={{ expanded: open() }}
            onMouseEnter={() => hovering.set(true)}
            onMouseLeave={() => hovering.set(false)}
            style={{
              height: points('cp-control'),
              maxWidth: 256,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 8,
              paddingRight: 10,
              borderWidth: 1,
              borderColor: chipBorder(),
              borderRadius: 999,
              backgroundColor: chipBackground(),
            }}
          >
            <Icon name="Goal" size={16} color={color('cp-timeline-body-ink')} />
            <View
              onLayout={(event) => available.set(event.bounds.size.width)}
              style={{ position: 'relative', flexShrink: 1, minWidth: 0, overflow: 'hidden' }}
            >
              <Text
                style={{
                  fontSize: 14,
                  lineHeight: 14,
                  numberOfLines: 1,
                  textOverflow: 'clip',
                  color: color('cp-timeline-body-ink'),
                  ...(overflow()
                    ? { maskImage: 'linear-gradient(to right, black calc(100% - 1rem), transparent)' }
                    : {}),
                }}
              >
                {props.goal()?.objective ?? ''}
              </Text>
              {/* 隐藏的同字体副本量自然宽度，判断是否真的溢出（够宽时不能平白裁掉最后一个字）。 */}
              <Text
                onLayout={(event) => natural.set(event.bounds.size.width)}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: 'max-content',
                  fontSize: 14,
                  lineHeight: 14,
                  numberOfLines: 1,
                  opacity: 0,
                  pointerEvents: 'none',
                }}
              >
                {props.goal()?.objective ?? ''}
              </Text>
            </View>
            <Text
              style={{
                flexShrink: 0,
                fontSize: 12,
                lineHeight: 12,
                fontVariant: 'tabular-nums',
                color: color('cp-ink-subtle'),
              }}
            >
              {secondary()}
            </Text>
          </View>
        }
      >
        <GoalCard
          goal={props.goal}
          elapsed={elapsed}
          pending={pending}
          error={error}
          onPause={() => run('pause')}
          onResume={() => run('resume')}
        />
      </Popover>
    </View>
  )
}

function GoalCard(props: {
  readonly goal: () => SessionGoalView | undefined
  readonly elapsed: () => string
  readonly pending: () => boolean
  readonly error: () => string | null
  readonly onPause: () => void
  readonly onResume: () => void
}) {
  const status = (): SessionGoalStatus | undefined => props.goal()?.status
  return (
    <View testID="goal-card" style={{ padding: 8, backgroundColor: color('cp-goal-bar-surface') }}>
      <Text
        testID="goal-card-objective"
        style={{
          paddingTop: 8,
          paddingHorizontal: 8,
          fontSize: 14,
          lineHeight: 21,
          color: color('cp-goal-bar-primary'),
        }}
      >
        {props.goal()?.objective ?? ''}
      </Text>
      <View
        style={{
          minHeight: 32,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: 8,
          boxSizing: 'border-box',
        }}
      >
        <Text
          testID="goal-card-elapsed"
          style={{
            fontSize: 12,
            lineHeight: 16.8,
            fontVariant: 'tabular-nums',
            color: color('cp-goal-bar-tertiary'),
          }}
        >
          已运行 {props.elapsed()}
        </Text>
        <If when={status() === 'active'}>
          <GoalActionButton disabled={props.pending()} kind="pause" onPress={props.onPause} />
        </If>
        <If when={status() === 'paused'}>
          <GoalActionButton disabled={props.pending()} kind="resume" onPress={props.onResume} />
        </If>
      </View>
      <If when={props.error() !== null}>
        <Text
          testID="goal-card-error"
          accessibilityLiveRegion="assertive"
          style={{
            paddingHorizontal: 8,
            paddingBottom: 8,
            fontSize: 12,
            lineHeight: 16.8,
            color: color('cp-goal-bar-error'),
          }}
        >
          {props.error() ?? ''}
        </Text>
      </If>
    </View>
  )
}

function GoalActionButton(props: {
  readonly kind: 'pause' | 'resume'
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const label = (): string => (props.kind === 'pause' ? '暂停' : '继续')
  const ink = (): string =>
    hovering() && !props.disabled ? color('cp-goal-bar-primary') : color('cp-goal-bar-secondary')
  return (
    <View
      testID={`goal-action-${props.kind}`}
      role="button"
      focusable={!props.disabled}
      accessibilityLabel={label()}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onPress()
      }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        height: 24,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 8,
        borderRadius: points('radius-sm'),
        backgroundColor: hovering() && !props.disabled ? color('cp-goal-bar-hover') : 'transparent',
        opacity: props.disabled ? 0.4 : 1,
        cursor: props.disabled ? 'auto' : 'pointer',
      }}
    >
      <Icon name={props.kind === 'pause' ? 'Pause' : 'Play'} size={14} color={ink()} />
      <Text style={{ fontSize: 14, lineHeight: 14, color: ink() }}>{label()}</Text>
    </View>
  )
}
