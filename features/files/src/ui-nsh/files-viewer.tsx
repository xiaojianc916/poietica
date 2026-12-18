import { FileTypeMark, hairline, Icon } from '@poietica/design-system/nsh'
import { Scroll, signal, Text, token, View } from 'nsh'
import { DiffView, TextView } from 'nsh/base'
import { DockIconAction, dockRule } from './files-dock'
import type { FilesSession, TurnDiffView } from './files-session'

const HEADER_HEIGHT = 32

const BYTES_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

export interface FilesViewerPanelProps {
  readonly session: FilesSession
}

export function FilesViewerPanel(props: FilesViewerPanelProps) {
  const file = () => props.session.file()
  const diff = () => props.session.turnDiff()
  const activeTab = () => props.session.activeTab()
  const path = (): string => diff()?.path ?? activeTab()?.path ?? ''
  const wrap = signal(true)

  return (
    <If
      when={activeTab() !== null}
      else={
        <PanelPlaceholder title="还没有打开文件" description="在「文件」里点一个文件，或者点对话里提到的文件名。" />
      }
    >
      <View testID="files-viewer" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View
          style={{
            height: HEADER_HEIGHT,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            borderBottomWidth: hairline(),
            borderBottomColor: dockRule(),
          }}
        >
          <If when={path() === ''} else={<FileTypeMark name={path()} />}>
            <View style={{ width: 16, height: 16 }} />
          </If>
          <Text
            testID="files-viewer-path"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 12,
              lineHeight: 16,
              numberOfLines: 1,
              opacity: 0.7,
              color: token('foreground'),
            }}
          >
            {path()}
          </Text>
          <If when={diff() !== null}>
            <DockIconAction
              testID="files-viewer-wrap"
              icon="TextWrap"
              label="自动换行"
              active={wrap()}
              onPress={() => wrap.set(!wrap())}
            />
          </If>
          <If when={diff() === null}>
            <DockIconAction
              testID="files-viewer-reload"
              icon="RefreshCw"
              label="重新读取"
              onPress={() => {
                if (path() !== '') void props.session.openFile(path())
              }}
            />
          </If>
        </View>

        <If when={diff() === null} else={<TurnDiffPanel diff={diff as () => TurnDiffView} wrap={wrap} />}>
          <If
            when={file() !== null}
            else={
              <If
                when={props.session.error() !== null}
                else={
                  <If
                    when={props.session.binary()}
                    else={
                      <If when={props.session.image()} else={<PanelPlaceholder title="正在读取…" description="" />}>
                        <PanelPlaceholder title="图片暂不可预览" description={formatBytes(props.session.fileSize())} />
                      </If>
                    }
                  >
                    <PanelPlaceholder
                      title="这是一个二进制文件"
                      description={`${formatBytes(props.session.fileSize())}，无法在这里预览。`}
                    />
                  </If>
                }
              >
                <PanelPlaceholder title="读不到这个文件" description={props.session.error() ?? ''} />
              </If>
            }
          >
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ padding: 12 }}>
                <TextView
                  testID="files-viewer-content"
                  document={{
                    blocks: [
                      {
                        type: 'codeBlock',
                        code: file()?.text ?? '',
                        language: languageOf(file()?.path ?? ''),
                        wrap: wrap(),
                      },
                    ],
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
                  <Text
                    style={{ fontSize: 12, lineHeight: 16, opacity: 0.6, color: token('foreground'), marginTop: 8 }}
                  >
                    文件有 {formatBytes(file()?.size ?? 0)}，这里只显示开头一段。
                  </Text>
                ) : null}
              </View>
            </Scroll>
          </If>
        </If>
      </View>
    </If>
  )
}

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
          borderBottomWidth: hairline(),
          borderBottomColor: dockRule(),
        }}
      >
        <FileTypeMark name={diff().path} />
        <Text
          testID="files-turn-diff-path"
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            opacity: 0.7,
            color: token('foreground'),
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
            color: token('foreground'),
          }}
        >
          {label()}
        </Text>
        <DockIconAction
          testID="files-turn-diff-wrap"
          icon="TextWrap"
          label="自动换行"
          active={props.wrap()}
          onPress={() => props.wrap.set(!props.wrap())}
        />
      </View>

      {diff().binary ? (
        <PanelPlaceholder title="二进制文件" description="没有可对比的文本。图片、音视频、压缩包不能按行比较。" />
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

export function PanelPlaceholder(props: {
  readonly title: string
  readonly description: string
  readonly icon?: 'FolderTree' | 'FileDiff' | 'FileText'
}) {
  return (
    <View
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
        <Icon name={props.icon ?? 'FolderTree'} color={token('foreground')} />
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
        {props.title}
      </Text>
      <If when={props.description !== ''}>
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            opacity: 0.5,
            color: token('foreground'),
            textAlign: 'center',
          }}
        >
          {props.description}
        </Text>
      </If>
    </View>
  )
}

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

function formatBytes(value: number): string {
  if (value < 1024) return `${BYTES_FORMAT.format(value)}\u00A0B`
  if (value < 1024 * 1024) return `${BYTES_FORMAT.format(value / 1024)}\u00A0KB`
  return `${BYTES_FORMAT.format(value / (1024 * 1024))}\u00A0MB`
}
