import { effect, type JSX, reduceMotion, type StyleProp, signal, View, type ViewStyle } from 'nsh'

const DURATION_MS = 160

export interface CollapsePanelProps {
  readonly open: () => boolean
  readonly children: () => JSX.Element
  readonly style?: StyleProp<ViewStyle>
  readonly testID?: string
}

export function CollapsePanel(props: CollapsePanelProps) {
  const initialOpen = props.open()
  const shown = signal(initialOpen)
  const height = signal(0)
  const measured = signal(0)
  let mounted = initialOpen
  let current = 0
  let frame: number | null = null

  const stop = (): void => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }

  const put = (next: number): void => {
    current = next
    height.set(next)
  }

  const animate = (target: number, done?: () => void): void => {
    stop()
    if (reduceMotion() || DURATION_MS <= 0) {
      put(target)
      done?.()
      return
    }
    const from = current
    const start = Date.now()
    const step = (): void => {
      const ratio = Math.min(1, (Date.now() - start) / DURATION_MS)
      const eased = 1 - (1 - ratio) ** 3
      put(from + (target - from) * eased)
      if (ratio < 1) {
        frame = requestAnimationFrame(step)
        return
      }
      frame = null
      done?.()
    }
    frame = requestAnimationFrame(step)
  }

  effect(() => {
    const open = props.open()
    const target = measured()
    if (open) {
      if (!mounted) {
        mounted = true
        put(0)
        shown.set(true)
      }
      if (target > 0) animate(target)
    } else if (mounted) {
      animate(0, () => {
        mounted = false
        shown.set(false)
        put(0)
      })
    }
    return stop
  })

  return (
    <If when={shown()}>
      {() => (
        <View
          testID={props.testID}
          style={{
            height: height(),
            overflow: 'hidden',
            pointerEvents: props.open() ? 'auto' : 'none',
          }}
        >
          <View
            style={props.style}
            onLayout={(event) => {
              measured.set(event.bounds.size.height)
            }}
          >
            {props.children()}
          </View>
        </View>
      )}
    </If>
  )
}
