import { FileTypeMark, hairline, Icon } from '@poietica/design-system'
import {
  Clipboard,
  effect,
  LayoutAnimation,
  type LayoutAnimationConfig,
  PanResponder,
  reduceMotion,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { Toolbar } from 'nsh/base'
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator } from 'nsh-ui'
import { DockIconAction, dockRule, FilesDockPanel } from './files-dock'
import type { FilesSession } from './files-session'
import { FilesPreviewBody } from './files-viewer'
import { previewKindOf } from './preview-format'

const HEADER_HEIGHT = 40
const TREE_DEFAULT = 192
const TREE_MIN = 160
const TREE_RATIO = 0.6
const SPLITTER_HIT = 8

const TREE_LAYOUT: LayoutAnimationConfig = {
  duration: 220,
  update: { type: 'bezier', bezier: [0.2, 0, 0, 1] },
}

export interface FilesPanelProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
  readonly workspacePath?: string | null
  readonly onOpenWorkspace?: () => void
  readonly onOpenExternalFile?: (path: string) => void
}

export function FilesPanel(props: FilesPanelProps) {
  const session = props.session
  const treeOpen = signal(true)
  const treeWidth = signal(TREE_DEFAULT)
  const canvasWidth = signal(0)
  const dragging = signal(false)
  const wrap = signal(true)
  const rich = signal(true)

  const activeTab = () => session.activeTab()
  const activePath = (): string => activeTab()?.path ?? ''
  const diff = () => session.turnDiff()
  const richAvailable = (): boolean => diff() === null && previewKindOf(activePath()) !== 'text'
  const maxTreeWidth = (): number => {
    const width = canvasWidth()
    if (width <= 0) return 360
    return Math.max(TREE_MIN, Math.floor(width * TREE_RATIO))
  }
  const treeColumnWidth = (): number => Math.min(treeWidth(), maxTreeWidth())
  const turnLabel = (): string => {
    const held = diff()
    if (held === null) return ''
    return `第 ${String(held.turn)} 轮${held.before === null ? ' · 新建' : ''}${held.after === null ? ' · 删除' : ''}`
  }

  effect(() => {
    const path = activeTab()?.path ?? ''
    if (path === '' || session.query().trim() !== '') return
    void Promise.resolve().then(() => session.reveal(path))
  })

  const toggleTree = (): void => {
    const next = !treeOpen()
    if (!reduceMotion()) LayoutAnimation.configureNext(TREE_LAYOUT)
    treeOpen.set(next)
  }

  return (
    <View testID="files-panel" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        testID="files-panel-header"
        style={{
          height: HEADER_HEIGHT,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: hairline(),
          borderBottomColor: dockRule(),
        }}
      >
        <View
          style={{
            width: 40,
            height: HEADER_HEIGHT,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            testID="files-toggle-tree"
            accessibilityLabel={treeOpen() ? '收起文件导航' : '显示文件导航'}
            hoverStyle={{ backgroundColor: token('dock-hover') }}
            style={{
              width: 28,
              height: 28,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
            }}
            onPress={toggleTree}
          >
            <Icon name="Folders" size={16} color={token('foreground')} />
          </Button>
        </View>
        <View style={{ width: hairline(), height: 12, flexShrink: 0, backgroundColor: dockRule() }} />
        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 12 }}>
          <If
            when={activePath() !== ''}
            else={
              <Text
                style={{
                  fontSize: 14,
                  lineHeight: 20,
                  numberOfLines: 1,
                  color: token('cp-ink-subtle'),
                }}
              >
                文件
              </Text>
            }
          >
            <PathBreadcrumb path={activePath} workspaceName={props.workspaceName} workspacePath={props.workspacePath} />
          </If>
        </View>
        <Toolbar
          accessibilityLabel="文件操作"
          style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 6 }}
        >
          <If
            when={diff() === null}
            else={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text
                  testID="files-turn-diff-label"
                  style={{
                    flexShrink: 0,
                    fontSize: 12,
                    lineHeight: 16,
                    fontVariant: 'tabular-nums',
                    color: token('cp-ink-subtle'),
                  }}
                >
                  {turnLabel()}
                </Text>
                <DockIconAction
                  testID="files-turn-diff-wrap"
                  icon="WrapText"
                  label="自动换行"
                  size={14}
                  active={wrap()}
                  onPress={() => wrap.set(!wrap())}
                />
              </View>
            }
          >
            <If
              when={richAvailable()}
              else={
                <If when={activePath() !== ''}>
                  <OpenActions
                    path={activePath}
                    wrap={wrap}
                    onToggleWrap={() => wrap.set(!wrap())}
                    onReload={() => {
                      if (activePath() !== '') void session.openFile(activePath())
                    }}
                    onOpen={props.onOpenExternalFile}
                  />
                </If>
              }
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <DockIconAction
                  testID="files-preview-mode"
                  icon={rich() ? 'Code' : 'Eye'}
                  label={rich() ? '查看源码' : '渲染预览'}
                  size={14}
                  active={rich()}
                  onPress={() => rich.set(!rich())}
                />
                <OpenActions
                  path={activePath}
                  wrap={wrap}
                  onToggleWrap={() => wrap.set(!wrap())}
                  onReload={() => {
                    if (activePath() !== '') void session.openFile(activePath())
                  }}
                  onOpen={props.onOpenExternalFile}
                />
              </View>
            </If>
          </If>
        </Toolbar>
      </View>

      <View
        testID="files-panel-body"
        onLayout={(event) => canvasWidth.set(event.bounds.size.width)}
        style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}
      >
        <If when={treeOpen()}>
          <View
            testID="files-tree-column"
            style={{
              width: treeColumnWidth(),
              flexShrink: 0,
              borderRightWidth: hairline(),
              borderRightColor: dockRule(),
            }}
          >
            <FilesDockPanel
              session={session}
              workspaceName={props.workspaceName}
              workspacePath={props.workspacePath}
              onOpenWorkspace={props.onOpenWorkspace}
            />
          </View>
          <TreeSplitter
            value={treeColumnWidth}
            max={maxTreeWidth}
            active={dragging}
            onActiveChange={(active) => dragging.set(active)}
            onResize={(width) => treeWidth.set(width)}
            onCollapse={toggleTree}
          />
        </If>
        <View testID="files-preview-column" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          <FilesPreviewBody session={session} wrap={wrap} rich={rich} />
        </View>
      </View>
    </View>
  )
}

