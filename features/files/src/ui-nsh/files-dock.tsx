import { color, Icon, TextField } from '@poietica/design-system/nsh'
import { Scroll, signal, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import type { FileEntryView, FilesSession } from './files-session'

/*
 * 右坞「文件」：左边树、右边预览（对照 features/files/src/ui 的 tree-pane / viewer）。
 * 树头 24 高（folder + 工作区名 + 刷新），筛选框 28 圆角药丸，树行 24、缩进 12 一档；
 * 预览头同 24 高，正文交给 TextView 的代码块。
 */

export interface FilesDockPanelProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
}

const TREE_WIDTH = 240

export function FilesDockPanel(props: FilesDockPanelProps) {
  const query = signal('')
  const session = props.session
  const file = () => session.file()

  return (
    <View testID="files-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
      <View
        testID="files-tree"
        style={{
          width: TREE_WIDTH,
          flexShrink: 0,
          minHeight: 0,
          borderRightWidth: 1,
          borderRightColor: color('cp-hairline'),
        }}
      >
        <View
          style={{
            height: 24,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            borderBottomWidth: 1,
            borderBottomColor: color('cp-hairline'),
          }}
        >
          <View style={{ opacity: 0.5 }}>
            <Icon name="FolderTree" color={color('foreground')} size={16} />
          </View>
          <Text
            style={{
              flex: 1,
              fontSize: 12,
              lineHeight: 14.4,
              fontWeight: '500',
              opacity: 0.7,
              numberOfLines: 1,
              color: color('foreground'),
            }}
          >
            {props.workspaceName ?? '工作区'}
          </Text>
          <View
            role="button"
            accessibilityLabel="刷新"
            onPress={() => void session.loadDir('')}
            hoverStyle={{ backgroundColor: color('control-hover') }}
            style={{ width: 20, height: 20, borderRadius: 5, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="RefreshCw" color={color('muted-foreground')} size={14} />
          </View>
        </View>

        <View style={{ flexShrink: 0, paddingHorizontal: 8, paddingVertical: 8 }}>
          <View
            style={{
              height: 28,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 10,
              paddingRight: 8,
              borderWidth: 1,
              borderColor: color('cp-hairline'),
              borderRadius: 999,
            }}
          >
            <Icon name="Search" color={color('placeholder')} size={14} />
            <View style={{ flex: 1 }}>
              <TextField
                testID="files-tree-filter"
                value={query()}
                placeholder="筛选文件…"
                onChange={(value) => query.set(value)}
                style={{ minHeight: 24, paddingVertical: 0, borderWidth: 0, backgroundColor: 'transparent' }}
              />
            </View>
          </View>
        </View>

        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
            <TreeRows session={session} path="" depth={0} query={query()} />
          </View>
        </Scroll>
      </View>

      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <View
          style={{
            height: 24,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            borderBottomWidth: 1,
            borderBottomColor: color('cp-hairline'),
          }}
        >
          <Text
            testID="files-preview-path"
            style={{
              flex: 1,
              fontFamily: MONO,
              fontSize: 12,
              lineHeight: 14.4,
              numberOfLines: 1,
              color: color('muted-foreground'),
            }}
          >
            {file()?.path ?? '文件预览'}
          </Text>
        </View>
        {file() === null ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>选择一个文件查看。</Text>
          </View>
        ) : (
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ padding: 12 }}>
              <TextView
                testID="files-dock-content"
                document={{
                  blocks: [{ type: 'codeBlock', code: file()?.text ?? '', language: languageOf(file()?.path ?? '') }],
                }}
                selectable
                codeBlockLanguageLabel={false}
                styles={{
                  root: { fontSize: 12, lineHeight: 19 },
                  codeBlock: { marginTop: 0, borderWidth: 0, padding: 0, backgroundColor: 'transparent' },
                  codeBlockCode: { padding: 0, fontSize: 12, lineHeight: 19 },
                }}
              />
              {file()?.truncated === true ? (
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground'), marginTop: 8 }}>
                  只读了文件开头一段。
                </Text>
              ) : null}
            </View>
          </Scroll>
        )}
      </View>
    </View>
  )
}

function TreeRows(props: { session: FilesSession; path: string; depth: number; query: string }) {
  const needle = props.query.trim().toLowerCase()
  const entries = () =>
    needle === ''
      ? props.session.entriesOf(props.path)
      : props.session.entriesOf(props.path).filter((entry) => entry.name.toLowerCase().includes(needle))
  return (
    <Each of={entries()} key={(entry) => entry.path}>
      {(entry) => (
        <View>
          <TreeRow
            entry={entry()}
            depth={props.depth}
            expanded={props.session.expanded().has(entry().path)}
            selected={props.session.file()?.path === entry().path}
            onPress={() => {
              if (entry().kind === 'directory') void props.session.toggleDir(entry().path)
              else void props.session.openFile(entry().path)
            }}
          />
          {entry().kind === 'directory' && props.session.expanded().has(entry().path) ? (
            <TreeRows session={props.session} path={entry().path} depth={props.depth + 1} query={props.query} />
          ) : null}
        </View>
      )}
    </Each>
  )
}

function TreeRow(props: {
  entry: FileEntryView
  depth: number
  expanded: boolean
  selected: boolean
  onPress: () => void
}) {
  return (
    <View
      testID={`tree-${props.entry.path}`}
      role="button"
      accessibilityLabel={props.entry.name}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{
        height: 24,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: 8 + props.depth * 12,
        paddingRight: 8,
        borderRadius: 6,
        backgroundColor: props.selected ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Icon
        name={props.entry.kind === 'directory' ? (props.expanded ? 'FolderOpen' : 'FolderClosed') : 'FileText'}
        color={color('muted-foreground')}
        size={14}
      />
      <Text
        style={{
          flex: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          color: props.entry.ignored ? color('placeholder') : color('foreground'),
        }}
      >
        {props.entry.name}
      </Text>
    </View>
  )
}

const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

const LANGUAGES: Readonly<Record<string, string>> = {
  c: 'c',
  cpp: 'cpp',
  css: 'css',
  go: 'go',
  html: 'html',
  java: 'java',
  js: 'javascript',
  json: 'json',
  jsx: 'jsx',
  md: 'markdown',
  py: 'python',
  rs: 'rust',
  sh: 'bash',
  sql: 'sql',
  toml: 'toml',
  ts: 'typescript',
  tsx: 'tsx',
  yaml: 'yaml',
  yml: 'yaml',
}

function languageOf(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? 'text' : (LANGUAGES[path.slice(dot + 1).toLowerCase()] ?? 'text')
}
