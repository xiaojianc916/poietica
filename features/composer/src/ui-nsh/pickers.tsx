import { AppMenu, AppMenuItem, AppMenuSeparator, color, Icon, points } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import { Input } from 'nsh/base'

/*
 * 上下文栏的两枚选择器：项目与分支。几何照 DOM 版 workspace-picker.css / branch-picker.css
 * 与两个组件的解剖（搜索在顶、名单在中、动作在底）：
 *
 *   触发器 cp-control（32）高、cp-inset（10）左右、cp-radius（18）圆角、13 号字、悬停 cp-hover
 *   弹层   最小 216 宽、菜单那副脸（8 圆角、1px 菜单线、实心菜单底、shadow md、4 内边距）
 *   搜索栏 2/4/4 外边距、下边一条 cp-picker-rule、图标 16、13 号字、placeholder cp-placeholder
 *   行     28 高、8/8、6 圆角、字形 16、名字省略、当前那行右侧勾
 *   空态   4/8/8、12 号字、cp-ink-subtle
 *
 * 开合与搜索词都归这一层（搜索词是这一次弹层的草稿，关掉就清），外面只给数据与回调。
 */

export interface WorkspaceOption {
  readonly id: string
  readonly name: string
}

export interface WorkspacePickerProps {
  /** 当前工作区的 id（打勾按 id 比；名字只用于胶囊上的字）。 */
  readonly currentId: string | null
  readonly choices: readonly WorkspaceOption[]
  readonly onChoose: (workspaceId: string) => void
  readonly onBrowse: () => void
}

export function WorkspacePicker(props: WorkspacePickerProps) {
  const open = signal(false)
  const query = signal('')
  /* 当前那一项：胶囊上的字取它的名字（id 缺席时退回「选择项目」）。 */
  const active = () => props.choices.find((choice) => choice.id === props.currentId)
  const matches = () => {
    const needle = query().trim().toLowerCase()
    if (needle === '') return props.choices
    return props.choices.filter(
      (choice) => choice.name.toLowerCase().includes(needle) || choice.id.toLowerCase().includes(needle),
    )
  }

  return (
    <AppMenu
      testID="composer-workspace-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        if (!event.open) query.set('')
      }}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ minWidth: 216 }}
      trigger={
        <View
          role="button"
          accessibilityLabel="切换项目"
          hoverStyle={{ backgroundColor: color('cp-hover') }}
          style={{
            height: points('cp-control'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-control-gap'),
            paddingHorizontal: points('cp-inset'),
            borderRadius: points('cp-radius'),
          }}
        >
          <Icon name="FolderClosed" color={color('cp-ink-muted')} />
          <Text
            testID="composer-context-label"
            style={{
              flexShrink: 1,
              fontSize: 13,
              lineHeight: 19.5,
              numberOfLines: 1,
              color: active() === undefined ? color('cp-ink-subtle') : color('cp-ink'),
            }}
          >
            {active()?.name ?? '选择项目'}
          </Text>
        </View>
      }
    >
      <WorkspaceBody
        matches={matches}
        query={query}
        currentId={props.currentId}
        choices={props.choices}
        onChoose={(workspaceId) => {
          open.set(false)
          query.set('')
          props.onChoose(workspaceId)
        }}
        onBrowse={() => {
          open.set(false)
          query.set('')
          props.onBrowse()
        }}
      />
    </AppMenu>
  )
}

/*
 * 弹层内容是一个子组件：Menu 的 children 在打开那一下构造一次，直接写在 children 里的
 * 信号读取不会跟随（搜索词因此会冻住）。
 */
function WorkspaceBody(props: {
  readonly matches: () => readonly WorkspaceOption[]
  readonly query: ReturnType<typeof signal<string>>
  readonly currentId: string | null
  readonly choices: readonly WorkspaceOption[]
  readonly onChoose: (workspaceId: string) => void
  readonly onBrowse: () => void
}) {
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginTop: 2,
          marginHorizontal: 4,
          marginBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: color('cp-picker-rule'),
          paddingTop: 4,
          paddingHorizontal: 4,
          paddingBottom: 8,
        }}
      >
        <Icon name="Search" color={color('cp-ink-subtle')} />
        <Input
          testID="composer-workspace-search"
          accessibilityLabel="搜索项目"
          placeholder="搜索项目…"
          value={props.query()}
          onChange={(event) => props.query.set(event.value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: color('cp-ink'),
            backgroundColor: 'transparent',
          }}
        />
      </View>

      <Each of={props.matches()} key={(choice) => choice.id}>
        {(choice) => (
          <AppMenuItem testID={`workspace-option-${choice().id}`} onSelect={() => props.onChoose(choice().id)}>
            <Icon name="FolderClosed" color={color('cp-ink-muted')} />
            <Text
              style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: color('foreground') }}
            >
              {choice().name}
            </Text>
            <View style={{ flex: 1 }} />
            {choice().id === props.currentId ? <Icon name="Check" color={color('foreground')} /> : null}
          </AppMenuItem>
        )}
      </Each>

      {props.matches().length === 0 ? (
        <Text
          style={{
            paddingTop: 4,
            paddingHorizontal: 8,
            paddingBottom: 8,
            fontSize: 12,
            lineHeight: 18,
            color: color('cp-ink-subtle'),
          }}
        >
          {props.choices.length === 0 ? '还没有项目。' : '没有匹配的项目。'}
        </Text>
      ) : null}

      <AppMenuSeparator />
      <AppMenuItem testID="workspace-option-add" onSelect={() => props.onBrowse()}>
        <Icon name="Plus" color={color('cp-ink-muted')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: color('foreground') }}>新建项目</Text>
      </AppMenuItem>
    </>
  )
}

