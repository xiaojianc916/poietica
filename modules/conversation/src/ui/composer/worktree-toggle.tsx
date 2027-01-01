import { errorMessageOf } from '@poietica/foundation'
import {
  branchLabel,
  LOCAL_REF_PREFIX,
  REMOTE_REF_PREFIX,
  WORKTREE_NAME_PREFIX,
  type WorktreeBaseBranch,
  type WorktreeBases,
  type WorktreeUiCheckout,
} from '@poietica/product-model/worktree'
import { Icon, TextField } from '@poietica/ui/controls'
import { effect, Scroll, signal, Text, token, View } from 'nsh'
import { Button, Checkbox, DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, Tooltip } from 'nsh-ui'
import { WorktreeNameDialog, type WorktreeRequestResult } from './worktree-name-dialog'

export interface ComposerWorktreeProps {
  readonly checkout: () => WorktreeUiCheckout
  readonly request: () => { readonly from: string | null; readonly name: string | null } | null
  readonly prefix: () => boolean
  readonly bases: (query: string, signal: AbortSignal) => Promise<WorktreeBases>
  readonly onToggle: (checked: boolean) => void
  readonly onChooseBase: (ref: string) => void
  readonly onSubmitName: (name: string | null) => Promise<WorktreeRequestResult>
  readonly onPrefixChange: (prefixed: boolean) => void
}

interface BaseRow {
  readonly branch: WorktreeBaseBranch
  readonly remote?: string
  readonly tag?: string
}

function refOf(from: string | null): string | null {
  return from === null || from.startsWith('refs/') ? from : `${LOCAL_REF_PREFIX}${from}`
}

function baseTextOf(from: string | null): string {
  return from === null ? '基于当前 HEAD' : `基于 ${branchLabel(from)}`
}

function namedTipOf(name: string, from: string | null): string {
  return from === null ? `新分支 ${name}，基于当前 HEAD` : `新分支 ${name}，基于 ${branchLabel(from)}`
}

function nameParts(
  branch: WorktreeBaseBranch,
  remote: string | undefined,
): { readonly prefix: string; readonly rest: string } {
  return remote !== undefined && branch.ref.startsWith(REMOTE_REF_PREFIX)
    ? { prefix: `${remote}/`, rest: branch.name.slice(remote.length + 1) }
    : { prefix: '', rest: branch.name }
}

export function WorktreeToggle(props: { readonly worktree: ComposerWorktreeProps }) {
  const naming = signal(false)
  const checkout = (): WorktreeUiCheckout => props.worktree.checkout()
  const request = (): { readonly from: string | null; readonly name: string | null } | null => props.worktree.request()
  const currentRef = (): string | null => {
    const value = checkout()
    if (value.state !== 'ready' || value.checkout.branch === null) return null
    return `${LOCAL_REF_PREFIX}${value.checkout.branch}`
  }
  const from = (): string | null => request()?.from ?? currentRef()
  const name = (): string | null => request()?.name ?? null
  const requested = (): boolean => request() !== null
  return (
    <If when={checkout().state === 'ready'}>
      <View testID="composer-worktree" style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 }}>
        <If
          when={requested()}
          else={
            <CurrentBranchChip
              label={() => {
                const value = checkout()
                if (value.state !== 'ready') return ''
                return (
                  value.checkout.branch ??
                  (value.checkout.commit === null ? '未在分支上' : `未在分支上 · ${value.checkout.commit}`)
                )
              }}
              tip={() => {
                const value = checkout()
                if (value.state !== 'ready') return ''
                return value.checkout.branch === null ? `当前不在分支上` : `当前分支：${value.checkout.branch}`
              }}
            />
          }
        >
          <WorktreeMenu worktree={props.worktree} from={from} name={name} openNaming={() => naming.set(true)} />
        </If>
        <View
          tooltip={
            <Tooltip>在独立的工作树中运行本对话：发送后基于所选分支新建分支，修改和提交不影响工作区目录</Tooltip>
          }
        >
          <Checkbox
            testID="composer-worktree-toggle"
            size="sm"
            checked={requested()}
            disabled={checkout().state !== 'ready'}
            onChange={({ checked }) => props.worktree.onToggle(checked)}
            class="h-auto px-1 font-normal"
            labelClass="items-center gap-1.5"
          >
            <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('muted-foreground') }}>新建工作树</Text>
          </Checkbox>
        </View>
        {naming() && requested() ? (
          <WorktreeNameDialog
            mode="name"
            initial={name()}
            prefix={WORKTREE_NAME_PREFIX}
            prefixChoice={props.worktree.prefix}
            onPrefixChoice={(prefixed) => props.worktree.onPrefixChange(prefixed)}
            from={from()}
            named={name() !== null}
            submit={(next) => props.worktree.onSubmitName(next)}
            close={() => naming.set(false)}
          />
        ) : null}
      </View>
    </If>
  )
}

