import { Icon } from '@poietica/design-system'
import { Text, token, View } from 'nsh'
import { DiffView, Editor } from 'nsh/base'
import type { FilesSession, TurnDiffView } from './files-session'

const BYTES_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

export interface FilesPreviewProps {
  readonly session: FilesSession
  readonly wrap: { (): boolean; set: (value: boolean) => void }
}

export function FilesPreviewBody(props: FilesPreviewProps) {
  const session = props.session
  const file = () => session.file()
  const diff = () => session.turnDiff()
  const activeTab = () => session.activeTab()

  return (
    <View testID="files-viewer" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If when={diff() === null} else={<TurnDiffBody diff={diff as () => TurnDiffView} wrap={props.wrap} />}>
        <If when={activeTab() !== null} else={<PreviewEmpty />}>
          <If
            when={file() !== null}
            else={
              <If
                when={session.error() !== null}
                else={
                  <If
                    when={session.binary()}
                    else={
                      <If when={session.image()} else={<PanelPlaceholder title="正在读取…" description="" />}>
                        <PanelPlaceholder title="图片暂不可预览" description={formatBytes(session.fileSize())} />
                      </If>
                    }
                  >
                    <PanelPlaceholder
                      title="这是一个二进制文件"
                      description={`${formatBytes(session.fileSize())}，无法在这里预览。`}
                    />
                  </If>
                }
              >
                <PanelPlaceholder title="读不到这个文件" description={session.error() ?? ''} />
              </If>
            }
          >
            <View style={{ flex: 1, minHeight: 0 }}>
              <Editor
                testID="files-viewer-content"
                value={file()?.text ?? ''}
                language={languageOf(file()?.path ?? '')}
                readOnly
                lineNumbers
                folding={false}
                activeLine={false}
                softWrap={props.wrap()}
                scrollBeyondLastLine={false}
                fontSize={12}
                lineHeight={20}
                style={{ flex: 1, minHeight: 0 }}
              />
              <If when={file()?.truncated === true}>
                <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.6, color: token('foreground') }}>
                    文件有 {formatBytes(file()?.size ?? 0)}，这里只显示开头一段。
                  </Text>
                </View>
              </If>
            </View>
          </If>
        </If>
      </If>
    </View>
  )
}

function PreviewEmpty() {
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 16,
      }}
    >
      <Icon name="FolderOpen" size={24} color={token('cp-ink-subtle')} />
      <Text style={{ fontSize: 14, lineHeight: 20, color: token('cp-ink-subtle') }}>从目录中选择一个文件</Text>
    </View>
  )
}

function TurnDiffBody(props: {
  readonly diff: () => TurnDiffView
  readonly wrap: { (): boolean; set: (value: boolean) => void }
}) {
  const diff = () => props.diff()
  return (
    <View testID="files-turn-diff" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If
        when={diff().binary}
        else={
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
        }
      >
        <PanelPlaceholder title="二进制文件" description="没有可对比的文本。图片、音视频、压缩包不能按行比较。" />
      </If>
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
