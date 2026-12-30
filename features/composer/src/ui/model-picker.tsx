import { Icon } from '@poietica/design-system'
import {
  effect,
  LayoutAnimation,
  type LayoutAnimationConfig,
  linkedSignal,
  reduceMotion,
  Scroll,
  type Signal,
  signal,
  Text,
  token,
  untracked,
  View,
} from 'nsh'
import { Button, DropdownMenu, DropdownMenuItem } from 'nsh-ui'
import { chosen, type SessionConfigControl, sessionControlRows } from './controls'
import { modelChoiceGroups, modelDisplayLabel } from './model-groups'

const PANEL = 224
const PANEL_PAD = 12
const RAIL = 24
const THUMB = 28
const DOT = 4
const PANE_MOVE_MS = 200
const PANE_CREATE_MS = 151
const PANE_CREATE_DELAY_MS = 49
const PANE_DELETE_MS = 84
const PANE_EASE: [number, number, number, number] = [0.2, 0, 0, 1]
/* 弹层高度与页一起补间，面板本体和内容才是同一个动作。 */
const PANE_LAYOUT: LayoutAnimationConfig = {
  duration: PANE_MOVE_MS,
  create: { type: 'linear', property: 'opacity', duration: PANE_CREATE_MS, delay: PANE_CREATE_DELAY_MS },
  update: { type: 'bezier', duration: PANE_MOVE_MS, bezier: PANE_EASE },
  delete: { type: 'linear', property: 'opacity', duration: PANE_DELETE_MS },
}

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
  return <If when={level() ?? model()}>{(_held) => <ModelMenu {...props} level={level} model={model} />}</If>
}

function ModelMenu(
  props: ModelPickerProps & {
    readonly level: () => SessionConfigControl | undefined
    readonly model: () => SessionConfigControl | undefined
  },
) {
  const open = linkedSignal(() => {
    const request = props.openRequest?.() ?? null
    return request !== null && !untracked(() => props.pending())
  })
  const pane = linkedSignal<Pane>(() => props.openRequest?.()?.pane ?? 'level')
  const band = () => (props.level() === undefined ? undefined : chosen(props.level() as SessionConfigControl))
  const name = () => (props.model() === undefined ? undefined : chosen(props.model() as SessionConfigControl))

  return (
    <DropdownMenu
      testID="composer-model-menu"
      open={open()}
      onOpenChange={(event) => {
        if (props.pending()) return
        if (event.open) pane.set('level')
        open.set(event.open)
      }}
      placement="top"
      align="end"
      contentClass="shadow-model-panel-lift dark:shadow-model-panel-lift-dark"
      contentStyle={{
        width: PANEL,
        padding: 4,
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: token('cp-model-panel-edge'),
        backgroundColor: token('menu'),
      }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="composer-model"
          accessibilityLabel="模型与思考档位"
          accessibilityState={{ expanded: open(), disabled: props.pending() }}
          hoverStyle={{ backgroundColor: token('cp-input-hover') }}
          style={{
            height: token('cp-model-pill'),
            maxWidth: '100%',
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: token('cp-model-pill-gap'),
            paddingHorizontal: token('cp-model-pill-pad'),
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: open() ? token('cp-input-hover') : 'transparent',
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
                color: token('cp-model-pill-ink'),
              }}
            >
              {name()}
            </Text>
          )}
          {band() === undefined ? null : (
            <Text
              testID="composer-model-band"
              style={{ flexShrink: 0, fontSize: 14, lineHeight: 19, color: token('cp-model-pill-level-ink') }}
            >
              {band()}
            </Text>
          )}
        </Button>
      }
    >
      <ModelBody
        pane={pane}
        level={props.level}
        model={props.model}
        band={band}
        name={name}
        onSelect={props.onSelect}
      />
    </DropdownMenu>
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
  const switching = signal(false)
  let switchTimer: ReturnType<typeof setTimeout> | undefined
  effect(() => {
    return () => {
      if (switchTimer !== undefined) clearTimeout(switchTimer)
    }
  })
  function switchPane(next: Pane): void {
    if (props.pane() === next) return
    if (!reduceMotion()) LayoutAnimation.configureNext(PANE_LAYOUT)
    if (switchTimer !== undefined) clearTimeout(switchTimer)
    switching.set(true)
    switchTimer = setTimeout(() => {
      switchTimer = undefined
      switching.set(false)
    }, PANE_MOVE_MS)
    props.pane.set(next)
  }

  return (
    <View style={{ width: '100%' }}>
      {props.pane() === 'model' && props.model() !== undefined ? (
        <ModelPane model={props.model() as SessionConfigControl} switching={switching} onSelect={props.onSelect} />
      ) : props.level() === undefined ? null : (
        <BandPane
          level={props.level() as SessionConfigControl}
          band={props.band() ?? (props.level() as SessionConfigControl).current}
          name={props.name()}
          modelValue={props.model()?.current}
          hasModel={props.model() !== undefined}
          switching={switching}
          onOpenModel={() => switchPane('model')}
          onSelect={props.onSelect}
        />
      )}
    </View>
  )
}