function CurrentBranchChip(props: { readonly label: () => string; readonly tip: () => string }) {
  return (
    <View
      testID="composer-worktree-current"
      tooltip={<Tooltip>{props.tip()}</Tooltip>}
      accessibilityLabel={props.tip()}
      style={{
        height: token('cp-control'),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
      }}
    >
      <Icon name="GitBranch" color={token('muted-foreground')} />
      <Text
        style={{ maxWidth: 168, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: token('muted-foreground') }}
      >
        {props.label()}
      </Text>
    </View>
  )
}

function WorktreeMenu(props: {
  readonly worktree: ComposerWorktreeProps
  readonly from: () => string | null
  readonly name: () => string | null
  readonly openNaming: () => void
}) {
  const open = signal(false)
  const query = signal('')
  const loading = signal(false)
  const failure = signal<string | null>(null)
  const listing = signal<WorktreeBases | null>(null)
  const retry = signal(0)
  const chosen = (): string | null => refOf(props.from())
  const close = (): void => {
    open.set(false)
    query.set('')
  }
  effect(() => {
    if (!open()) return
    const needle = query()
    retry()
    const controller = new AbortController()
    loading.set(true)
    failure.set(null)
    const timer = setTimeout(
      () => {
        void props.worktree
          .bases(needle, controller.signal)
          .then((result) => {
            if (controller.signal.aborted) return
            listing.set(result)
            loading.set(false)
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return
            failure.set(errorMessageOf(error))
            loading.set(false)
          })
      },
      needle === '' ? 0 : 150,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  })
  const rows = (): {
    readonly pinned: readonly BaseRow[]
    readonly local: readonly BaseRow[]
    readonly remotes: readonly {
      readonly name: string
      readonly repository: string | null
      readonly rows: readonly BaseRow[]
    }[]
  } => {
    const value = listing()
    if (value === null) return { pinned: [], local: [], remotes: [] }
    return {
      pinned: [
        ...(value.current === null ? [] : [{ branch: value.current, tag: '当前分支' }]),
        ...value.defaults.map(({ remote, ...branch }) => ({ branch, remote, tag: '远程默认' })),
      ],
      local: value.local.map((branch) => ({ branch })),
      remotes: value.remotes.map((remote) => ({
        name: remote.name,
        repository: remote.repository,
        rows: remote.branches.map((branch) => ({ branch, remote: remote.name })),
      })),
    }
  }
  const empty = (): boolean => {
    const value = rows()
    return (
      value.pinned.length === 0 && value.local.length === 0 && value.remotes.every((remote) => remote.rows.length === 0)
    )
  }
  const pick = (ref: string): void => {
    close()
    if (ref !== chosen()) props.worktree.onChooseBase(ref)
  }
  const openNaming = (): void => {
    close()
    props.openNaming()
  }
  const baseTitle = (): string => {
    const currentName = props.name()
    return currentName === null ? baseTextOf(props.from()) : namedTipOf(currentName, props.from())
  }
  return (
    <DropdownMenu
      testID="composer-worktree-base-menu"
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        if (!event.open) {
          query.set('')
          listing.set(null)
          failure.set(null)
          loading.set(false)
        }
      }}
      placement="bottom"
      align="end"
      contentStyle={{ minWidth: 300, maxWidth: 380 }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="composer-worktree-base"
          accessibilityLabel={baseTitle()}
          tooltip={<Tooltip>{baseTitle()}</Tooltip>}
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{
            height: token('cp-control'),
            maxWidth: 280,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 8,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
          }}
        >
          {props.name() === null ? (
            <Text
              style={{ flexShrink: 1, fontSize: 13, lineHeight: 19.5, numberOfLines: 1, color: token('foreground') }}
            >
              {baseTextOf(props.from())}
            </Text>
          ) : (
            <>
              <Text
                style={{
                  flexShrink: 1,
                  minWidth: 32,
                  fontSize: 13,
                  lineHeight: 19.5,
                  numberOfLines: 1,
                  color: token('foreground'),
                }}
              >
                {props.name() ?? ''}
              </Text>
              <Text
                style={{
                  flexShrink: 4,
                  fontSize: 13,
                  lineHeight: 19.5,
                  numberOfLines: 1,
                  color: token('cp-ink-subtle'),
                }}
              >
                {props.from() === null ? '· 当前 HEAD' : `· ${baseTextOf(props.from())}`}
              </Text>
            </>
          )}
          <Icon name="ChevronDown" color={token('cp-ink-subtle')} size={12} />
        </Button>
      }
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginHorizontal: 4,
          marginBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: token('cp-picker-rule'),
          paddingHorizontal: 4,
          paddingTop: 4,
          paddingBottom: 8,
        }}
      >
        <Icon name="Search" color={token('cp-ink-subtle')} />
        <TextField
          variant="bare"
          testID="composer-worktree-search"
          accessibilityLabel="搜索分支"
          placeholder="搜索分支"
          value={query()}
          onChange={({ value }) => query.set(value)}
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
      <Scroll style={{ maxHeight: 260 }}>
        <If
          when={failure() === null && listing() !== null && !empty()}
          else={
            <View
              style={{ paddingHorizontal: 8, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              {failure() !== null ? (
                <>
                  <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>
                    无法读取分支
                  </Text>
                  <Button
                    size="sm"
                    variant="outline"
                    testID="composer-worktree-retry"
                    onPress={() => retry.update((value) => value + 1)}
                  >
                    重试
                  </Button>
                </>
              ) : (
                <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>
                  {listing() === null || loading() ? '正在读取分支…' : '没有匹配的分支'}
                </Text>
              )}
            </View>
          }
        >
          <If when={rows().pinned.length > 0}>
            <Each of={rows().pinned} key={(row) => row.branch.ref}>
              {(row) => <BranchRow row={row} selected={refOf(row().branch.ref) === chosen()} pick={pick} />}
            </Each>
          </If>
          <If when={rows().local.length > 0}>
            <Text
              style={{
                paddingHorizontal: 8,
                paddingTop: 6,
                paddingBottom: 4,
                fontSize: 11,
                lineHeight: 15,
                color: token('cp-ink-subtle'),
              }}
            >
              本地分支
            </Text>
            <Each of={rows().local} key={(row) => row.branch.ref}>
              {(row) => <BranchRow row={row} selected={refOf(row().branch.ref) === chosen()} pick={pick} />}
            </Each>
          </If>
          <Each of={rows().remotes} key={(remote) => remote.name}>
            {(remote) => (
              <If when={remote().rows.length > 0}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'baseline',
                    gap: 8,
                    paddingHorizontal: 8,
                    paddingTop: 6,
                    paddingBottom: 4,
                  }}
                >
                  <Text style={{ fontSize: 11, lineHeight: 15, color: token('cp-ink-subtle') }}>
                    远程 · {remote().name}
                  </Text>
                  {remote().repository === null ? null : (
                    <Text
                      style={{
                        marginLeft: 'auto',
                        fontSize: 11,
                        lineHeight: 15,
                        color: token('cp-ink-subtle'),
                        numberOfLines: 1,
                      }}
                    >
                      {remote().repository ?? ''}
                    </Text>
                  )}
                </View>
                <Each of={remote().rows} key={(row) => row.branch.ref}>
                  {(row) => <BranchRow row={row} selected={refOf(row().branch.ref) === chosen()} pick={pick} />}
                </Each>
              </If>
            )}
          </Each>
        </If>
      </Scroll>
      <DropdownMenuSeparator />
      <DropdownMenuItem testID="composer-worktree-name-entry" onSelect={openNaming}>
        <Icon name={props.name() === null ? 'Plus' : 'Pencil'} color={token('muted-foreground')} size={14} />
        <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>
          {props.name() === null ? '指定新分支名称…' : '新分支名称'}
        </Text>
        <Text
          style={{ marginLeft: 'auto', fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle'), numberOfLines: 1 }}
        >
          {props.name() ?? '自动命名'}
        </Text>
      </DropdownMenuItem>
    </DropdownMenu>
  )
}

function BranchRow(props: {
  readonly row: () => BaseRow
  readonly selected: boolean
  readonly pick: (ref: string) => void
}) {
  const parts = () => nameParts(props.row().branch, props.row().remote)
  return (
    <DropdownMenuItem
      testID={`composer-worktree-base-${props.row().branch.name}`}
      onSelect={() => props.pick(props.row().branch.ref)}
    >
      <Icon name="GitBranch" color={token('muted-foreground')} size={14} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        <Text style={{ flexShrink: 0, fontSize: 13, lineHeight: 19.5, color: token('cp-ink-subtle') }}>
          {parts().prefix}
        </Text>
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 19.5,
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {parts().rest}
        </Text>
        {props.row().tag === undefined ? null : (
          <Text
            style={{
              marginLeft: 6,
              paddingHorizontal: 5,
              fontSize: 11,
              lineHeight: 16,
              borderRadius: token('radius-sm'),
              backgroundColor: token('cp-hover'),
              color: token('muted-foreground'),
            }}
          >
            {props.row().tag ?? ''}
          </Text>
        )}
      </View>
      {props.selected ? <Icon name="Check" color={token('foreground')} size={14} /> : null}
    </DropdownMenuItem>
  )
}
