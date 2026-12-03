import type { GoalAction, GoalActionHandler, GoalActionResult, SessionGoal, SessionGoalStatus } from '@poietica/conversation-kit/model'
import { useSecond } from '@poietica/conversation-kit/primitives'
import { Goal, Pause, Play } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { describeFailure } from '../../failure'
import { StatusChipPopover } from '../status-chip'
import './goal-status.css'

const ACTION_ERROR_LIFETIME_MS = 4_500

/** 在途时又点一下：按钮本来就 disabled，这一条只防连点穿透。 */
const IN_FLIGHT: GoalActionResult = { ok: false, error: '' }

export interface GoalActions {
  readonly pending: boolean
  readonly error: string | null
  readonly run: (action: GoalAction) => Promise<GoalActionResult>
}

interface GoalFailure {
  readonly objective: string | undefined
  readonly message: string
}

/** 状态挂在**调用方**而不是目标胶囊里：状态面板共用这一份，失败才有地方显示（目标卡），两处按钮也不会各自连发。 */
export function useGoalActions(onAction: GoalActionHandler, objective: string | undefined): GoalActions {
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<GoalFailure | null>(null)
  const pendingRef = useRef(false)

  useEffect(() => {
    if (failure === null) {
      return undefined
    }
    const timer = setTimeout(() => setFailure(null), ACTION_ERROR_LIFETIME_MS)
    return () => clearTimeout(timer)
  }, [failure])

  const run = useCallback(
    async (action: GoalAction): Promise<GoalActionResult> => {
      if (pendingRef.current) {
        return IN_FLIGHT
      }
      pendingRef.current = true
      setPending(true)
      setFailure(null)
      try {
        const result = await onAction(action)
        if (!result.ok) {
          setFailure({ objective, message: result.error })
        }
        return result
      } catch (cause) {
        /* 出口按约定永不 reject；违约了也不能让按钮卡在 pending、让失败无声 */
        const message = describeFailure(cause)
        setFailure({ objective, message })
        return { ok: false, error: message }
      } finally {
        pendingRef.current = false
        setPending(false)
      }
    },
    [objective, onAction],
  )

  const error = failure !== null && failure.objective === objective ? failure.message : null
  return useMemo(() => ({ pending, error, run }), [pending, error, run])
}

/* 胶囊与卡里那两处同一份状态话：截图里的「已暂停」就是这么写的。 */
const STATUS_TEXT: Record<SessionGoalStatus, string> = {
  active: '进行中',
  paused: '已暂停',
  blocked: '受阻',
  complete: '已完成',
}

/** 目标用时 = 引擎报的已用墙钟 + 快照到手之后的本地时间；只有跑着的时候秒针才走。 */
function elapsedSecondsOf(goal: SessionGoal, now: number): number {
  const base = Math.max(0, Math.floor(goal.wallClockMs / 1000))
  if (goal.status !== 'active') {
    return base
  }
  return base + Math.max(0, Math.floor((now - goal.receivedAt) / 1000))
}

/** 时长读法照 ZCode：「3秒 / 1分 5秒 / 2小时 3分」；分是最常用的刻度，秒为 0 时省略。 */
function goalSpan(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const parts: string[] = []
  if (hours > 0) {
    parts.push(`${hours}小时`)
  }
  if (minutes > 0) {
    parts.push(`${minutes}分`)
  }
  if (rest > 0 || parts.length === 0) {
    parts.push(`${rest}秒`)
  }
  return parts.join(' ')
}

function GoalActionButton({
  disabled,
  kind,
  onClick,
}: {
  readonly disabled: boolean
  readonly kind: 'pause' | 'resume'
  readonly onClick: () => void
}) {
  const label = kind === 'pause' ? '暂停' : '继续'
  const Icon = kind === 'pause' ? Pause : Play
  return (
    <button
      aria-label={label}
      className="goal-status-card__action"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <Icon aria-hidden className="size-3.5" />
      {label}
    </button>
  )
}

/* 标题超出才淡出（ZCode 的 StatusCapsuleTitle）：宽度够时不能平白裁掉最后一个字。 */
function GoalLabel({ title }: { readonly title: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [overflow, setOverflow] = useState(false)

  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) {
      return undefined
    }
    const measure = (): void => {
      setOverflow(element.scrollWidth > element.clientWidth + 1)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(element)
    const mutation = new MutationObserver(measure)
    mutation.observe(element, { characterData: true, childList: true, subtree: true })
    return () => {
      resize.disconnect()
      mutation.disconnect()
    }
  }, [])

  return (
    <span
      className={`conversation-status-bar__label conversation-status-bar__goal-label${
        overflow ? ' conversation-status-bar__goal-label--overflow' : ''
      }`}
      ref={ref}
    >
      {title}
    </span>
  )
}

/*
 * 目标在输入框上沿只占一枚胶囊（ZCode 的 goal 状态胶囊）：图标 + 目标正文 + 状态副字。
 * 点开的那张卡里放正文、用时与暂停 / 继续；编辑与清除不在这张卡里。
 */
export function GoalStatusChip({
  actions,
  goal,
}: {
  readonly goal: SessionGoal
  readonly actions: GoalActions
}) {
  const now = useSecond(goal.status === 'active')
  const { error, pending, run } = actions
  const elapsed = goalSpan(elapsedSecondsOf(goal, now))
  const secondary = goal.status === 'active' ? `已运行 ${elapsed}` : STATUS_TEXT[goal.status]

  if (goal.status === 'complete') {
    return null
  }

  return (
    <StatusChipPopover
      ariaLabel={`目标：${goal.objective}，${secondary}`}
      cardClassName="conversation-status-goal-popover w-80 max-w-[calc(100vw-1.5rem)] rounded-xl p-0"
      chipClassName="conversation-status-bar__chip--goal"
      trigger={
        <>
          <Goal aria-hidden />
          <GoalLabel title={goal.objective} />
          <span className="conversation-status-bar__secondary">{secondary}</span>
        </>
      }
    >
      {() => (
        <div className="goal-status-card">
          <p className="goal-status-card__objective">{goal.objective}</p>
          <div className="goal-status-card__footer">
            <span className="goal-status-card__elapsed">已运行 {elapsed}</span>
            {goal.status === 'active' ? (
              <GoalActionButton
                disabled={pending}
                kind="pause"
                onClick={() => {
                  void run({ kind: 'pause' })
                }}
              />
            ) : goal.status === 'paused' ? (
              <GoalActionButton
                disabled={pending}
                kind="resume"
                onClick={() => {
                  void run({ kind: 'resume' })
                }}
              />
            ) : null}
          </div>
          {error === null ? null : (
            <p className="goal-status-card__error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </StatusChipPopover>
  )
}
