import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  BrandMark,
  Button,
  Checkbox,
  FileTree,
  FileTypeMark,
  hairline,
  Icon,
  IconButton,
  type IconName,
  Pressable,
  pathTreeItems,
  pathTreeRows,
  scrollbarTheme,
  TextField,
  Toolbar,
  Tooltip,
} from '@poietica/design-system'
import {
  Clipboard,
  effect,
  keymap,
  LayoutAnimation,
  type LayoutAnimationConfig,
  List,
  type ListRef,
  linkedSignal,
  PanResponder,
  reduceMotion,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { type DiffLineRange, type DiffStats, DiffView, type DiffViewRef } from 'nsh/base'
import type { ReviewFileView, ReviewPatchView, ReviewSession } from './review-session'

const TOOLBAR_HEIGHT = 32
const CARD_HEAD_HEIGHT = 28
const FILTER_HEIGHT = 28
const ICON_BUTTON = 24
const DIFF_ROW = 20
const DIFF_MAX = 640
const TREE_DEFAULT = 240
const TREE_MIN = 180
const TREE_MAX = 480
const SPLITTER_HIT = 8

const TREE_LAYOUT: LayoutAnimationConfig = {
  duration: 220,
  update: { type: 'bezier', bezier: [0.2, 0, 0, 1] },
}

function animateTree(update: () => void): void {
  if (!reduceMotion()) LayoutAnimation.configureNext(TREE_LAYOUT)
  update()
}

export interface ReviewDockPanelProps {
  readonly session: ReviewSession
  readonly workspaceName: string | null
  readonly commitRequest?: () => number
  readonly onSendToComposer: (text: string) => void
}

interface BaseEntry {
  readonly label: string
  readonly base: 'HEAD' | 'index' | null
  readonly separatorBefore?: boolean
}

const BASES: readonly BaseEntry[] = [
  { label: '上一轮', base: null },
  { label: '未提交', base: 'HEAD', separatorBefore: true },
  { label: '未暂存', base: null },
  { label: '已暂存', base: 'index' },
  { label: '已提交', base: null, separatorBefore: true },
  { label: '分支', base: null },
]

const MARK_LABELS: Readonly<Record<string, string>> = {
  added: '新增',
  conflicted: '冲突',
  copied: '复制',
  deleted: '删除',
  modified: '修改',
  renamed: '改名',
  untracked: '未跟踪',
}

export function ReviewDockPanel(props: ReviewDockPanelProps) {
  const session = props.session
  const query = signal('')
  const collapsedFolders = signal<ReadonlySet<string>>(new Set())
  const openFiles = signal<ReadonlySet<string>>(new Set())
  const treeOpen = signal(false)
  const treeWidth = signal(TREE_DEFAULT)
  const treeGuides = signal(false)
  const dragging = signal(false)
  const treeSelected = signal<string | null>(null)
  const listRef = signal<ListRef | null>(null)
  const wrap = signal(false)
  const wordDiff = signal(true)
  const split = signal(false)
  const ignoreWhitespace = signal(false)

  const all = () => session.files()
  const needle = (): string => query().trim().toLowerCase()
  const shown = (): readonly ReviewFileView[] => {
    const text = needle()
    const items = all()
    return text === '' ? items : items.filter((file) => file.path.toLowerCase().includes(text))
  }
  const adds = (): number => all().reduce((sum, file) => sum + file.additions, 0)
  const removes = (): number => all().reduce((sum, file) => sum + file.deletions, 0)
  const allOpen = (): boolean => all().length > 0 && openFiles().size >= all().length
  const treeShown = (): boolean => treeOpen() && shown().length > 0
  const treeColumn = (): number => (treeShown() ? treeWidth() : 0)

  const toggleFile = (path: string): void => {
    const next = new Set(openFiles())
    if (next.has(path)) next.delete(path)
    else next.add(path)
    openFiles.set(next)
  }

  const scrollToCard = (path: string): void => {
    const index = shown().findIndex((file) => file.path === path)
    if (index >= 0) listRef()?.scrollToIndex({ index, viewPosition: 0 })
  }

  const toggleTree = (): void => {
    const next = !treeOpen()
    animateTree(() => {
      treeOpen.set(next)
      if (!next) query.set('')
    })
  }

  const folderKeys = (): string[] =>
    pathTreeRows(
      shown().map((file) => file.path),
      new Set(),
    )
      .filter((row) => row.kind === 'folder')
      .map((row) => row.key)

  const expandedFolders = (): string[] => {
    const collapsed = collapsedFolders()
    return folderKeys().filter((key) => !collapsed.has(key))
  }

  const setExpandedFolders = (ids: string[]): void => {
    const keep = new Set(ids)
    collapsedFolders.set(new Set(folderKeys().filter((key) => !keep.has(key))))
  }

  effect(() => {
    const files = session.files()
    const open = openFiles()
    const patches = session.patches()
    for (const path of open) {
      if (!files.some((file) => file.path === path)) continue
      if (!patches.has(path)) void Promise.resolve().then(() => session.loadPatch(path))
    }
  })

  const phase = () => session.phase()

  return (
    <View testID="review-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If
        when={phase() === 'notARepository'}
        else={
          <If
            when={phase() === 'ready'}
            else={
              <View style={{ flex: 1, minHeight: 0 }}>
                <Note>{phase() === 'asking' ? '' : '读不到 git 变更。'}</Note>
              </View>
            }
          >
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
              <View
                style={{
                  height: TOOLBAR_HEIGHT,
                  flexShrink: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 10,
                  borderBottomWidth: hairline(),
                  borderBottomColor: dockRule(),
                }}
              >
                <BaseMenu session={session} />
                <Tally added={adds()} removed={removes()} />
                <View style={{ flex: 1 }} />
                <Toolbar accessibilityLabel="审查工具" style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                  <MoreMenu
                    session={session}
                    wrap={wrap}
                    wordDiff={wordDiff}
                    split={split}
                    ignoreWhitespace={ignoreWhitespace}
                    onRefresh={() => {
                      void session.refresh()
                    }}
                  />
                  <IconAction
                    testID="review-toggle-all"
                    icon={allOpen() ? 'FoldVertical' : 'UnfoldVertical'}
                    label={allOpen() ? '折叠全部差异' : '展开全部差异'}
                    onPress={() => {
                      if (allOpen()) openFiles.set(new Set())
                      else openFiles.set(new Set(all().map((file) => file.path)))
                    }}
                  />
                  <IconAction
                    testID="review-toggle-tree"
                    icon="Folders"
                    label="变更文件树"
                    active={treeOpen()}
                    onPress={toggleTree}
                  />
                  <CommitMenu session={session} commitRequest={props.commitRequest} />
                </Toolbar>
              </View>

              {session.error() === null ? null : (
                <View style={{ flexShrink: 0, paddingHorizontal: 10, paddingVertical: 6 }}>
                  <Text style={{ fontSize: 12, lineHeight: 15.6, color: token('destructive') }}>{session.error()}</Text>
                </View>
              )}

              <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', position: 'relative' }}>
                <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
                  <If
                    when={all().length > 0}
                    else={
                      <View
                        style={{
                          flex: 1,
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          paddingHorizontal: 24,
                        }}
                      >
                        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
                          尚无文件变更
                        </Text>
                        <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.5, color: token('foreground') }}>
                          工作区变更将显示在此处
                        </Text>
                      </View>
                    }
                  >
                    <If when={shown().length > 0} else={<Note>没有匹配的文件。</Note>}>
                      <List
                        ref={(node) => listRef.set(node)}
                        testID="review-cards"
                        each={shown()}
                        keyExtractor={(file) => file.path}
                        estimatedItemSize={72}
                        scrollbar={scrollbarTheme(false)}
                        style={{ flex: 1, minWidth: 0, minHeight: 0 }}
                      >
                        {(file) => (
                          <ReviewCard
                            file={file()}
                            open={openFiles().has(file().path)}
                            patch={session.patches().get(file().path)}
                            wrap={wrap()}
                            wordDiff={wordDiff()}
                            split={split()}
                            ignoreWhitespace={ignoreWhitespace()}
                            onToggle={() => toggleFile(file().path)}
                            onSendToComposer={props.onSendToComposer}
                          />
                        )}
                      </List>
                    </If>
                  </If>
                </View>

                <View
                  testID="review-tree"
                  onMouseEnter={() => treeGuides.set(true)}
                  onMouseLeave={() => treeGuides.set(false)}
                  style={{
                    width: treeColumn(),
                    flexShrink: 0,
                    minHeight: 0,
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      position: 'absolute',
                      top: 0,
                      right: 0,
                      bottom: 0,
                      width: treeWidth(),
                      flexDirection: 'column',
                      borderLeftWidth: hairline(),
                      borderLeftColor: treeGuides() || dragging() ? token('review-splitter-active') : dockRule(),
                    }}
                  >
                    <View style={{ flexShrink: 0, flexDirection: 'row', paddingHorizontal: 8, paddingVertical: 8 }}>
                      <View
                        style={{
                          height: FILTER_HEIGHT,
                          flex: 1,
                          minWidth: 0,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingLeft: 10,
                          paddingRight: 8,
                          borderWidth: hairline(),
                          borderColor: dockRule(),
                          borderRadius: token('radius-full'),
                          borderCurve: 'circular',
                        }}
                      >
                        <Icon name="Search" color={token('placeholder')} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <TextField
                            testID="review-tree-filter"
                            variant="bare"
                            value={query()}
                            placeholder="筛选文件"
                            onChange={({ value }) => query.set(value)}
                            onKeyPress={(event) => {
                              if (event.key === 'Escape' && query() !== '') query.set('')
                            }}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              minHeight: 24,
                              paddingVertical: 0,
                              fontSize: 12,
                              lineHeight: 16,
                            }}
                          />
                        </View>
                        <View classList={{ invisible: query() === '' }}>
                          <IconAction
                            testID="review-tree-clear"
                            icon="X"
                            label="清除筛选"
                            disabled={query() === ''}
                            onPress={() => query.set('')}
                          />
                        </View>
                      </View>
                    </View>

                    <If
                      when={shown().length > 0}
                      else={
                        <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                          <Note>没有匹配的文件。</Note>
                        </View>
                      }
                    >
                      <FileTree
                        testID="review-tree-list"
                        items={pathTreeItems(shown().map((file) => file.path))}
                        expanded={expandedFolders()}
                        selected={treeSelected()}
                        accessibilityLabel="变更文件"
                        guides={treeGuides()}
                        listClass="px-2 py-1"
                        onExpandedChange={({ expanded }) => setExpandedFolders(expanded)}
                        onSelectedChange={({ selected }) => treeSelected.set(selected)}
                        onAction={({ id }) => {
                          if (!shown().some((file) => file.path === id)) return
                          const opening = !openFiles().has(id)
                          toggleFile(id)
                          if (opening) scrollToCard(id)
                        }}
                        trailing={(id) => {
                          const status = session.files().find((file) => file.path === id)?.change
                          return status === undefined ? null : <ChangeMark status={status} />
                        }}
                      />
                    </If>
                  </View>
                </View>

                <If when={treeShown()}>
                  <TreeSplitter
                    active={() => dragging()}
                    offsetRight={() => treeColumn() - SPLITTER_HIT / 2}
                    onActiveChange={(active) => dragging.set(active)}
                    onCollapse={toggleTree}
                    onResize={(width, animated) => {
                      const apply = (): void => {
                        treeWidth.set(Math.max(TREE_MIN, Math.min(TREE_MAX, Math.round(width))))
                      }
                      if (animated) animateTree(apply)
                      else apply()
                    }}
                    value={() => treeWidth()}
                  />
                </If>
              </View>
            </View>
          </If>
        }
      >
        <NotRepository />
      </If>
    </View>
  )
}

