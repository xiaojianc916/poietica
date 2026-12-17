import { Animated, createAnimatedValue, Easing, effect, Text, View } from 'nsh'
import { Icon } from './icon'
import { Spinner } from './spinner'
import { color, shadow } from './theme'

/*
 * 顶部居中的一句话横幅：滑入、停留、淡出，自己报完就走。
 *
 * 与 DOM 版 `control/banner.tsx` + `banner.css` 同一套行为与几何：顶 40、水平居中、最大
 * min(640, 100vw − 48)、内边距 12/16、圆角 10、字 14/22、shadow-lg、滑入 160ms ease-out 位移
 * 6、停留 holdMs 后淡出 1000ms。卡面在两个主题下都是深色（浅色取 foreground、深色取
 * surface），所以文字与动作色写死、不跟主题翻。
 *
 * 为什么不用 nsh/base 的 `Toast`：那一族是「无样式语义原语 + 栈」（定位、折叠、swipe 由栈
 * 管），而本仓的横幅是**单条、顶部居中、自己消失**的一档，几何与时长定死在 CSS 里。套栈只会
 * 把一套没人要的折叠动效与定位规则带进来，还要再逐条覆盖回去。
 *
 * 会变的东西一律是取值函数（`text` / `tone` / `icon` / `actions` / `progress` / `holdMs`）：
 * nsh 的组件体只跑一次，把 `sig()` 求值后当 props 传进来会冻在首帧 —— 下载中那句百分比就是
 * 这么来的。
 */

/** 淡出时长。与 DOM 版 banner.tsx 的 FADE_MS 同值。 */
const FADE_MS = 1000
/** 滑入时长与位移（banner.css 的 ui-banner-in）。 */
const ENTER_MS = 160
const ENTER_RISE = 6
/** 卡面到窗口顶的距离（banner.css 的 top: 40px）。 */
const TOP = 40
/** 卡面最大宽（banner.css 的 min(640px, calc(100vw - 48px))）。 */
const MAX_WIDTH = 640

export interface BannerAction {
  /** 动作前的连词，例如「或」。不给就是紧接正文。 */
  readonly prefix?: string
  readonly label: string
  readonly onClick: () => void
}

export interface BannerProps {
  /** 已经定稿的一句话。文案由调用方给，组件不拼句子。 */
  readonly text: () => string
  /** 语气。success 自带绿勾、error 自带红警示；不给就自己带 icon。 */
  readonly tone?: () => 'success' | 'error' | undefined
  /** 前面的字形（图标名）；给了 tone 时不画（那两档的字形才是正主）。 */
  readonly icon?: () => 'LoaderCircle' | 'TriangleAlert' | 'Info' | undefined
  /** 接着句子往下说的动作，各自渲染成蓝色可点文字。 */
  readonly actions?: () => readonly BannerAction[]
  /**
   * 停满多久才开始淡。要读的字多就报长一点。
   *
   * `null` = 不自己走：没有计时器，也没有淡出，收场由调用方卸载决定 —— 留给「没结束就不该
   * 消失」的事（下载中、等一次点击），不给它一个够长的毫秒数。
   */
  readonly holdMs?: () => number | null | undefined
  /**
   * 有确数的进度（0-100）：在卡面下缘画一条进度轨。不知道进度时返回 undefined
   * （不要画一条 0% 的轨假装在动）。
   */
  readonly progress?: () => number | undefined
  /** 淡完时叫一次，调用方在这里卸载它。 */
  readonly onDone: () => void
}

export function Banner(props: BannerProps) {
  /* 入场与出场共用一个 0..1 的进度：透明度、位移都从它派生，两段动画不会各说各话。 */
  const phase = createAnimatedValue(0)
  const rise = createAnimatedValue(ENTER_RISE)

  effect(() => {
    const animation = Animated.parallel([
      Animated.timing(phase, { toValue: 1, duration: ENTER_MS, easing: Easing.out(Easing.ease) }),
      Animated.timing(rise, { toValue: 0, duration: ENTER_MS, easing: Easing.out(Easing.ease) }),
    ])
    animation.start()
    return () => animation.stop()
  })

  /*
   * 停留 + 淡出：常驻那一档不装计时器。
   *
   * 这条 effect 读 `holdMs()`，所以「常驻 ↔ 定时」换档时它会重跑、计时器跟着重装 ——
   * 原版靠 React 的 `key` 重挂组件来达到同一件事，nsh 没有 key，这里靠读信号。
   */
  effect(() => {
    const hold = props.holdMs?.()
    if (hold === null) return
    const timer = setTimeout(() => {
      const fade = Animated.timing(phase, { toValue: 0, duration: FADE_MS, easing: Easing.linear })
      void fade.start().then(() => props.onDone())
    }, hold ?? 3000)
    return () => clearTimeout(timer)
  })

  const progress = (): number | undefined => props.progress?.()

  return (
    <View
      style={{
        position: 'absolute',
        top: TOP,
        right: 0,
        left: 0,
        alignItems: 'center',
        /* 通知从不接指针；只有动作文字自己接回来。 */
        pointerEvents: 'box-none',
        zIndex: 120,
      }}
    >
      <View
        role="alert"
        testID="banner"
        style={{
          maxWidth: MAX_WIDTH,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderRadius: 10,
          backgroundColor: color('foreground'),
          boxShadow: shadow('lg'),
          opacity: phase,
          transform: [{ translateY: rise }],
        }}
      >
        {props.tone?.() === 'success' ? (
          <Icon name="CheckCircle" color={color('success')} />
        ) : props.tone?.() === 'error' ? (
          <Icon name="TriangleAlert" color={color('destructive')} />
        ) : props.icon?.() === undefined ? null : props.icon() === 'LoaderCircle' ? (
          <Spinner size={16} color={color('warning')} />
        ) : (
          <Icon name={props.icon() ?? 'LoaderCircle'} color={color('warning')} />
        )}

        <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 22, color: color('background') }}>
          {props.text()}
          <Each of={props.actions?.() ?? []} key={(action) => action.label}>
            {(action) => (
              <Text
                role="button"
                accessibilityLabel={action().label}
                onPress={() => action().onClick()}
                style={{ fontSize: 14, lineHeight: 22, color: '#5e9fe8' }}
              >
                {`${action().prefix ?? ''}${action().label}`}
              </Text>
            )}
          </Each>
        </Text>

        <If when={progress() !== undefined}>
          {/* 进度条不接无障碍树：同一件事的文字里已经有确数，这里再报一遍是重复播报。 */}
          <View
            accessibilityElementsHidden
            style={{
              position: 'absolute',
              right: 16,
              bottom: 6,
              left: 16,
              height: 3,
              borderRadius: 999,
              backgroundColor: 'rgb(255 255 255 / 18%)',
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                width: `${String(Math.round((progress() ?? 0) * 100))}%` as `${number}%`,
                height: 3,
                backgroundColor: '#5e9fe8',
              }}
            />
          </View>
        </If>
      </View>
    </View>
  )
}
