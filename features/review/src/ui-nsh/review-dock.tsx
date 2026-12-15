import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  color,
  FileTypeMark,
  Icon,
  type IconName,
  TextField,
} from '@poietica/design-system/nsh'
import { colorScheme, effect, Scroll, signal, Text, View } from 'nsh'
import { DiffView } from 'nsh/base'
import type { ReviewFileView, ReviewSession } from './review-session'

/*
 * 右坞「审查」。逐项照 features/review/src/ui/review-pane.tsx 与 review-pane.css：
 *
 * - 工具条：高 --ui-control-height-sm（32）、px 10、下缘一条 --ui-dock-rule。
 *   左：比较基准下拉（h 24、px 8、圆角 md、12px 字 + 40% 的箭头）→ 合计加减数（13px、tabular）。
 *   右：更多操作 / 展开全部 / 变更文件树 / 提交或推送（后两者各 24 见方、静息六成）。
 * - 变更区：卡头 28 高（mx 6、px 8、圆角 md），文件类型字形 + 文件名 14px + 目录 14px 五成 + 加减数；
 *   展开后是 DiffView（12/20）。
 * - 文件树：宽 240（180–480），左缘一条 --ui-dock-rule；筛选药丸 28 高、圆角 full；
 *   树行 28 高、缩进 16、圆角 md，悬停铺 --ui-sunken、选中铺 --cp-hover；行尾变更徽章 13 见方。
 *
 * 数据只来自 git.review / git.filePatch / git.stage / git.unstage（ReviewSession）。
 */

const TREE_WIDTH = 240
const TOOLBAR_HEIGHT = 32
const CARD_HEAD_HEIGHT = 28
const FILTER_HEIGHT = 28
const TREE_ROW_HEIGHT = 28
const INDENT = 16
const ICON_BUTTON = 24
const DIFF_ROW = 20
const DIFF_MAX = 640
const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'
/* 加减数那一对：原版读 Tailwind 的 emerald-500 / rose-500，不是界面令牌。 */
const EMERALD = 'oklch(69.6% 0.17 162.48)'
const ROSE = 'oklch(64.5% 0.246 16.439)'

export interface ReviewDockPanelProps {
  readonly session: ReviewSession
  readonly workspaceName: string | null
  /** `review.commit` 快捷键的请求序号：变了就打开提交菜单并把焦点交给提交信息。 */
  readonly commitRequest?: () => number
}

/* 比较基准菜单：原版六档里只有「未提交 / 已暂存」两条接了契约，其余置灰。 */
const BASES = [
  { label: '上一轮', base: null },
  { label: '未提交', base: 'HEAD' as const, separatorBefore: true },
  { label: '未暂存', base: null },
  { label: '已暂存', base: 'index' as const },
  { label: '已提交', base: null, separatorBefore: true },
  { label: '分支', base: null },
] as const