function BaseMenu(props: { readonly session: ReviewSession }) {
  const picked = (): string => (props.session.base() === 'index' ? '已暂存' : '未提交')
  const open = signal(false)
  return (
    <AppMenu
      testID="review-base-menu"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      popupStyle={{ width: 160, minWidth: 160 }}
      trigger={
        <Pressable
          accessibilityLabel="比较基准"
          hoverStyle={{ backgroundColor: token('dock-hover') }}
          style={{
            height: ICON_BUTTON,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 8,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            ...(open() ? { backgroundColor: token('dock-hover') } : {}),
          }}
        >
          <Text
            style={{
              maxWidth: 112,
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              color: token('foreground'),
            }}
          >
            {picked()}
          </Text>
          <View style={{ opacity: 0.4 }}>
            <Icon name="ChevronDown" color={token('foreground')} />
          </View>
        </Pressable>
      }
    >
      <Each of={BASES} key={(entry) => entry.label}>
        {(entry) => (
          <>
            <If when={entry().separatorBefore === true}>
              <AppMenuSeparator />
            </If>
            <AppMenuItem
              testID={`review-base-${entry().label}`}
              disabled={entry().base === null}
              checked={entry().base !== null && entry().base === props.session.base()}
              accessibilityDescription={entry().base === null ? '这个比较基准尚未实现' : undefined}
              onSelect={() => {
                const base = entry().base
                if (base !== null) void props.session.setBase(base)
              }}
            >
              <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
                {entry().label}
              </Text>
            </AppMenuItem>
          </>
        )}
      </Each>
    </AppMenu>
  )
}

