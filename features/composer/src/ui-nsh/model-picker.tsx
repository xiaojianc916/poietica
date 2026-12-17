import { AppMenu, AppMenuItem, color, Icon, points, raw } from '@poietica/design-system/nsh'
import { effect, Scroll, type Signal, signal, Text, View } from 'nsh'
import { chosen, type SessionConfigControl, sessionControlRows } from './controls'

/*
 * 模型与思考档位选择器。几何照 DOM 版 session-controls.css：
 *
 *   胶囊   cp-model-pill（28）高、cp-model-pill-pad（8）左右、cp-model-pill-gap（8）、14 号字、
 *          静息透明、悬停 / 展开 cp-input-hover；两段字（模型名 + 档位名）各自缺席就各自不画
 *   弹层   224 宽、16 圆角、1px 面板边、实色菜单底、轻影；两页：档位页与模型清单页
 *   档位页 上 8 / 左右 8 / 下 12；两行字居中（档位名蓝 15、模型名 12）+ 一条 200 宽的 24 高铁轨
 *   铁轨   底轨 cp-model-rail-face、填充 cp-model-rail-fill、档位点 4、滑块 28（白面 + 1px 边 + 影）
 *
 * nsh 没有 background-size，填充用一枚绝对定位的子 View 画（宽 = 档位点位置 + 半个滑块），
 * 档位点与滑块同一条式子：中心落在行程上，两端各留半个滑块。
 */

const PANEL = 224
const PANEL_PAD = 12
const RAIL = 24
const THUMB = 28
const DOT = 4

export interface ModelPickerProps {
  readonly controls: () => readonly SessionConfigControl[]
  readonly pending: () => boolean
  readonly openRequest?: () => { readonly seq: number; readonly pane: 'level' | 'model' } | null
  readonly onSelect: (controlId: string, value: string) => void
}

type Pane = 'level' | 'model'

export function ModelPicker(props: ModelPickerProps) {
  const rows = () => sessionControlRows(props.controls())
  const level = () => rows().find((control) => control.purpose === 'thought')
  const model = () => rows().find((control) => control.purpose === 'model')
  /* 没有控件可画就整个不画（连不上 agent 时那一排选择器只是不出现）。外层 If 判，菜单体在绑定里读。 */
  return <If when={level() ?? model()}>{(_held) => <ModelMenu {...props} level={level} model={model} />}</If>
}

function ModelMenu(
  props: ModelPickerProps & {
    readonly level: () => SessionConfigControl | undefined
    readonly model: () => SessionConfigControl | undefined
  },
) {
  const open = signal(false)
  const pane = signal<Pane>('level')
  const band = () => (props.level() === undefined ? undefined : chosen(props.level() as SessionConfigControl))
  const name = () => (props.model() === undefined ? undefined : chosen(props.model() as SessionConfigControl))
  let handledOpen = 0
  effect(() => {
    const request = props.openRequest?.() ?? null
    if (request === null || request.seq === handledOpen) return
    handledOpen = request.seq
    if (props.pending()) return
    pane.set(request.pane)
    open.set(true)
  })

  return (
    <AppMenu
      testID="composer-model-menu"
      open={open()}
      onOpenChange={(event) => {
        if (props.pending()) return
        if (event.open) pane.set('level')
        open.set(event.open)
      }}
      placement="top"
      align="end"
      offset={6}
      popupStyle={{
        width: PANEL,
        padding: 4,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: color('cp-model-panel-edge'),
        backgroundColor: color('menu'),
        boxShadow: raw('cp-model-panel-lift'),
      }}
      trigger={
        <View
          testID="composer-model"
          role="button"
          accessibilityLabel="模型与思考档位"
          accessibilityState={{ expanded: open(), disabled: props.pending() }}
          hoverStyle={{ backgroundColor: color('cp-input-hover') }}
          style={{
            height: points('cp-model-pill'),
            maxWidth: '100%',
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-model-pill-gap'),
            paddingHorizontal: points('cp-model-pill-pad'),
            borderRadius: 999,
            backgroundColor: open() ? color('cp-input-hover') : 'transparent',
          }}
        >
          {name() === undefined ? null : (
            <Text
              testID="composer-model-name"
              style={{
                flexShrink: 1,
                fontSize: 14,
                lineHeight: 19,
                numberOfLines: 1,
                color: color('cp-model-pill-ink'),
              }}
            >
              {name()}
            </Text>
          )}
          {band() === undefined ? null : (
            <Text
              testID="composer-model-band"
              style={{ flexShrink: 0, fontSize: 14, lineHeight: 19, color: color('cp-model-pill-level-ink') }}
            >
              {band()}
            </Text>
          )}
        </View>
      }
    >
      {/*
       * 页体必须是一个子组件：Menu 的 children 在打开那一下构造一次，写在 children 里的信号读取
       * 不跟随变化（换页因此会冻住）。子组件自己的绑定才跟着 pane() 走。
       */}
      <ModelBody
        pane={pane}
        level={props.level}
        model={props.model}
        band={band}
        name={name}
        onSelect={props.onSelect}
      />
    </AppMenu>
  )
}