export interface BranchPickerProps {
  readonly branch: string | null
  readonly detachedAt?: string | null
  readonly branches: readonly string[]
  readonly busy?: boolean
  readonly onSwitch: (branch: string) => void
  readonly onCreate: (branch: string) => void
  readonly onRefresh?: () => void
}

/* 分支 chip：与项目胶囊同一族几何；弹层搜索兼命名，匹配不到时底部动作变成「创建并检出」。 */
export function BranchPicker(props: BranchPickerProps) {
  const open = signal(false)
  const query = signal('')
  const draft = () => query().trim()
  const matches = () => {
    const needle = draft().toLowerCase()
    if (needle === '') return props.branches
    return props.branches.filter((name) => name.toLowerCase().includes(needle))
  }
  const creatable = () => draft().length > 0 && !props.branches.includes(draft())
  const label =
    props.branch ?? (props.detachedAt === null || props.detachedAt === undefined ? '' : `分离于 ${props.detachedAt}`)

  return (
    <AppMenu
      testID="composer-branch-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        query.set('')
        if (event.open) props.onRefresh?.()
      }}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ minWidth: 216 }}
      trigger={
        <View
          testID="composer-branch"
          role="button"
          accessibilityLabel="切换分支"
          hoverStyle={{ backgroundColor: color('cp-hover') }}
          style={{
            height: points('cp-control'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-control-gap'),
            paddingHorizontal: points('cp-inset'),
            borderRadius: points('cp-radius'),
          }}
        >
          <Icon name="GitBranch" color={color('cp-ink-muted')} />
          <Text style={{ maxWidth: 168, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: color('cp-ink') }}>
            {label}
          </Text>
        </View>
      }
    >
      <BranchBody
        query={query}
        matches={matches}
        creatable={creatable}
        draft={draft}
        branch={props.branch}
        busy={props.busy === true}
        onSwitch={(name) => {
          open.set(false)
          query.set('')
          props.onSwitch(name)
        }}
        onCreate={(name) => {
          open.set(false)
          query.set('')
          props.onCreate(name)
        }}
      />
    </AppMenu>
  )
}

function BranchBody(props: {
  readonly query: ReturnType<typeof signal<string>>
  readonly matches: () => readonly string[]
  readonly creatable: () => boolean
  readonly draft: () => string
  readonly branch: string | null
  readonly busy: boolean
  readonly onSwitch: (branch: string) => void
  readonly onCreate: (branch: string) => void
}) {
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginTop: 2,
          marginHorizontal: 4,
          marginBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: color('cp-picker-rule'),
          paddingTop: 4,
          paddingHorizontal: 4,
          paddingBottom: 8,
        }}
      >
        <Icon name="Search" color={color('cp-ink-subtle')} />
        <Input
          testID="composer-branch-search"
          accessibilityLabel="搜索或新建分支"
          placeholder="搜索或新建分支…"
          value={props.query()}
          onChange={(event) => props.query.set(event.value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: color('cp-ink'),
            backgroundColor: 'transparent',
          }}
        />
      </View>

      <View style={{ maxHeight: 168, overflow: 'hidden' }}>
        <Each of={props.matches()} key={(name) => name}>
          {(name) => (
            <AppMenuItem
              testID={`branch-option-${name()}`}
              disabled={props.busy}
              onSelect={() => props.onSwitch(name())}
            >
              <Icon name="GitBranch" color={color('cp-ink-muted')} />
              <Text
                style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: color('foreground') }}
              >
                {name()}
              </Text>
              <View style={{ flex: 1 }} />
              {name() === props.branch ? <Icon name="Check" color={color('foreground')} /> : null}
            </AppMenuItem>
          )}
        </Each>

        {props.matches().length === 0 && !props.creatable() ? (
          <Text
            style={{
              paddingTop: 4,
              paddingHorizontal: 8,
              paddingBottom: 8,
              fontSize: 12,
              lineHeight: 18,
              color: color('cp-ink-subtle'),
            }}
          >
            没有匹配的分支。
          </Text>
        ) : null}
      </View>

      <AppMenuSeparator />
      <AppMenuItem
        testID="branch-option-create"
        disabled={!props.creatable() || props.busy}
        onSelect={() => props.onCreate(props.draft())}
      >
        <Icon name="Plus" color={color('cp-ink-muted')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: color('foreground') }}>
          {props.creatable() ? `创建并检出「${props.draft()}」` : '创建并检出新分支…'}
        </Text>
      </AppMenuItem>
    </>
  )
}