function MoreMenu(props: {
  readonly session: ReviewSession
  readonly wrap: { (): boolean; set: (value: boolean) => void }
  readonly wordDiff: { (): boolean; set: (value: boolean) => void }
  readonly split: { (): boolean; set: (value: boolean) => void }
  readonly ignoreWhitespace: { (): boolean; set: (value: boolean) => void }
  readonly onRefresh: () => void
}) {
  const open = signal(false)
  const hovering = signal(false)
  const copyable = (): boolean => props.session.files().length > 0
  const copyCommand = (): void => {
    void props.session
      .applyCommand()
      .then(async (command) => {
        if (command !== '') await Clipboard.writeText(command)
      })
      .catch((error: unknown) => {
        props.session.error.set(`复制命令失败：${error instanceof Error ? error.message : String(error)}`)
      })
  }
  return (
    <AppMenu
      testID="review-more-menu"
      align="end"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      popupStyle={{ width: 224, minWidth: 224 }}
      trigger={
        <Pressable
          accessibilityLabel="更多操作"
          onMouseEnter={() => hovering.set(true)}
          onMouseLeave={() => hovering.set(false)}
          hoverStyle={{ backgroundColor: token('dock-hover') }}
          style={{
            width: ICON_BUTTON,
            height: ICON_BUTTON,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            opacity: hovering() || open() ? 1 : 0.6,
            ...(open() ? { backgroundColor: token('dock-hover') } : {}),
          }}
        >
          <Icon name="MoreHorizontal" color={token('foreground')} />
        </Pressable>
      }
    >
      <AppMenuItem onSelect={props.onRefresh}>
        <Icon name="RefreshCw" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>刷新</Text>
      </AppMenuItem>
      <AppMenuSeparator />
      <AppMenuItem
        onSelect={() => {
          props.wrap.set(!props.wrap())
        }}
      >
        <Icon name="WrapText" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          {props.wrap() ? '禁用自动换行' : '启用自动换行'}
        </Text>
      </AppMenuItem>
      <AppMenuItem
        onSelect={() => {
          props.wordDiff.set(!props.wordDiff())
        }}
      >
        <Icon name="Type" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          {props.wordDiff() ? '禁用文字差异' : '启用文字差异'}
        </Text>
      </AppMenuItem>
      <AppMenuItem
        onSelect={() => {
          props.split.set(!props.split())
        }}
      >
        <Icon name="Split" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          {props.split() ? '切换到统一视图' : '切换到并排视图'}
        </Text>
      </AppMenuItem>
      <AppMenuItem
        onSelect={() => {
          props.ignoreWhitespace.set(!props.ignoreWhitespace())
        }}
      >
        <Icon name="Pilcrow" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          {props.ignoreWhitespace() ? '显示空白字符差异' : '隐藏空白字符'}
        </Text>
      </AppMenuItem>
      <AppMenuSeparator />
      <AppMenuItem disabled={!copyable()} onSelect={copyCommand}>
        <Icon name="Copy" color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>复制 git apply 命令</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

function CommitMenu(props: { readonly session: ReviewSession; readonly commitRequest?: () => number }) {
  const draft = signal('')
  const busy = signal(false)
  const stageAll = signal(true)
  const menuOpen = linkedSignal(() => (props.commitRequest?.() ?? 0) !== 0)

  const stagedPaths = (): Set<string> => new Set((props.session.status()?.staged ?? []).map((entry) => entry.path))
  const canCommit = (): boolean =>
    !busy() && props.session.files().length > 0 && (stageAll() || (props.session.status()?.staged.length ?? 0) > 0)
  const unstagedTally = (): { readonly added: number; readonly removed: number } => {
    const staged = stagedPaths()
    let added = 0
    let removed = 0
    for (const file of props.session.files()) {
      if (staged.has(file.path)) continue
      added += file.additions
      removed += file.deletions
    }
    return { added, removed }
  }

  const run = (push: boolean): void => {
    if (!canCommit()) return
    busy.set(true)
    void props.session
      .commit(draft(), stageAll(), push)
      .catch(() => undefined)
      .finally(() => busy.set(false))
  }

  return (
    <AppMenu
      testID="review-commit-menu"
      align="end"
      open={menuOpen()}
      onOpenChange={(event) => menuOpen.set(event.open)}
      popupStyle={{
        width: 320,
        minWidth: 320,
        padding: 8,
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
      }}
      trigger={
        <Pressable
          accessibilityLabel="提交或推送"
          disabled={busy()}
          hoverStyle={{ backgroundColor: token('dock-hover') }}
          style={{
            height: ICON_BUTTON,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginLeft: 4,
            paddingHorizontal: 8,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            borderWidth: hairline(),
            borderColor: `color-mix(in srgb, ${token('foreground')} 15%, transparent)`,
            opacity: busy() ? 0.5 : 1,
            ...(menuOpen() ? { backgroundColor: token('dock-hover') } : {}),
          }}
        >
          <View style={{ opacity: 0.6 }}>
            <BrandMark name="github" color={token('foreground')} />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>
            {busy() ? '正在提交…' : '提交或推送'}
          </Text>
        </Pressable>
      }
    >
      <View style={{ paddingHorizontal: 0, paddingVertical: 0 }}>
        <TextField
          testID="review-commit-message"
          variant="bare"
          autoFocus={menuOpen()}
          value={draft()}
          placeholder="提交信息（留空将自动生成）"
          multiline
          onChange={({ value }) => draft.set(value)}
          style={{
            width: '100%',
            minHeight: 80,
            paddingHorizontal: 12,
            paddingVertical: 8,
            fontSize: 12,
            lineHeight: 16,
          }}
        />
      </View>
      <Checkbox
        testID="review-commit-stage-all"
        checked={stageAll()}
        onChange={({ checked }) => stageAll.set(checked)}
        class="flex-row items-center gap-2 px-3 py-2"
        indicatorStyle={{
          width: 16,
          height: 16,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          borderWidth: hairline(),
          borderColor: token('divider'),
        }}
        indicator={
          <View classList={{ invisible: !stageAll() }}>
            <Icon name="Check" color={token('foreground')} />
          </View>
        }
      >
        <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          包含未暂存的更改
        </Text>
        <Tally added={unstagedTally().added} removed={unstagedTally().removed} dense />
      </Checkbox>
      <AppMenuSeparator />
      <AppMenuItem
        testID="review-commit-run"
        disabled={!canCommit()}
        style={{ borderRadius: token('radius-md'), borderCurve: 'continuous', paddingHorizontal: 12 }}
        onSelect={() => run(false)}
      >
        <Icon name="GitCommitHorizontal" color={token('muted-foreground')} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>提交</Text>
        <View
          style={{
            flexShrink: 0,
            borderRadius: token('radius-sm'),
            borderCurve: 'continuous',
            backgroundColor: `color-mix(in srgb, ${token('foreground')} 8%, transparent)`,
            paddingHorizontal: 6,
            paddingVertical: 2,
          }}
        >
          <Text
            style={{
              fontFamily: token('font-mono'),
              fontSize: 11,
              lineHeight: 13,
              opacity: 0.6,
              color: token('foreground'),
            }}
          >
            {keymap.label('mod+enter')}
          </Text>
        </View>
      </AppMenuItem>
      <AppMenuItem
        testID="review-commit-push"
        disabled={!canCommit()}
        style={{ borderRadius: token('radius-md'), borderCurve: 'continuous', paddingHorizontal: 12 }}
        onSelect={() => run(true)}
      >
        <Icon name="ArrowUp" color={token('muted-foreground')} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
          提交并推送
        </Text>
      </AppMenuItem>
      <AppMenuItem
        testID="review-push"
        disabled={busy()}
        style={{ borderRadius: token('radius-md'), borderCurve: 'continuous', paddingHorizontal: 12 }}
        onSelect={() => void props.session.push()}
      >
        <Icon name="Upload" color={token('muted-foreground')} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: token('foreground') }}>推送</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

function IconAction(props: {
  readonly icon: IconName
  readonly label: string
  readonly testID?: string
  readonly disabled?: boolean
  readonly active?: boolean
  readonly onPress: () => void
}) {
  return (
    <IconButton
      testID={props.testID}
      label={props.label}
      disabled={props.disabled}
      variant="ghost"
      size="icon"
      tooltip={<Tooltip text={props.label} />}
      accessibilityState={{ pressed: props.active === true }}
      class="size-6 shrink-0 rounded-md p-0 opacity-60 transition-none hover:opacity-100 aria-pressed:bg-dock-hover aria-pressed:opacity-100 corner-squircle"
      hoverStyle={{ backgroundColor: token('dock-hover') }}
      onPress={props.onPress}
    >
      <Icon name={props.icon} color={token('foreground')} />
    </IconButton>
  )
}

function Tally(props: { readonly added: number; readonly removed: number; readonly dense?: boolean }) {
  const size = (): number => (props.dense === true ? 11 : 13)
  return (
    <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text
        style={{
          fontSize: size(),
          lineHeight: size() * 1.5,
          fontVariant: 'tabular-nums',
          color: token('diff-added-ink'),
        }}
      >
        +{props.added}
      </Text>
      <Text
        style={{
          fontSize: size(),
          lineHeight: size() * 1.5,
          fontVariant: 'tabular-nums',
          color: token('diff-removed-ink'),
        }}
      >
        −{props.removed}
      </Text>
    </View>
  )
}

function ReviewCard(props: {
  readonly file: ReviewFileView
  readonly open: boolean
  readonly patch: ReviewPatchView | undefined
  readonly wrap: boolean
  readonly wordDiff: boolean
  readonly split: boolean
  readonly ignoreWhitespace: boolean
  readonly onToggle: () => void
  readonly onSendToComposer: (text: string) => void
}) {
  const stats = signal<DiffStats>({ added: 0, deleted: 0, hunks: 0 })
  const activeHunk = signal(0)
  const selection = signal<DiffLineRange | null>(null)
  let diffRef: DiffViewRef | null = null
  let hunkSeq = 0
  const path = (): string => props.file.path
  const fileName = (): string => {
    const value = path()
    const cut = value.lastIndexOf('/')
    return cut === -1 ? value : value.slice(cut + 1)
  }
  const fileDir = (): string => {
    const value = path()
    const cut = value.lastIndexOf('/')
    return cut === -1 ? '' : value.slice(0, cut + 1)
  }
  const hunkPosition = (): string => {
    const count = stats().hunks
    if (count === 0) return ''
    return `${Math.min(activeHunk(), count - 1) + 1}/${count}`
  }
  const syncActiveHunk = (): void => {
    const ref = diffRef
    if (ref === null) return
    const seq = ++hunkSeq
    void ref.currentHunk().then((index) => {
      if (seq === hunkSeq && index !== null) activeHunk.set(index)
    })
  }
  const stepHunk = (direction: 'previous' | 'next'): void => {
    const ref = diffRef
    if (ref === null) return
    const seq = ++hunkSeq
    const moved = direction === 'next' ? ref.nextHunk() : ref.previousHunk()
    void moved.then((index) => {
      if (seq === hunkSeq && index !== null) activeHunk.set(index)
    })
  }
  const quoteSelection = async (): Promise<void> => {
    const ref = diffRef
    const range = selection()
    if (ref === null || range === null) return
    const [from, to, text] = await Promise.all([
      ref.lineInfo(range.side, range.start),
      ref.lineInfo(range.side, range.end),
      ref.selectedText(),
    ])
    if (text.trim() === '' || selection() !== range) return
    const start = from?.number ?? range.start + 1
    const end = to?.number ?? range.end + 1
    const lines = start === end ? `第 ${start} 行` : `第 ${start}–${end} 行`
    const side = range.side === 'old' ? '（修改前）' : ''
    props.onSendToComposer(`\`${path()}\`${side} ${lines}：\n\`\`\`\n${text}\n\`\`\``)
    ref.setSelectedLines(null)
    selection.set(null)
  }
  return (
    <View style={{ flexDirection: 'column' }}>
      <View
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 1,
          backgroundColor: token('background'),
        }}
      >
        <View
          hoverStyle={{ backgroundColor: token('head-hover') }}
          style={{
            marginHorizontal: 4,
            height: CARD_HEAD_HEIGHT,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingHorizontal: 8,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
          }}
        >
          <Button
            testID={`review-file-${path()}`}
            variant="ghost"
            accessibilityLabel={path()}
            accessibilityState={{ expanded: props.open }}
            class="h-full min-w-0 flex-1 flex-row items-center justify-start gap-2 overflow-hidden rounded-none p-0 text-left transition-none hover:bg-transparent active:bg-transparent"
            hoverStyle={{ backgroundColor: 'transparent' }}
            activeStyle={{ backgroundColor: 'transparent' }}
            onPress={props.onToggle}
          >
            <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
              <FileTypeMark name={path()} />
            </View>
            <Text
              style={{
                flexShrink: 0,
                fontSize: 14,
                lineHeight: 20,
                numberOfLines: 1,
                color: token('foreground'),
              }}
            >
              {fileName()}
            </Text>
            <If when={fileDir() !== ''}>
              <Text
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  fontSize: 14,
                  lineHeight: 20,
                  numberOfLines: 1,
                  opacity: 0.5,
                  color: token('foreground'),
                }}
              >
                {fileDir()}
              </Text>
            </If>
            <Tally added={props.file.additions} removed={props.file.deletions} />
          </Button>
          <If when={props.open && props.patch?.phase === 'ready' && stats().hunks > 0}>
            <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center' }}>
              <Text
                style={{
                  paddingHorizontal: 2,
                  fontVariant: 'tabular-nums',
                  fontSize: 11,
                  lineHeight: 16,
                  opacity: 0.6,
                  color: token('foreground'),
                }}
              >
                {hunkPosition()}
              </Text>
              <IconAction
                testID={`review-prev-hunk-${path()}`}
                icon="ChevronUp"
                label="上一处更改"
                onPress={() => stepHunk('previous')}
              />
              <IconAction
                testID={`review-next-hunk-${path()}`}
                icon="ChevronDown"
                label="下一处更改"
                onPress={() => stepHunk('next')}
              />
            </View>
          </If>
          <If when={props.open && props.patch?.phase === 'ready' && selection() !== null}>
            <IconAction
              testID={`review-quote-${path()}`}
              icon="MessageSquareText"
              label="引用选中行到对话"
              onPress={() => void quoteSelection()}
            />
          </If>
        </View>
      </View>
      <If when={props.open}>
        <CardBody
          file={props.file}
          patch={props.patch}
          wrap={props.wrap}
          wordDiff={props.wordDiff}
          split={props.split}
          ignoreWhitespace={props.ignoreWhitespace}
          onDiffRef={(ref) => {
            diffRef = ref
          }}
          onStatsChange={(next) => {
            stats.set(next)
            activeHunk.set(0)
          }}
          onSelectionChange={(range) => selection.set(range)}
          onScroll={syncActiveHunk}
        />
      </If>
    </View>
  )
}

