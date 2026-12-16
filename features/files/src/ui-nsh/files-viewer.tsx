import { color, Icon } from '@poietica/design-system/nsh'
import { Scroll, signal, Text, View } from 'nsh'
import { DiffView, TextView } from 'nsh/base'
import { dockRule } from './files-dock'
import type { FilesSession, TurnDiffView } from './files-session'

/*
 * 右坞「文件预览」：开着的那个文件（与目录树是两个格，点文件时开成坞里的另一个标签）。
 *
 * 照 features/files/src/ui/viewer.tsx：头 32 高、px 10、下缘坞内细线 —— 文件类型字形 +
 * 路径（12px 等宽、七成）+ 右端「重新读取」24 见方；正文是只读的代码块（按扩展名着色）。
 */

const HEADER_HEIGHT = 32
const HEADER_ACTION = 24

export interface FilesViewerPanelProps {
  readonly session: FilesSession
}

export function FilesViewerPanel(props: FilesViewerPanelProps) {
  const file = () => props.session.file()
  const diff = () => props.session.turnDiff()
  const wrap = signal(true)
  return (
    <View testID="files-viewer" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If when={diff() === null} else={<TurnDiffPanel diff={diff as () => TurnDiffView} wrap={wrap} />}>
        <View
          style={{
            height: HEADER_HEIGHT,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            borderBottomWidth: 1,
            borderBottomColor: dockRule(),
          }}
        >
          <Icon name="FileText" color={color('muted-foreground')} />
          <Text
            testID="files-viewer-path"
            style={{
              flexShrink: 1,
              fontFamily: MONO,
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              opacity: 0.7,
              color: color('foreground'),
            }}
          >
            {file()?.path ?? '文件预览'}
          </Text>
          <View style={{ flex: 1 }} />
          <View
            role="button"
            accessibilityLabel="重新读取"
            onPress={() => {
              const path = file()?.path
              if (path !== undefined) void props.session.openFile(path)
            }}
            hoverStyle={{ backgroundColor: color('dock-hover') }}
            style={{
              width: HEADER_ACTION,
              height: HEADER_ACTION,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 6,
              opacity: 0.6,
            }}
          >
            <Icon name="RefreshCw" color={color('foreground')} />
          </View>
        </View>

        {file() === null ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>选择一个文件查看。</Text>
          </View>
        ) : (
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ padding: 12 }}>
              <TextView
                testID="files-viewer-content"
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
      </If>
    </View>
  )
}

/* 一格回合改动（照旧 files/viewer.tsx 的 DiffView）：头 32 高（路径 + 第 N 轮/新建/删除 + 换行），正文 DiffView。 */
function TurnDiffPanel(props: {
  readonly diff: () => TurnDiffView
  readonly wrap: { (): boolean; set: (value: boolean) => void }
}) {
  const diff = () => props.diff()
  const label = (): string =>
    `第 ${String(diff().turn)} 轮${diff().before === null ? ' · 新建' : ''}${diff().after === null ? ' · 删除' : ''}`
  return (
    <View testID="files-turn-diff" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        style={{
          height: HEADER_HEIGHT,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: dockRule(),
        }}
      >
        <Icon name="FileText" color={color('muted-foreground')} />
        <Text
          testID="files-turn-diff-path"
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontFamily: MONO,
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            opacity: 0.7,
            color: color('foreground'),
          }}
        >
          {diff().path}
        </Text>
        <Text
          testID="files-turn-diff-label"
          style={{
            flexShrink: 0,
            fontSize: 12,
            lineHeight: 16,
            fontVariant: 'tabular-nums',
            opacity: 0.6,
            color: color('foreground'),
          }}
        >
          {label()}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          testID="files-turn-diff-wrap"
          role="button"
          accessibilityLabel="自动换行"
          accessibilityState={{ selected: props.wrap() }}
          onPress={() => props.wrap.set(!props.wrap())}
          hoverStyle={{ backgroundColor: color('dock-hover') }}
          style={{
            width: HEADER_ACTION,
            height: HEADER_ACTION,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
            backgroundColor: props.wrap() ? color('dock-hover') : 'transparent',
            opacity: props.wrap() ? 1 : 0.6,
          }}
        >
          <Icon name="TextWrap" color={color('foreground')} />
        </View>
      </View>

      {diff().binary ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 24 }}>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
            二进制文件
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.5, color: color('foreground') }}>
            没有可对比的文本。图片、音视频、压缩包不能按行比较。
          </Text>
        </View>
      ) : (
        <DiffView
          testID="files-turn-diff-content"
          oldValue={diff().before ?? ''}
          newValue={diff().after ?? ''}
          language={diff().path}
          layout="unified"
          fontSize={12}
          lineHeight={20}
          contentInset={{ top: 6, bottom: 6 }}
          softWrap={props.wrap()}
          style={{ flex: 1, minHeight: 0 }}
        />
      )}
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