function ModelBody(props: {
  readonly pane: Signal<Pane>
  readonly level: () => SessionConfigControl | undefined
  readonly model: () => SessionConfigControl | undefined
  readonly band: () => string | undefined
  readonly name: () => string | undefined
  readonly onSelect: (controlId: string, value: string) => void
}) {
  /* 三元写在这里是绑定：pane() 一变就整段重建（If 会把旧分支冻住，换页正需要重建）。 */
  return (
    <>
      {props.pane() === 'model' && props.model() !== undefined ? (
        <ModelPane model={props.model() as SessionConfigControl} onSelect={props.onSelect} />
      ) : props.level() === undefined ? null : (
        <BandPane
          level={props.level() as SessionConfigControl}
          band={props.band() ?? (props.level() as SessionConfigControl).current}
          name={props.name()}
          hasModel={props.model() !== undefined}
          onOpenModel={() => props.pane.set('model')}
          onSelect={props.onSelect}
        />
      )}
    </>
  )
}

/* 档位页：两行字整块居中（模型名长短差得远，逐行居中会让档位名左右跳）+ 铁轨。 */
function BandPane(props: {
  readonly level: SessionConfigControl
  readonly band: string
  readonly name: string | undefined
  readonly hasModel: boolean
  readonly onOpenModel: () => void
  readonly onSelect: (controlId: string, value: string) => void
}) {
  return (
    <View style={{ width: '100%', paddingTop: 4, paddingHorizontal: 4, paddingBottom: 8, gap: 12 }}>
      <View
        testID="composer-model-head"
        role={props.hasModel ? 'button' : undefined}
        accessibilityLabel={props.hasModel ? '切换模型' : undefined}
        onPress={props.hasModel ? props.onOpenModel : undefined}
        hoverStyle={props.hasModel ? { backgroundColor: color('menu-hover') } : undefined}
        style={{
          alignSelf: 'center',
          alignItems: 'center',
          gap: 0,
          paddingVertical: 4,
          paddingHorizontal: 6,
          borderRadius: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ fontSize: 15, lineHeight: 18, fontWeight: '600', color: color('cp-model-level-ink') }}>
            {props.band}
          </Text>
          {props.hasModel ? <Icon name="ChevronRight" color={color('cp-model-quiet-ink')} size={14} /> : null}
        </View>
        {props.name === undefined ? null : (
          <Text style={{ fontSize: 12, lineHeight: 15, color: color('cp-model-name-ink') }}>{props.name}</Text>
        )}
      </View>

      <Rail level={props.level} onSelect={props.onSelect} />
    </View>
  )
}