function CardBody(props: {
  readonly file: ReviewFileView
  readonly patch: ReviewPatchView | undefined
  readonly wrap: boolean
  readonly wordDiff: boolean
  readonly split: boolean
  readonly ignoreWhitespace: boolean
  readonly onDiffRef: (ref: DiffViewRef) => void
  readonly onStatsChange: (stats: DiffStats) => void
  readonly onSelectionChange: (range: DiffLineRange | null) => void
  readonly onScroll: () => void
}) {
  const binary = (): boolean => props.file.binary
  const patchText = (): string => {
    const state = props.patch
    return state !== undefined && state.phase === 'ready' ? state.patch : ''
  }
  const failed = (): boolean => props.patch?.phase === 'failed'
  const ready = (): boolean => props.patch?.phase === 'ready'
  return (
    <If
      when={binary()}
      else={
        <PatchBody
          path={props.file.path}
          patchText={patchText}
          failed={failed}
          ready={ready}
          wrap={props.wrap}
          wordDiff={props.wordDiff}
          split={props.split}
          ignoreWhitespace={props.ignoreWhitespace}
          onDiffRef={props.onDiffRef}
          onStatsChange={props.onStatsChange}
          onSelectionChange={props.onSelectionChange}
          onScroll={props.onScroll}
        />
      }
    >
      <Note>二进制文件，没有可对比的文本。</Note>
    </If>
  )
}