function rootLabelOf(workspaceName?: string | null, workspacePath?: string | null): string | null {
  if (workspaceName !== undefined && workspaceName !== null && workspaceName !== '') return workspaceName
  const raw = (workspacePath ?? '').replace(/[\\/]+$/u, '')
  if (raw === '') return null
  const leaf = raw.slice(Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1)
  return leaf !== '' ? leaf : null
}

interface Crumb {
  readonly key: string
  readonly label: string
  readonly current: boolean
}

function crumbsOf(path: string, workspaceName?: string | null, workspacePath?: string | null): readonly Crumb[] {
  const clean = path.replace(/\\/gu, '/')
  const parts = clean.split('/').filter((part) => part !== '')
  const file = parts.at(-1) ?? path
  const root = rootLabelOf(workspaceName, workspacePath)
  const crumbs: Crumb[] = []
  if (root !== null) crumbs.push({ key: 'root', label: root, current: false })
  parts.slice(0, -1).forEach((segment, index) => {
    crumbs.push({ key: `parent-${String(index)}:${segment}`, label: segment, current: false })
  })
  crumbs.push({ key: 'file', label: file, current: true })
  return crumbs
}

function PathBreadcrumb(props: {
  readonly path: () => string
  readonly workspaceName?: string | null
  readonly workspacePath?: string | null
}) {
  const items = (): readonly Crumb[] => crumbsOf(props.path(), props.workspaceName, props.workspacePath)
  return (
    <View
      testID="files-viewer-path"
      style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 2, overflow: 'hidden' }}
    >
      <Each of={items()} key={(item) => item.key}>
        {(item, index) => (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 2,
              flexShrink: item().current ? 0 : 1,
              minWidth: item().current ? undefined : 0,
            }}
          >
            <If when={index() > 0}>
              <Icon name="ChevronRight" size={14} color={token('placeholder')} />
            </If>
            <If
              when={item().current}
              else={
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    numberOfLines: 1,
                    color: token('cp-ink-subtle'),
                  }}
                >
                  {item().label}
                </Text>
              }
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
                <FileTypeMark name={props.path()} size={14} />
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    numberOfLines: 1,
                    color: token('foreground'),
                  }}
                >
                  {item().label}
                </Text>
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  )
}

