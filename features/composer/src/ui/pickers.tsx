import { Icon, TextField } from '@poietica/design-system'
import { Scroll, signal, Text, token, View } from 'nsh'
import { Button, DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from 'nsh-ui'

export interface WorkspaceOption {
  readonly id: string
  readonly name: string
}

export interface WorkspacePickerProps {
  readonly currentId: string | null
  readonly choices: readonly WorkspaceOption[]
  readonly onChoose: (workspaceId: string) => void
  readonly onBrowse: () => void
}

export function WorkspacePicker(props: WorkspacePickerProps) {
  const open = signal(false)
  const query = signal('')
  const active = () => props.choices.find((choice) => choice.id === props.currentId)
  const matches = () => {
    const needle = query().trim().toLowerCase()
    if (needle === '') return props.choices
    return props.choices.filter(
      (choice) => choice.name.toLowerCase().includes(needle) || choice.id.toLowerCase().includes(needle),
    )
  }

  return (
    <DropdownMenu
      testID="composer-workspace-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        if (!event.open) query.set('')
      }}
      placement="bottom"
      align="start"
      contentStyle={{ minWidth: 216 }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="切换工作区"
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{
            height: token('cp-control'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: token('cp-control-gap'),
            paddingHorizontal: token('cp-inset'),
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
          }}
        >
          <Icon name="Folder" color={token('muted-foreground')} />
          <Text
            testID="composer-context-label"
            style={{
              flexShrink: 1,
              fontSize: 13,
              lineHeight: 19.5,
              numberOfLines: 1,
              color: active() === undefined ? token('cp-ink-subtle') : token('foreground'),
            }}
          >
            {active()?.name ?? '选择工作区'}
          </Text>
        </Button>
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
    </DropdownMenu>
  )
}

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
          borderBottomColor: token('cp-picker-rule'),
          paddingTop: 4,
          paddingHorizontal: 4,
          paddingBottom: 8,
        }}
      >
        <Icon name="Search" color={token('cp-ink-subtle')} />
        <TextField
          variant="bare"
          testID="composer-workspace-search"
          accessibilityLabel="搜索工作区"
          placeholder="搜索工作区"
          value={props.query()}
          onChange={({ value }) => props.query.set(value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: token('foreground'),
            backgroundColor: 'transparent',
          }}
        />
      </View>

      <Each of={props.matches()} key={(choice) => choice.id}>
        {(choice) => (
          <DropdownMenuItem testID={`workspace-option-${choice().id}`} onSelect={() => props.onChoose(choice().id)}>
            <Icon name="Folder" color={token('muted-foreground')} />
            <Text
              style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: token('foreground') }}
            >
              {choice().name}
            </Text>
            <View style={{ flex: 1 }} />
            {choice().id === props.currentId ? <Icon name="Check" color={token('foreground')} /> : null}
          </DropdownMenuItem>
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
            color: token('cp-ink-subtle'),
          }}
        >
          {props.choices.length === 0 ? '还没有工作区' : '没有匹配的工作区'}
        </Text>
      ) : null}

      <DropdownMenuSeparator />
      <DropdownMenuItem testID="workspace-option-add" onSelect={() => props.onBrowse()}>
        <Icon name="Plus" color={token('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>新建工作区</Text>
      </DropdownMenuItem>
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
  const label = (): string =>
    props.branch ?? (props.detachedAt === null || props.detachedAt === undefined ? '' : `分离于 ${props.detachedAt}`)

  return (
    <DropdownMenu
      testID="composer-branch-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        query.set('')
        if (event.open) props.onRefresh?.()
      }}
      placement="bottom"
      align="start"
      contentStyle={{ minWidth: 216 }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="composer-branch"
          accessibilityLabel="切换分支"
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{
            height: token('cp-control'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: token('cp-control-gap'),
            paddingHorizontal: token('cp-inset'),
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
          }}
        >
          <Icon name="GitBranch" color={token('muted-foreground')} />
          <Text style={{ maxWidth: 168, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: token('foreground') }}>
            {label()}
          </Text>
        </Button>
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
    </DropdownMenu>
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
          borderBottomColor: token('cp-picker-rule'),
          paddingTop: 4,
          paddingHorizontal: 4,
          paddingBottom: 8,
        }}
      >
        <Icon name="Search" color={token('cp-ink-subtle')} />
        <TextField
          variant="bare"
          testID="composer-branch-search"
          accessibilityLabel="搜索或新建分支"
          placeholder="搜索或新建分支"
          value={props.query()}
          onChange={({ value }) => props.query.set(value)}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            color: token('foreground'),
            backgroundColor: 'transparent',
          }}
        />
      </View>

      <Scroll style={{ maxHeight: 168 }}>
        <Each of={props.matches()} key={(name) => name}>
          {(name) => (
            <DropdownMenuItem
              testID={`branch-option-${name()}`}
              disabled={props.busy}
              onSelect={() => props.onSwitch(name())}
            >
              <Icon name="GitBranch" color={token('muted-foreground')} />
              <Text
                style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: token('foreground') }}
              >
                {name()}
              </Text>
              <View style={{ flex: 1 }} />
              {name() === props.branch ? <Icon name="Check" color={token('foreground')} /> : null}
            </DropdownMenuItem>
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
              color: token('cp-ink-subtle'),
            }}
          >
            没有匹配的分支。
          </Text>
        ) : null}
      </Scroll>

      <DropdownMenuSeparator />
      <DropdownMenuItem
        testID="branch-option-create"
        disabled={!props.creatable() || props.busy}
        onSelect={() => props.onCreate(props.draft())}
      >
        <Icon name="Plus" color={token('muted-foreground')} />
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>
          {props.creatable() ? `创建并检出「${props.draft()}」` : '创建并检出新分支…'}
        </Text>
      </DropdownMenuItem>
    </>
  )
}