function PatchBody(props: {
  readonly path: string
  readonly patchText: () => string
  readonly failed: () => boolean
  readonly ready: () => boolean
  readonly wrap: boolean
  readonly wordDiff: boolean
  readonly split: boolean
  readonly ignoreWhitespace: boolean
  readonly onDiffRef: (ref: DiffViewRef) => void
  readonly onStatsChange: (stats: DiffStats) => void
  readonly onSelectionChange: (range: DiffLineRange | null) => void
  readonly onScroll: () => void
}) {
  const message = (): string => {
    if (props.failed()) return '读不到这个文件的差异。'
    if (props.ready()) return '无内容'
    return '正在读取差异…'
  }
  return (
    <If when={props.patchText() !== ''} else={<EmptyBand>{message()}</EmptyBand>}>
      <DiffView
        ref={props.onDiffRef}
        testID={`review-diff-${props.path}`}
        patch={props.patchText()}
        language={props.path}
        layout={props.split ? 'split' : 'unified'}
        ignoreWhitespace={props.ignoreWhitespace}
        fontSize={12}
        lineHeight={DIFF_ROW}
        contentInset={{ top: 6, bottom: 6 }}
        softWrap={props.wrap}
        inline={props.wordDiff ? 'word' : 'none'}
        style={{ minHeight: 40, maxHeight: DIFF_MAX }}
        onStatsChange={(event) => props.onStatsChange(event.stats)}
        onLineSelectionChange={(event) => props.onSelectionChange(event.range)}
        onScroll={props.onScroll}
      />
    </If>
  )
}

