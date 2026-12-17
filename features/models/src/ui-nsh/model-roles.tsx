import {
  CollapsePanel,
  color,
  hairline,
  Icon,
  SettingsGroup,
  SettingsRow,
  SettingsSelect,
  Spinner,
} from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'

/*
 * 「模型」组（照 models/src/ui/model-roles-group.tsx 与 models-settings.css 的 model-roles 段）：
 * 默认模型一行；其余 omp 角色收进「按用途指定」折叠条（标题 + 说明 + 右侧「已指定 N 项」+ 180° 箭头），
 * 展开后按「对话与任务 / 专用能力」两节排。清单、名字、候选、没配时的去向全由 Core 问 omp，这里不自列角色。
 */

export interface ModelRoleCandidateView {
  readonly selector: string
  readonly label: string
}

export interface ModelRoleView {
  readonly role: string
  readonly name: string
  readonly description: string | null
  readonly section: 'chat' | 'kind'
  readonly selector: string | null
  readonly candidates: readonly ModelRoleCandidateView[]
  readonly fallback:
    | { readonly kind: 'role'; readonly role: string }
    | { readonly kind: 'conversation' }
    | { readonly kind: 'auto'; readonly model: string | null }
}

export interface ModelRolesCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

const UNSET = '__unset__'
const DEFAULT_ROLE = 'default'

export class ModelRolesSession {
  readonly roles = signal<readonly ModelRoleView[] | null>(null)
  readonly #core: ModelRolesCore
  #closed = false

  constructor(core: ModelRolesCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(): Promise<void> {
    try {
      const result = await this.#core.request<{ roles: readonly ModelRoleView[] }>('models.roles')
      if (!this.#closed) this.roles.set(result.roles)
    } catch {
      /* 读不到就收起占位（别让它永远空着）；已经有旧数据时保留旧数据。 */
      if (!this.#closed) this.roles.update((previous) => previous ?? [])
    }
  }

  async setRole(role: string, selector: string | null): Promise<void> {
    this.roles.update((all) => (all ?? []).map((entry) => (entry.role === role ? { ...entry, selector } : entry)))
    try {
      await this.#core.request('models.setRole', { role, selector })
      await this.load()
    } catch {
      /* 写失败回到盘上的事实。 */
      await this.load()
    }
  }
}

export function ModelRolesGroup(props: { readonly session: ModelRolesSession }) {
  const session = props.session
  const open = signal(false)

  effect(() => {
    void session.load()
  })

  const roles = () => session.roles()
  const nameOf = (role: string) => roles()?.find((entry) => entry.role === role)?.name ?? role
  const others = () =>
    (roles() ?? []).filter(
      (entry) => entry.role !== DEFAULT_ROLE && (entry.selector !== null || entry.candidates.length > 0),
    )
  const chat = () => others().filter((entry) => entry.section === 'chat')
  const kind = () => others().filter((entry) => entry.section === 'kind')
  const assigned = () => others().filter((entry) => entry.selector !== null).length
  const primary = () => roles()?.find((entry) => entry.role === DEFAULT_ROLE)

  /*
   * 加载态与内容态写在**同一个 JSX 的三元里**，不用组件顶层的 `if (…) return`：
   * nsh 的组件体只跑一次，提前 return 的那一支不随信号重渲染（真实踩过：永远停在加载态）。
   */
  return (
    <SettingsGroup title="模型">
      <View>
        {roles() === null ? (
          <SettingsRow label="默认模型" description="新对话使用的模型">
            <Spinner size={14} color={color('muted-foreground')} />
          </SettingsRow>
        ) : null}
        {primary() === undefined ? null : <DefaultRow role={primary() ?? null} nameOf={nameOf} session={session} />}
        {others().length === 0 ? null : (
          <View>
            <View
              testID="model-roles-toggle"
              role="button"
              focusable
              accessibilityLabel="按用途指定"
              accessibilityState={{ expanded: open() }}
              onPress={() => open.set(!open())}
              hoverStyle={{ backgroundColor: color('accent') }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                paddingVertical: 11,
                paddingHorizontal: 14,
              }}
            >
              <View style={{ flexShrink: 1, gap: 2 }}>
                <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '500', color: color('foreground') }}>
                  按用途指定
                </Text>
                <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>
                  为快速任务、深度思考、子任务等单独选择模型
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {assigned() > 0 ? (
                  <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                    {`已指定 ${String(assigned())} 项`}
                  </Text>
                ) : null}
                <View
                  style={{
                    rotate: open() ? 180 : 0,
                    transitionProperty: 'transform',
                    transitionDuration: '140ms',
                    transitionTimingFunction: 'ease',
                  }}
                >
                  <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
                </View>
              </View>
            </View>

            <CollapsePanel open={open} testID="model-roles-panel">
              {() => (
                <View>
                  <RoleSection title="对话与任务" roles={chat()} nameOf={nameOf} session={session} />
                  <RoleSection title="专用能力" roles={kind()} nameOf={nameOf} session={session} />
                </View>
              )}
            </CollapsePanel>
          </View>
        )}
      </View>
    </SettingsGroup>
  )
}