function BandPane(props: {
  readonly level: SessionConfigControl
  readonly band: string
  readonly name: string | undefined
  readonly modelValue: string | undefined
  readonly hasModel: boolean
  readonly switching: () => boolean
  readonly onOpenModel: () => void
  readonly onSelect: (controlId: string, value: string) => void
}) {
  const subtitle = () => (props.name === undefined ? undefined : modelDisplayLabel(props.modelValue ?? '', props.name))
  return (
    <View style={{ width: '100%', paddingTop: 4, paddingHorizontal: 4, paddingBottom: 8, gap: 12 }}>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="composer-model-head"
        disabled={!props.hasModel}
        accessibilityLabel={props.hasModel ? '切换模型' : undefined}
        onPress={props.onOpenModel}
        hoverStyle={props.hasModel && !props.switching() ? { backgroundColor: token('menu-hover') } : undefined}
        style={{
          alignSelf: 'center',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0,
          paddingVertical: 4,
          paddingHorizontal: 6,
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ fontSize: 15, lineHeight: 18, fontWeight: '600', color: token('cp-model-level-ink') }}>
            {props.band}
          </Text>
          {props.hasModel ? <Icon name="ChevronRight" color={token('cp-model-quiet-ink')} size={14} /> : null}
        </View>
        {subtitle() === undefined ? null : (
          <View>
            <Text style={{ fontSize: 12, lineHeight: 15, color: token('cp-model-name-ink') }}>{subtitle()}</Text>
          </View>
        )}
      </Button>

      <Rail level={props.level} onSelect={props.onSelect} />
    </View>
  )
}

function Rail(props: {
  readonly level: SessionConfigControl
  readonly onSelect: (controlId: string, value: string) => void
}) {
  const count = (): number => props.level.choices.length
  const at = (): number =>
    Math.max(
      0,
      props.level.choices.findIndex((choice) => choice.value === props.level.current),
    )
  const pick = (position: number) => {
    const next = props.level.choices[position]
    if (next === undefined || next.value === props.level.current) return
    props.onSelect(props.level.id, next.value)
  }
  const selectAt = (x: number) => {
    pick(levelAt(x, count()))
  }

  return (
    <View
      testID="composer-model-rail"
      accessibilityLabel={props.level.label}
      accessibilityValue={{ min: 0, max: count() - 1, now: at() }}
      onMouseMove={(event) => {
        if (event.pressedButton === 'left') selectAt(event.position.x)
      }}
      onPress={(event) => selectAt(event.position.x)}
      style={{
        width: RAIL_WIDTH,
        height: RAIL,
        alignSelf: 'center',
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('cp-model-rail-face'),
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          /* 填充延到滑块右缘，避免窄盒圆角被压小后在滑块左侧露出蓝边。 */
          width: stopOffset(at(), count()) + THUMB / 2,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('cp-model-rail-fill'),
          transitionProperty: 'all',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      />

      <Each of={props.level.choices} key={(choice) => choice.value}>
        {(_choice, index) => (
          <View
            style={{
              position: 'absolute',
              top: '50%',
              left: stopOffset(index(), count()),
              width: DOT,
              height: DOT,
              marginLeft: -DOT / 2,
              marginTop: -DOT / 2,
              borderRadius: token('radius-full'),
              borderCurve: 'circular',
              pointerEvents: 'none',
              backgroundColor: index() <= at() ? token('model-rail-dot-on') : token('model-rail-dot-off'),
            }}
          />
        )}
      </Each>

      <View
        class="shadow-model-thumb-lift dark:shadow-model-thumb-lift-dark"
        style={{
          position: 'absolute',
          top: '50%',
          left: stopOffset(at(), count()),
          width: THUMB,
          height: THUMB,
          marginLeft: -THUMB / 2,
          marginTop: -THUMB / 2,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          borderWidth: 1,
          borderColor: token('cp-model-thumb-edge'),
          backgroundColor: token('cp-model-thumb-face'),
          transitionProperty: 'all',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      />
    </View>
  )
}

const RAIL_WIDTH = PANEL - PANEL_PAD * 2

function levelAt(x: number, count: number): number {
  const travel = RAIL_WIDTH - THUMB
  const ratio = (x - THUMB / 2) / travel
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))))
}

function stopOffset(position: number, count: number): number {
  const span = count - 1
  const ratio = span > 0 ? position / span : 0
  return THUMB / 2 + ratio * (RAIL_WIDTH - THUMB)
}

function ModelPane(props: {
  readonly model: SessionConfigControl
  readonly switching: () => boolean
  readonly onSelect: (controlId: string, value: string) => void
}) {
  const groups = () => modelChoiceGroups(props.model.choices)
  return (
    <View style={{ width: '100%', paddingVertical: 6 }}>
      {/* 面板切换期间禁滚禁悬停：高度动画进行中 Scroll 边界与 hover 态在重算，会与动画叠加成抖动。 */}
      <Scroll testID="composer-model-list" scrollable={!props.switching()} style={{ maxHeight: 290 }}>
        <Each of={groups()} key={(group) => group.key}>
          {(group) => (
            <View>
              <If when={groups().length > 1}>
                <View
                  testID={`composer-model-group-${group().key}`}
                  style={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 2 }}
                >
                  <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: '600', color: token('muted-foreground') }}>
                    {group().label}
                  </Text>
                </View>
              </If>
              <Each of={group().choices} key={(choice) => choice.value}>
                {(choice) => (
                  <DropdownMenuItem
                    testID={`model-option-${choice().value}`}
                    hoverStyle={props.switching() ? {} : undefined}
                    style={{ borderRadius: token('radius-lg') }}
                    onSelect={() => {
                      if (choice().value !== props.model.current) props.onSelect(props.model.id, choice().value)
                    }}
                  >
                    <Text
                      style={{
                        flexShrink: 1,
                        fontSize: 14,
                        lineHeight: 19,
                        numberOfLines: 1,
                        color: token('foreground'),
                      }}
                    >
                      {choice().label}
                    </Text>
                    <View style={{ flex: 1 }} />
                    {choice().value === props.model.current ? <Icon name="Check" color={token('foreground')} /> : null}
                  </DropdownMenuItem>
                )}
              </Each>
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  )
}