function Note(props: { readonly children: string }) {
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.5, color: token('foreground') }}>{props.children}</Text>
    </View>
  )
}

function EmptyBand(props: { readonly children: string }) {
  return (
    <View
      style={{
        marginVertical: 4,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: token('review-empty-surface'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('review-empty-ink') }}>{props.children}</Text>
    </View>
  )
}

function ChangeMark(props: { readonly status: string }) {
  const letter = (): string =>
    props.status === 'deleted' ? 'D' : props.status === 'added' || props.status === 'untracked' ? 'U' : ''
  const bare = (): boolean => letter() !== ''
  const ink = (): string =>
    props.status === 'deleted'
      ? token('review-mark-deleted')
      : props.status === 'added' || props.status === 'untracked'
        ? token('review-mark-added')
        : token('review-mark-modified')
  return (
    <View
      role="image"
      accessibilityLabel={MARK_LABELS[props.status] ?? ''}
      style={{
        width: 13,
        height: 13,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
        ...(bare() ? {} : { boxShadow: `0 0 0 1.3333px ${ink()}` }),
      }}
    >
      <If
        when={bare()}
        else={
          <View
            style={{
              width: 3,
              height: 3,
              borderRadius: token('radius-full'),
              borderCurve: 'circular',
              backgroundColor: ink(),
            }}
          />
        }
      >
        <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '700', color: ink() }}>{letter()}</Text>
      </If>
    </View>
  )
}

