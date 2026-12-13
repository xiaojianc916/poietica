import { AppMenu, AppMenuItem, color, Icon } from '@poietica/design-system/nsh'
import { Scroll, signal, Text, View } from 'nsh'
import { DiffView } from 'nsh/base'
import type { ReviewFileView, ReviewSession } from './review-session'

/*
 * 右坞「审查」：工具栏（比较基准 / 加减数 / 刷新）+ 差异行带 + 右侧文件树（240）。
 * 工具栏 24 高、px 10；卡头 28 高；树行 24。对照 features/review/src/ui/review-pane.tsx 与 review-pane.css。
 */

export interface ReviewDockPanelProps {
  readonly session: ReviewSession
  readonly workspaceName: string | null
}

const TREE_WIDTH = 240
const DIFF_MAX = 640
const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

export function ReviewDockPanel(props: ReviewDockPanelProps) {
  const session = props.session
  const expanded = signal<ReadonlySet<string>>(new Set())
  const files = () => session.files()
  const adds = () => files().reduce((sum, file) => sum + file.additions, 0)
  const removes = () => files().reduce((sum, file) => sum + file.deletions, 0)
  const open = (path: string) => {
    const next = new Set(expanded())
    if (next.has(path)) next.delete(path)
    else next.add(path)
    expanded.set(next)
    if (next.has(path)) void session.select(path)
  }

  return (
    <View testID="review-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        style={{
          height: 24,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: color('cp-hairline'),
        }}
      >
        <AppMenu
          testID="review-base-menu"
          trigger={
            <View
              role="button"
              accessibilityLabel="比较基准"
              hoverStyle={{ backgroundColor: color('control-hover') }}
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
                {session.base() === 'index' ? '已暂存' : '未提交'}
              </Text>
              <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
            </View>
          }
        >
          <AppMenuItem checked={session.base() === 'HEAD'} onSelect={() => void session.setBase('HEAD')}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>未提交</Text>
          </AppMenuItem>
          <AppMenuItem checked={session.base() === 'index'} onSelect={() => void session.setBase('index')}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>已暂存</Text>
          </AppMenuItem>
        </AppMenu>
        <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 16, color: color('success') }}>+{adds()}</Text>
        <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 16, color: color('destructive') }}>
          −{removes()}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          testID="review-refresh"
          role="button"
          accessibilityLabel="刷新审查"
          onPress={() => void session.refresh()}
          hoverStyle={{ backgroundColor: color('control-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="RefreshCw" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      {session.error() === null ? null : (
        <View style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>{session.error()}</Text>
        </View>
      )}

      <View style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
        <Scroll style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {files().length === 0 ? (
            <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 40 }}>
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                没有待审查的改动。
              </Text>
            </View>
          ) : (
            <Each of={files()} key={(file) => file.path}>
              {(file) => (
                <FileCard
                  file={file()}
                  open={expanded().has(file().path) || session.selected() === file().path}
                  patch={session.selected() === file().path ? session.patch() : null}
                  onToggle={() => open(file().path)}
                />
              )}
            </Each>
          )}
        </Scroll>

        <View
          testID="review-tree"
          style={{
            width: TREE_WIDTH,
            flexShrink: 0,
            minHeight: 0,
            borderLeftWidth: 1,
            borderLeftColor: color('cp-hairline'),
          }}
        >
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
              <Each of={files()} key={(file) => file.path}>
                {(file) => (
                  <View
                    testID={`review-tree-${file().path}`}
                    role="button"
                    accessibilityLabel={file().path}
                    onPress={() => void session.select(file().path)}
                    hoverStyle={{ backgroundColor: color('control-hover') }}
                    style={{
                      height: 24,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 8,
                      borderRadius: 6,
                      backgroundColor: session.selected() === file().path ? color('sidebar-accent') : 'transparent',
                    }}
                  >
                    <Icon name="FileText" color={color('muted-foreground')} size={14} />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 12,
                        lineHeight: 16,
                        numberOfLines: 1,
                        color: color('foreground'),
                      }}
                    >
                      {file().path}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </View>
    </View>
  )
}

function FileCard(props: { file: ReviewFileView; open: boolean; patch: string | null; onToggle: () => void }) {
  return (
    <View style={{ flexDirection: 'column' }}>
      <View
        testID={`review-file-${props.file.path}`}
        role="button"
        accessibilityLabel={props.file.path}
        onPress={props.onToggle}
        hoverStyle={{ backgroundColor: color('control-hover') }}
        style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}
      >
        <Text
          style={{
            flexShrink: 0,
            fontSize: 13,
            lineHeight: 17.55,
            fontWeight: '550',
            color: color('foreground'),
          }}
        >
          {baseName(props.file.path)}
        </Text>
        <Text
          style={{
            flex: 1,
            fontSize: 13,
            lineHeight: 17.55,
            opacity: 0.5,
            numberOfLines: 1,
            color: color('foreground'),
          }}
        >
          {dirName(props.file.path)}
        </Text>
        <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 16, color: color('success') }}>
          +{props.file.additions}
        </Text>
        <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 16, color: color('destructive') }}>
          −{props.file.deletions}
        </Text>
      </View>
      {props.open && props.patch !== null ? (
        <DiffView
          testID={`review-diff-${props.file.path}`}
          patch={props.patch}
          layout="unified"
          fontSize={12}
          lineHeight={20}
          contentInset={{ top: 6, bottom: 6 }}
          style={{ height: diffHeight(patchRows(props.patch)) }}
        />
      ) : null}
    </View>
  )
}

function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut === -1 ? path : path.slice(cut + 1)
}

function dirName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut === -1 ? '' : path.slice(0, cut)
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
  return Math.min(DIFF_MAX, Math.max(40, rows * 20 + 12))
}