/* 行尾变更徽章：只认 git 清单说的 status，不从加减数反推。 */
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
  /* 树引导线只在这一栏悬停时亮（DOM 的 .review-tree:hover 抬 --file-tree-guide-opacity）。 */
  const treeHover = signal(false)
  /* 变更文件树默认收起（review-store 的 treeOpen: false），由工具条那枚「变更文件树」开合。 */
  const treeOpen = signal(false)

  const all = () => session.files()
  const needle = (): string => query().trim().toLowerCase()
  const shown = () => {
    const text = needle()
    return text === '' ? all() : all().filter((file) => file.path.toLowerCase().includes(text))
  }
  const adds = () => all().reduce((sum, file) => sum + file.additions, 0)
  const removes = () => all().reduce((sum, file) => sum + file.deletions, 0)

  const toggleFile = (path: string): void => {
    const next = new Set(openFiles())
    if (next.has(path)) next.delete(path)
    else {
      next.add(path)
      void session.select(path)
    }
    openFiles.set(next)
  }

  return (
    <View testID="review-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {/* 工具条：比较基准 → 合计；右端四枚。 */}
      <View
        style={{
          height: TOOLBAR_HEIGHT,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: dockRule(),
        }}
      >
        <BaseMenu session={session} />
        <Tally added={adds()} removed={removes()} />
        <View style={{ flex: 1 }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <MoreMenu session={session} />
          <IconAction
            testID="review-toggle-all"
            icon={openFiles().size >= all().length && all().length > 0 ? 'FoldVertical' : 'UnfoldVertical'}
            label={openFiles().size >= all().length && all().length > 0 ? '折叠全部差异' : '展开全部差异'}
            onPress={() => {
              if (openFiles().size >= all().length) openFiles.set(new Set())
              else openFiles.set(new Set(all().map((file) => file.path)))
            }}
          />
          <IconAction
            testID="review-toggle-tree"
            icon="Folders"
            label="变更文件树"
            active={treeOpen()}
            onPress={() => treeOpen.set(!treeOpen())}
          />
          <CommitMenu session={session} commitRequest={props.commitRequest} />
        </View>
      </View>

      {session.error() === null ? null : (
        <View style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 15.6, color: color('destructive') }}>{session.error()}</Text>
        </View>
      )}

      <View style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
        {/* 变更区：卡列表。 */}
        <Scroll style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {all().length === 0 ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 40 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
                尚无文件变更
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.5, color: color('foreground') }}>
                项目变更将显示在此处
              </Text>
            </View>
          ) : shown().length === 0 ? (
            <Note>没有匹配的文件。</Note>
          ) : (
            <Each of={shown()} key={(file) => file.path}>
              {(file) => (
                <FileCard
                  file={file()}
                  open={openFiles().has(file().path)}
                  patch={session.selected() === file().path ? session.patch() : null}
                  onToggle={() => toggleFile(file().path)}
                />
              )}
            </Each>
          )}
        </Scroll>

        {/* 文件树：宽 240，左缘一条坞内线；收起时整列宽 0、内容被自己那一列裁掉。 */}
        <View
          testID="review-tree"
          onMouseEnter={() => treeHover.set(true)}
          onMouseLeave={() => treeHover.set(false)}
          style={{
            width: treeOpen() && shown().length > 0 ? TREE_WIDTH : 0,
            flexShrink: 0,
            minHeight: 0,
            flexDirection: 'column',
            overflow: 'hidden',
            borderLeftWidth: treeOpen() && shown().length > 0 ? 1 : 0,
            borderLeftColor: dockRule(),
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
                borderWidth: 1,
                borderColor: dockRule(),
                borderRadius: 999,
              }}
            >
              <Icon name="Search" color={color('placeholder')} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <TextField
                  testID="review-tree-filter"
                  value={query()}
                  placeholder="筛选文件…"
                  onChange={(value: string) => query.set(value)}
                  style={{
                    minHeight: 24,
                    paddingVertical: 0,
                    borderWidth: 0,
                    backgroundColor: 'transparent',
                    fontSize: 12,
                  }}
                />
              </View>
              <If when={query() !== ''}>
                <View
                  testID="review-tree-clear"
                  role="button"
                  accessibilityLabel="清除筛选"
                  onPress={() => query.set('')}
                  style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon name="X" color={color('muted-foreground')} size={14} />
                </View>
              </If>
            </View>
          </View>

          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
              <TreeRows
                session={session}
                files={shown}
                path=""
                depth={0}
                collapsed={collapsedFolders}
                openFiles={openFiles}
                guides={treeHover}
                onOpen={(path) => {
                  if (!openFiles().has(path)) toggleFile(path)
                  else void session.select(path)
                }}
                onToggleFolder={(path) => {
                  const next = new Set(collapsedFolders())
                  if (next.has(path)) next.delete(path)
                  else next.add(path)
                  collapsedFolders.set(next)
                }}
              />
            </View>
          </Scroll>
        </View>
      </View>
    </View>
  )
}