function TreeSplitter(props: {
  readonly value: () => number
  readonly offsetRight: () => number
  readonly active: () => boolean
  readonly onActiveChange: (active: boolean) => void
  readonly onResize: (width: number, animated: boolean) => void
  readonly onCollapse: () => void
}) {
  const hovering = signal(false)
  let timer: number | undefined
  let startWidth = 0

  effect(() => () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  })

  const show = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => hovering.set(true), 50)
  }
  const hide = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    hovering.set(false)
  }
  const clamp = (px: number): number => Math.max(TREE_MIN, Math.min(TREE_MAX, Math.round(px)))
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      startWidth = props.value()
      props.onActiveChange(true)
    },
    onPanResponderMove: (_event, gesture) => {
      props.onResize(clamp(startWidth - gesture.dx), false)
    },
    onPanResponderRelease: () => props.onActiveChange(false),
    onPanResponderTerminate: () => props.onActiveChange(false),
  })

  const keyDown = (key: string, shift: boolean): void => {
    const step = shift ? 64 : 16
    if (key === 'ArrowLeft') props.onResize(clamp(props.value() + step), true)
    else if (key === 'ArrowRight') props.onResize(clamp(props.value() - step), true)
    else if (key === 'Home') props.onResize(TREE_MIN, true)
    else if (key === 'End') props.onResize(TREE_MAX, true)
  }

  return (
    <View
      testID="review-tree-splitter"
      role="button"
      accessibilityLabel="调整变更文件树宽度"
      focusable
      onKeyDown={(event) => keyDown(event.key, event.modifiers.shift)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onPress={(event) => {
        if (event.clickCount === 2) props.onCollapse()
      }}
      focusVisibleStyle={{ boxShadow: `inset 0 0 0 2px ${token('ring')}` }}
      {...pan.panHandlers}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        right: props.offsetRight(),
        width: SPLITTER_HIT,
        zIndex: 2,
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'col-resize',
      }}
    >
      <View
        style={{
          width: 1.5,
          height: '100%',
          backgroundImage: `linear-gradient(to bottom, transparent, ${token('review-splitter-glow-ink')}, transparent)`,
          opacity: props.active() || hovering() ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 220,
          transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
          transitionDelay: reduceMotion() ? 0 : props.active() ? 0 : 50,
          pointerEvents: 'none',
        }}
      />
    </View>
  )
}

function NotRepository() {
  return (
    <View
      testID="review-dock"
      style={{
        flex: 1,
        minHeight: 0,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 24,
      }}
    >
      <View style={{ opacity: 0.3 }}>
        <Icon name="FileText" color={token('foreground')} />
      </View>
      <Text
        style={{
          fontSize: 14,
          lineHeight: 20,
          fontWeight: '500',
          color: token('foreground'),
          textAlign: 'center',
        }}
      >
        当前 workspace 不在 Git 仓库中
      </Text>
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          opacity: 0.5,
          color: token('foreground'),
          textAlign: 'center',
        }}
      >
        打开一个 Git 仓库目录后，这里会展示当前 workspace 作用域内的改动。
      </Text>
    </View>
  )
}

function dockRule(): string {
  return token('dock-rule')
}