function DefaultRow(props: {
  readonly role: ModelRoleView | null
  readonly nameOf: (role: string) => string
  readonly session: ModelRolesSession
}) {
  const role = props.role
  if (role === null) return null
  if (role.candidates.length === 0 && role.selector === null) {
    return <SettingsRow label="默认模型" description="还没有可用的模型，先在「模型」页添加服务商" />
  }
  return (
    <SettingsRow label="默认模型" description="新对话使用的模型">
      <SettingsSelect
        testID="model-role-default"
        value={role.selector ?? ''}
        options={optionsOf(role, props.nameOf)}
        accessibilityLabel="默认模型"
        onChange={(value) => void props.session.setRole(role.role, value)}
      />
    </SettingsRow>
  )
}

function RoleSection(props: {
  readonly title: string
  readonly roles: readonly ModelRoleView[]
  readonly nameOf: (role: string) => string
  readonly session: ModelRolesSession
}) {
  if (props.roles.length === 0) return null
  /* 节名只作辅助技术的名字（原版是 `<section aria-label>`），不上屏。 */
  return (
    <View accessibilityLabel={props.title} style={{ position: 'relative' }}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 14,
          right: 14,
          height: hairline(),
          backgroundColor: color('settings-divider'),
          pointerEvents: 'none',
        }}
      />
      <Each of={props.roles} key={(role) => role.role}>
        {(role) => (
          <SettingsRow label={role().name} description={role().description ?? undefined}>
            <SettingsSelect
              testID={`model-role-${role().role}`}
              value={role().selector ?? UNSET}
              options={[
                { value: UNSET, label: unsetLabelOf(role(), props.nameOf) },
                ...optionsOf(role(), props.nameOf),
              ]}
              accessibilityLabel={role().name}
              onChange={(value) => void props.session.setRole(role().role, value === UNSET ? null : value)}
            />
          </SettingsRow>
        )}
      </Each>
    </View>
  )
}

/** 没配时那一项的字：照 omp 的实际去向写，不写「未设置」。 */
function unsetLabelOf(role: ModelRoleView, nameOf: (role: string) => string): string {
  switch (role.fallback.kind) {
    case 'role':
      return `跟随${nameOf(role.fallback.role)}`
    case 'conversation':
      return '跟随当前对话'
    case 'auto':
      return role.fallback.model === null ? '自动选择' : `自动（${role.fallback.model}）`
  }
}

/*
 * 候选列表 + 当前值。当前值带思考档（`provider/id:high`）时顶替同一模型那一项，名字照旧、值保留后缀；
 * `@role` 写成「跟随某角色」；其余认不出的（停用、没凭据）原样列出并标「不可用」。
 */
function optionsOf(role: ModelRoleView, nameOf: (role: string) => string) {
  const current = role.selector
  const options = role.candidates.map((candidate) => ({ value: candidate.selector, label: candidate.label }))
  if (current === null || options.some((option) => option.value === current)) return options
  const colon = current.lastIndexOf(':')
  const base = colon > current.indexOf('/') ? current.slice(0, colon) : current
  const same = options.findIndex((option) => option.value === base)
  if (same >= 0)
    return options.map((option, index) => (index === same ? { value: current, label: option.label } : option))
  const label = current.startsWith('@') ? `跟随${nameOf(current.slice(1).split(':')[0] ?? '')}` : `${current}（不可用）`
  return [{ value: current, label }, ...options]
}