/* 铁轨：填充 + 档位点 + 滑块 + 一层透明命中面（点按 / 按住横拖都反解到最近的档位）。 */
function Rail(props: {
  readonly level: SessionConfigControl
  readonly onSelect: (controlId: string, value: string) => void
}) {
  const count = props.level.choices.length
  const at = Math.max(
    0,
    props.level.choices.findIndex((choice) => choice.value === props.level.current),
  )
  const pick = (position: number) => {
    const next = props.level.choices[position]
    if (next === undefined || next.value === props.level.current) return
    props.onSelect(props.level.id, next.value)
  }
  const selectAt = (x: number) => {
    pick(levelAt(x, count))
  }

  /*
   * 点一下按落点反解到最近档位；按住拖动期间 `onMouseMove` 带着按下的左键连续反解
   * （不靠会延迟约 100ms 的 onPressDown，否则它会在拖动末尾把落点拉回按下时的中点）。
   */
  return (
    <View
      testID="composer-model-rail"
      accessibilityLabel={props.level.label}
      accessibilityValue={{ min: 0, max: count - 1, now: at }}
      onMouseMove={(event) => {
        if (event.pressedButton === 'left') selectAt(event.position.x)
      }}
      onPress={(event) => selectAt(event.position.x)}
      style={{
        width: RAIL_WIDTH,
        height: RAIL,
        alignSelf: 'center',
        borderRadius: 999,
        backgroundColor: color('cp-model-rail-face'),
        cursor: 'pointer',
      }}
    >
      {/* 填充：从起点到当前档位点的位置（中心落点），用子 View 画。 */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: stopOffset(at, count),
          borderRadius: 999,
          backgroundColor: color('cp-model-rail-fill'),
          transitionProperty: 'all',
          transitionDuration: 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      />

      <Each of={props.level.choices} key={(choice) => choice.value}>
        {(_choice, index) => (
          <View
            style={{
              position: 'absolute',
              top: '50%',
              left: stopOffset(index(), count),
              width: DOT,
              height: DOT,
              marginLeft: -DOT / 2,
              marginTop: -DOT / 2,
              borderRadius: 999,
              pointerEvents: 'none',
              backgroundColor:
                index() <= at ? 'rgb(255 255 255 / 30%)' : 'color-mix(in srgb, #c3c3c3 26%, transparent)',
            }}
          />
        )}
      </Each>

      {/* 滑块：白面、1px 淡边、轻影；中心落在档位点上。 */}
      <View
        style={{
          position: 'absolute',
          top: '50%',
          left: stopOffset(at, count),
          width: THUMB,
          height: THUMB,
          marginLeft: -THUMB / 2,
          marginTop: -THUMB / 2,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: color('cp-model-thumb-edge'),
          backgroundColor: color('cp-model-thumb-face'),
          boxShadow: raw('cp-model-thumb-lift'),
          transitionProperty: 'all',
          transitionDuration: 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      />
    </View>
  )
}

/* 200 = 面板 224 − 两侧留白 24（DOM 版：cp-model-panel − cp-model-panel-pad × 2）。 */
const RAIL_WIDTH = PANEL - PANEL_PAD * 2

/* 指针落点反解到最近的档位：中心落在行程上，两端取边界档。 */
function levelAt(x: number, count: number): number {
  const travel = RAIL_WIDTH - THUMB
  const ratio = (x - THUMB / 2) / travel
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))))
}

/* 轨道两端各留半个滑块：档位点、滑块中心与填充终点是同一条式子。 */
function stopOffset(position: number, count: number): number {
  const span = count - 1
  const ratio = span > 0 ? position / span : 0
  return THUMB / 2 + ratio * (RAIL_WIDTH - THUMB)
}

/* 模型清单页：一行一个模型（29 高），当前打勾；超过 10 行在页里滚。 */
function ModelPane(props: {
  readonly model: SessionConfigControl
  readonly onSelect: (controlId: string, value: string) => void
}) {
  return (
    <View style={{ width: '100%', paddingVertical: 6 }}>
      {/* 模型列表限高：最多 10 行（cp-model-list-rows × cp-model-item-row = 290）之内，超出在列表里上下滚。 */}
      <Scroll testID="composer-model-list" style={{ maxHeight: 290 }}>
        <Each of={props.model.choices} key={(choice) => choice.value}>
          {(choice) => (
            <AppMenuItem
              testID={`model-option-${choice().value}`}
              onSelect={() => {
                if (choice().value !== props.model.current) props.onSelect(props.model.id, choice().value)
              }}
            >
              <Text
                style={{ flexShrink: 1, fontSize: 14, lineHeight: 19, numberOfLines: 1, color: color('foreground') }}
              >
                {choice().label}
              </Text>
              <View style={{ flex: 1 }} />
              {choice().value === props.model.current ? <Icon name="Check" color={color('foreground')} /> : null}
            </AppMenuItem>
          )}
        </Each>
      </Scroll>
    </View>
  )
}