function OpenActions(props: {
  readonly path: () => string
  readonly wrap: { (): boolean; set: (value: boolean) => void }
  readonly onToggleWrap: () => void
  readonly onReload?: () => void
  readonly onOpen?: (path: string) => void
}) {
  const open = signal(false)
  return (
    <View
      style={{
        height: 28,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        borderWidth: hairline(),
        borderColor: token('input-border'),
        backgroundColor: token('input-surface'),
        overflow: 'hidden',
      }}
    >
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="files-viewer-open"
        accessibilityLabel="打开"
        disabled={props.onOpen === undefined}
        hoverStyle={{ backgroundColor: token('dock-hover') }}
        style={{
          height: 28,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingLeft: 8,
          paddingRight: 6,
          opacity: props.onOpen === undefined ? 0.5 : 1,
        }}
        onPress={() => props.onOpen?.(props.path())}
      >
        <Icon name="ExternalLink" size={16} color={token('foreground')} />
        打开
      </Button>
      <DropdownMenu
        testID="files-viewer-menu"
        align="end"
        open={open()}
        onOpenChange={(event) => open.set(event.open)}
        contentStyle={{ width: 208, minWidth: 208 }}
        trigger={
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            testID="files-viewer-menu-trigger"
            accessibilityLabel="更多打开操作"
            hoverStyle={{ backgroundColor: token('dock-hover') }}
            style={{
              height: 28,
              width: 20,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="ChevronDown" size={14} color={token('placeholder')} />
          </Button>
        }
      >
        <DropdownMenuCheckboxItem
          testID="files-viewer-wrap"
          checked={props.wrap()}
          onChange={() => {
            props.onToggleWrap()
          }}
        >
          <Icon name="WrapText" size={16} color={token('muted-foreground')} />
          自动换行
        </DropdownMenuCheckboxItem>
        <If when={props.onReload !== undefined}>
          <DropdownMenuItem
            testID="files-viewer-reload"
            onSelect={() => {
              props.onReload?.()
            }}
          >
            <Icon name="RotateCw" size={16} color={token('muted-foreground')} />
            重新读取
          </DropdownMenuItem>
        </If>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          testID="files-viewer-copy-path"
          onSelect={() => {
            void Clipboard.writeText(props.path())
          }}
        >
          <Icon name="Copy" size={16} color={token('muted-foreground')} />
          复制路径
        </DropdownMenuItem>
      </DropdownMenu>
    </View>
  )
}

function TreeSplitter(props: {
  readonly value: () => number
  readonly max: () => number
  readonly active: () => boolean
  readonly onActiveChange: (active: boolean) => void
  readonly onResize: (width: number) => void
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
  const clamp = (px: number): number => Math.max(TREE_MIN, Math.min(props.max(), Math.round(px)))
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      startWidth = props.value()
      props.onActiveChange(true)
    },
    onPanResponderMove: (_event, gesture) => {
      props.onResize(clamp(startWidth + gesture.dx))
    },
    onPanResponderRelease: () => props.onActiveChange(false),
    onPanResponderTerminate: () => props.onActiveChange(false),
  })

  const keyDown = (key: string, shift: boolean): void => {
    const step = shift ? 64 : 16
    if (key === 'ArrowLeft') props.onResize(clamp(props.value() - step))
    else if (key === 'ArrowRight') props.onResize(clamp(props.value() + step))
    else if (key === 'Home') props.onResize(TREE_MIN)
    else if (key === 'End') props.onResize(props.max())
  }

  return (
    <View
      testID="files-tree-splitter"
      role="button"
      accessibilityLabel="调整文件目录宽度"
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
        left: props.value() - SPLITTER_HIT / 2,
        width: SPLITTER_HIT,
        zIndex: 2,
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'col-resize',
      }}
    >
      <View
        style={{
          width: 2,
          height: '100%',
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('primary'),
          opacity: props.active() || hovering() ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 150,
          transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
          pointerEvents: 'none',
        }}
      />
    </View>
  )
}