/* 比较基准下拉：h 24、px 8、圆角 md、12px 字；箭头 40% 不透明。 */
function BaseMenu(props: { readonly session: ReviewSession }) {
  const picked = (): string => (props.session.base() === 'index' ? '已暂存' : '未提交')
  return (
    <AppMenu
      testID="review-base-menu"
      trigger={
        <View
          role="button"
          accessibilityLabel="比较基准"
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{
            height: ICON_BUTTON,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 8,
            borderRadius: 6,
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('foreground') }}>{picked()}</Text>
          <View style={{ opacity: 0.4 }}>
            <Icon name="ChevronDown" color={color('foreground')} size={14} />
          </View>
        </View>
      }
    >
      <Each of={BASES} key={(entry) => entry.label}>
        {(entry) => (
          <AppMenuItem
            testID={`review-base-${entry().label}`}
            disabled={entry().base === null}
            checked={entry().base !== null && entry().base === props.session.base()}
            onSelect={() => {
              const base = entry().base
              if (base !== null) void props.session.setBase(base)
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{entry().label}</Text>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}

/* 更多操作：刷新 / 三个显示开关 / 复制 git apply 命令（原版菜单同序）。 */
function MoreMenu(props: { readonly session: ReviewSession }) {
  return (
    <AppMenu
      testID="review-more-menu"
      align="end"
      trigger={
        <View
          role="button"
          accessibilityLabel="更多操作"
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{
            width: ICON_BUTTON,
            height: ICON_BUTTON,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
            opacity: 0.6,
          }}
        >
          <Icon name="MoreHorizontal" color={color('foreground')} />
        </View>
      }
    >
      <AppMenuItem onSelect={() => void props.session.refresh()}>
        <Icon name="RefreshCw" color={color('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>刷新</Text>
      </AppMenuItem>
      <AppMenuSeparator />
      <AppMenuItem disabled onSelect={() => undefined}>
        <Icon name="WrapText" color={color('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>启用自动换行</Text>
      </AppMenuItem>
      <AppMenuItem disabled onSelect={() => undefined}>
        <Icon name="Type" color={color('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>启用文字差异</Text>
      </AppMenuItem>
      <AppMenuItem disabled onSelect={() => undefined}>
        <Icon name="Pilcrow" color={color('muted-foreground')} size={14} />
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>隐藏空白字符</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

/*
 * 提交或推送：h 24、px 8、圆角 md、一圈 currentColor 15% 的框、12px 字；图标 60% 不透明。
 * 菜单里是提交信息 + 「包含未暂存的更改」+ 提交 / 提交并推送 / 推送三行（DOM 的 Commit）。
 */
function CommitMenu(props: { readonly session: ReviewSession; readonly commitRequest?: () => number }) {
  const draft = signal('')
  const busy = signal(false)
  const stageAll = signal(false)
  const menuOpen = signal(false)
  const canCommit = (): boolean => !busy() && props.session.files().length > 0

  let handledRequest = 0
  effect(() => {
    const request = props.commitRequest?.() ?? 0
    if (request === handledRequest) return
    handledRequest = request
    menuOpen.set(true)
  })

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
      trigger={
        <View
          role="button"
          accessibilityLabel="提交或推送"
          disabled={busy()}
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{
            height: ICON_BUTTON,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginLeft: 4,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: `color-mix(in srgb, ${color('foreground')} 15%, transparent)`,
            opacity: busy() ? 0.5 : 1,
          }}
        >
          <View style={{ opacity: 0.6 }}>
            <Icon name="GitCommitHorizontal" color={color('foreground')} size={14} />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
            {busy() ? '正在提交…' : '提交或推送'}
          </Text>
        </View>
      }
    >
      <View style={{ paddingHorizontal: 8, paddingVertical: 6 }}>
        <TextField
          testID="review-commit-message"
          autoFocus={menuOpen()}
          value={draft()}
          placeholder="提交信息（留空将自动生成）…"
          multiline
          onChange={(value: string) => draft.set(value)}
          style={{ minHeight: 64, fontSize: 12, borderWidth: 0, backgroundColor: 'transparent' }}
        />
      </View>
      <AppMenuItem testID="review-commit-stage-all" onSelect={() => stageAll.set(!stageAll())}>
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: color('divider'),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <If when={stageAll()}>
            <Icon name="Check" color={color('foreground')} size={12} />
          </If>
        </View>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>包含未暂存的更改</Text>
      </AppMenuItem>
      <AppMenuSeparator />
      <AppMenuItem testID="review-commit-run" disabled={!canCommit()} onSelect={() => run(false)}>
        <Icon name="GitCommitHorizontal" color={color('muted-foreground')} size={14} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>提交</Text>
      </AppMenuItem>
      <AppMenuItem testID="review-commit-push" disabled={!canCommit()} onSelect={() => run(true)}>
        <Icon name="ArrowUp" color={color('muted-foreground')} size={14} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>提交并推送</Text>
      </AppMenuItem>
      <AppMenuItem testID="review-push" disabled={busy()} onSelect={() => void props.session.push()}>
        <Icon name="Upload" color={color('muted-foreground')} size={14} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>推送</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

/* 工具条右端那几枚：24 见方、圆角 md、静息六成、悬停铺坞悬停底并回到全不透明。 */
function IconAction(props: {
  readonly icon: IconName
  readonly label: string
  readonly testID?: string
  readonly active?: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.active === true
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active === true }}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('dock-hover') }}
      style={{
        width: ICON_BUTTON,
        height: ICON_BUTTON,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        opacity: lit() ? 1 : 0.6,
      }}
    >
      <Icon name={props.icon} color={color('foreground')} />
    </View>
  )
}

/* 合计加减数：13px、tabular；色取 Tailwind 的 emerald-500 / rose-500（原版 Tally 的同一条）。 */
function Tally(props: { readonly added: number; readonly removed: number; readonly dense?: boolean }) {
  const size = props.dense === true ? 11 : 13
  return (
    <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text style={{ fontSize: size, lineHeight: size * 1.3, fontFamily: MONO, color: EMERALD }}>+{props.added}</Text>
      <Text style={{ fontSize: size, lineHeight: size * 1.3, fontFamily: MONO, color: ROSE }}>−{props.removed}</Text>
    </View>
  )
}

function Note(props: { readonly children: string }) {
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
      <Text style={{ fontSize: 12, lineHeight: 17.4, opacity: 0.5, color: color('foreground') }}>{props.children}</Text>
    </View>
  )
}

/* 一张卡：卡头 28 高（mx 6、px 8、圆角 md）+ 展开后的 DiffView。 */
function FileCard(props: {
  readonly file: ReviewFileView
  readonly open: boolean
  readonly patch: string | null
  readonly onToggle: () => void
}) {
  const cut = props.file.path.lastIndexOf('/')
  const fileName = cut === -1 ? props.file.path : props.file.path.slice(cut + 1)
  const fileDir = cut === -1 ? '' : props.file.path.slice(0, cut + 1)
  const hovering = signal(false)
  return (
    <View style={{ flexDirection: 'column' }}>
      {/*
       * 卡头钉在滚动口上缘：滚到哪张卡，哪张卡的文件名就停在工具条下面。
       * 底色必须满宽且不透明 —— 只给内缩那一块垫底的话，两侧 6px 会漏出滚过去的增删底色
       * （DOM 的 .review-card__head 是整宽，内层 .review-card__head-row 才 mx-1.5）。
       */}
      <View style={{ position: 'sticky', top: 0, backgroundColor: color('background') }}>
        <View style={{ marginHorizontal: 6 }}>
          <View
            testID={`review-file-${props.file.path}`}
            role="button"
            accessibilityLabel={props.file.path}
            accessibilityState={{ expanded: props.open }}
            onPress={props.onToggle}
            onMouseEnter={() => hovering.set(true)}
            onMouseLeave={() => hovering.set(false)}
            hoverStyle={{ backgroundColor: headHover() }}
            style={{
              height: CARD_HEAD_HEIGHT,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 8,
              borderRadius: 6,
            }}
          >
            <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
              <FileTypeMark name={props.file.path} />
            </View>
            <Text
              style={{
                flexShrink: 0,
                fontSize: 14,
                lineHeight: 18.9,
                numberOfLines: 1,
                color: color('foreground'),
              }}
            >
              {fileName}
            </Text>
            <If when={fileDir !== ''}>
              <Text
                style={{
                  flex: 1,
                  fontSize: 14,
                  lineHeight: 18.9,
                  numberOfLines: 1,
                  opacity: 0.5,
                  color: color('foreground'),
                }}
              >
                {fileDir}
              </Text>
            </If>
            <If when={fileDir === ''}>
              <View style={{ flex: 1 }} />
            </If>
            <Tally added={props.file.additions} removed={props.file.deletions} />
          </View>
        </View>
      </View>
      {props.open ? (
        props.file.binary ? (
          <EmptyBand>二进制文件，没有可对比的文本。</EmptyBand>
        ) : props.patch === null ? (
          <EmptyBand>正在读取差异…</EmptyBand>
        ) : props.patch.trim() === '' ? (
          <EmptyBand>无内容</EmptyBand>
        ) : (
          <DiffView
            testID={`review-diff-${props.file.path}`}
            patch={props.patch}
            language={props.file.path}
            layout="unified"
            fontSize={12}
            lineHeight={DIFF_ROW}
            contentInset={{ top: 6, bottom: 6 }}
            style={{ height: diffHeight(patchRows(props.patch)) }}
          />
        )
      ) : null}
    </View>
  )
}

/* 「这一格空着」的条带：44 高、sunken 底、8c8c8c 字（深色 282828 / 9f9f9f）。 */
function EmptyBand(props: { readonly children: string }) {
  return (
    <View
      style={{
        marginVertical: 4,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: color('sunken'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>{props.children}</Text>
    </View>
  )
}

/*
 * 变更树：路径集 → 目录树行（单孩子目录并成一行），缩进 16 一档，文件比同级目录少缩一格。
 * 照 design-system 的 pathTreeRows 与 file-tree.tsx 的行几何。
 */
interface TreeFile {
  readonly kind: 'file'
  readonly key: string
  readonly label: string
  readonly depth: number
  readonly path: string
}
interface TreeFolder {
  readonly kind: 'folder'
  readonly key: string
  readonly label: string
  readonly depth: number
}
type TreeRow = TreeFile | TreeFolder

function pathTreeRows(paths: readonly string[], collapsed: ReadonlySet<string>): readonly TreeRow[] {
  const root = { folders: new Map<string, Branch>(), files: [] as string[] }
  for (const held of [...paths].sort((left, right) => left.localeCompare(right))) {
    let here = root
    let from = 0
    for (;;) {
      const cut = held.indexOf('/', from)
      if (cut < 0) break
      const part = held.slice(from, cut)
      const next = here.folders.get(part) ?? branch()
      here.folders.set(part, next)
      here = next
      from = cut + 1
    }
    here.files.push(held)
  }
  const rows: TreeRow[] = []
  walkTree(root, '', 0, collapsed, rows)
  return rows
}

interface Branch {
  readonly folders: Map<string, Branch>
  readonly files: string[]
}

function branch(): Branch {
  return { folders: new Map(), files: [] }
}

function walkTree(here: Branch, prefix: string, depth: number, collapsed: ReadonlySet<string>, rows: TreeRow[]): void {
  for (const [name, child] of here.folders) {
    let folder = child
    let label = name
    let key = prefix === '' ? name : `${prefix}/${name}`
    /* 只有一子目录、又没有直属文件的目录段并成一行（稀疏路径集不并就是一长串单孩子目录）。 */
    while (folder.files.length === 0 && folder.folders.size === 1) {
      const only = folder.folders.entries().next().value
      if (only === undefined) break
      label = `${label}/${only[0]}`
      key = `${key}/${only[0]}`
      folder = only[1]
    }
    rows.push({ depth, key, kind: 'folder', label })
    if (!collapsed.has(key)) walkTree(folder, key, depth + 1, collapsed, rows)
  }
  for (const held of here.files) {
    rows.push({ depth, key: held, kind: 'file', label: baseName(held), path: held })
  }
}

function baseName(path: string): string {
  const tail = path.slice(path.lastIndexOf('/') + 1)
  return tail === '' ? path : tail
}

function TreeRows(props: {
  readonly session: ReviewSession
  readonly files: () => readonly ReviewFileView[]
  readonly path: string
  readonly depth: number
  readonly collapsed: { (): ReadonlySet<string>; set: (value: ReadonlySet<string>) => void }
  readonly openFiles: () => ReadonlySet<string>
  readonly guides: () => boolean
  readonly onOpen: (path: string) => void
  readonly onToggleFolder: (path: string) => void
}) {
  const statuses = (): ReadonlyMap<string, string> => new Map(props.files().map((file) => [file.path, file.change]))
  return (
    <Each
      of={pathTreeRows(
        props.files().map((file) => file.path),
        props.collapsed(),
      )}
      key={(row) => row.key}
    >
      {(row) => (
        <TreeRowView
          row={row()}
          status={row().kind === 'file' ? statuses().get(row().key) : undefined}
          selected={row().kind === 'file' && props.openFiles().has(row().key)}
          guides={props.guides}
          onPress={() => {
            if (row().kind === 'folder') props.onToggleFolder(row().key)
            else props.onOpen(row().key)
          }}
        />
      )}
    </Each>
  )
}

function paddingStart(depth: number, folder: boolean): number {
  if (folder || depth === 0) return 8 + depth * INDENT
  return 8 + (depth - 1) * INDENT
}

function TreeRowView(props: {
  readonly row: TreeRow
  readonly status: string | undefined
  readonly selected: boolean
  readonly guides: () => boolean
  readonly onPress: () => void
}) {
  const folder = props.row.kind === 'folder'
  const guides = Array.from({ length: props.row.depth }, (_, index) => index)
  return (
    <View
      testID={`review-tree-${props.row.key}`}
      role="button"
      accessibilityLabel={props.row.label}
      accessibilityState={{ selected: props.selected, expanded: folder ? undefined : undefined }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sunken') }}
      style={{
        height: TREE_ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: paddingStart(props.row.depth, folder),
        paddingRight: 8,
        borderRadius: 6,
        backgroundColor: props.selected ? color('cp-hover') : 'transparent',
      }}
    >
      <Each of={guides} key={(index) => index}>
        {(index) => (
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 8 + index() * INDENT + 8,
              width: 1,
              backgroundColor: guideColor(),
              opacity: props.guides() ? 1 : 0,
            }}
          />
        )}
      </Each>
      {folder ? (
        <View style={{ opacity: 0.4 }}>
          <Icon name="ChevronRight" color={color('foreground')} />
        </View>
      ) : props.row.depth === 0 ? null : (
        <View style={{ width: 16 }} />
      )}
      {folder ? null : (
        <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
          <FileTypeMark name={props.row.key} />
        </View>
      )}
      <Text
        style={{
          flexShrink: 1,
          fontSize: folder ? 13 : 12,
          lineHeight: folder ? 17.6 : 16,
          fontWeight: folder ? '500' : '400',
          numberOfLines: 1,
          opacity: folder ? 0.7 : 1,
          color: color('foreground'),
        }}
      >
        {props.row.label}
      </Text>
      <View style={{ flex: 1 }} />
      <If when={props.status !== undefined}>
        <ChangeMark status={props.status ?? 'modified'} />
      </If>
    </View>
  )
}

/* 变更徽章：13 见方、圆角 4；新增/未跟踪 U、删除 D（裸字母），其余方框里一个点。 */
function ChangeMark(props: { readonly status: string }) {
  const letter = props.status === 'deleted' ? 'D' : props.status === 'added' || props.status === 'untracked' ? 'U' : ''
  const bare = letter !== ''
  const ink =
    props.status === 'deleted'
      ? color('cp-diff-removed-text')
      : props.status === 'added' || props.status === 'untracked'
        ? color('cp-diff-added-text')
        : modifiedMarkInk()
  return (
    <View
      accessibilityLabel={MARK_LABELS[props.status] ?? ''}
      style={{
        width: 13,
        height: 13,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 4,
        borderWidth: bare ? 0 : 1.3333,
        borderColor: ink,
      }}
    >
      {bare ? (
        <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '700', color: ink }}>{letter}</Text>
      ) : (
        <View style={{ width: 3, height: 3, borderRadius: 999, backgroundColor: ink }} />
      )}
    </View>
  )
}

/* 右坞工具格那一条线：浅色是卡内线，深色换成跟字走的墨（与文件格同一对）。 */
function dockRule(): string {
  return color('card-divider')
}

/*
 * 改写徽章的墨：原版是 review-pane.css 里的局部变量（浅色 #923b0f、深色 #ff8549），
 * 只服务这一处 13px 的小字，没进全局令牌表。这里按外观取同一个值。
 */
function modifiedMarkInk(): string {
  return colorScheme() === 'dark' ? '#ff8549' : '#923b0f'
}

/* 树引导线：浅色 #f1f1f1、深色 #383838（file-tree.css 的两档实色，不用半透明墨 —— 相邻行叠起来会变亮）。 */
function guideColor(): string {
  return colorScheme() === 'dark' ? '#383838' : '#f1f1f1'
}

/* 卡头悬停：浅色 #f1f2f2、深色 5% 白墨（review-pane.css 的 .review-card__head-row）。 */
function headHover(): string {
  return colorScheme() === 'dark' ? 'color-mix(in srgb, #ffffff 5%, transparent)' : '#f1f2f2'
}

function patchRows(patch: string): number {
  let rows = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) rows += 1
    else if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue
      rows += 1
    }
  }
  return rows
}

function diffHeight(rows: number): number {
  return Math.min(DIFF_MAX, Math.max(40, rows * DIFF_ROW + 12))
}
