import { hairline, Icon, MarkdownProse } from '@poietica/design-system'
import { computed, Image, linkedSignal, openUrl, Scroll, signal, Text, token, View, WebView } from 'nsh'
import { DiffView, Editor } from 'nsh/base'
import { Button } from 'nsh-ui'
import type { FilesSession, TurnDiffView } from './files-session'
import { type DelimitedTable, parseDelimited, previewKindOf, resolveDocumentLink } from './preview-format'

const BYTES_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const ROW_NUMBER_WIDTH = 44
const CELL_MIN_WIDTH = 72
const CELL_MAX_WIDTH = 320
const CELL_CHAR_WIDTH = 7.2

export interface FilesPreviewProps {
  readonly session: FilesSession
  readonly wrap: { (): boolean; set: (value: boolean) => void }
  readonly rich: { (): boolean; set: (value: boolean) => void }
}

export function FilesPreviewBody(props: FilesPreviewProps) {
  const session = props.session
  const file = () => session.file()
  const diff = () => session.turnDiff()
  const activeTab = () => session.activeTab()
  const kind = (): ReturnType<typeof previewKindOf> => previewKindOf(file()?.path ?? '')

  const openDocumentLink = (url: string): void => {
    const current = file()
    if (current === null) return
    const target = resolveDocumentLink(url, current.path)
    if (target.kind === 'external') void openUrl(target.url).catch(() => undefined)
    else if (target.kind === 'file') void session.openFile(target.path)
  }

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
                        <If
                          when={session.imageData() !== null}
                          else={
                            <PanelPlaceholder
                              title="图片过大，未在面板内预览"
                              description={`${formatBytes(session.fileSize())}，可以用系统应用打开。`}
                            />
                          }
                        >
                          <ImagePreview
                            path={() => file()?.path ?? ''}
                            src={() => session.imageData() ?? ''}
                            size={session.fileSize}
                          />
                        </If>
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
            <If
              when={
                (kind() === 'markdown' || kind() === 'csv' || kind() === 'tsv' || kind() === 'html') && props.rich()
              }
              else={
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
                  <TruncatedNote file={file} />
                </View>
              }
            >
              <If when={kind() === 'markdown'}>
                <Scroll style={{ flex: 1, minHeight: 0 }}>
                  <View style={{ paddingHorizontal: 16, paddingVertical: 12, maxWidth: 820, width: '100%' }}>
                    <MarkdownProse
                      testID="files-markdown-preview"
                      markdown={file()?.text ?? ''}
                      selectable
                      onLinkPress={(event) => openDocumentLink(event.url)}
                    />
                    <TruncatedNote file={file} />
                  </View>
                </Scroll>
              </If>
              <If when={kind() === 'csv' || kind() === 'tsv'}>
                <DelimitedPreview
                  text={() => file()?.text ?? ''}
                  kind={kind() === 'tsv' ? 'tsv' : 'csv'}
                  size={session.fileSize}
                  truncated={file()?.truncated === true}
                />
              </If>
              <If when={kind() === 'html'}>
                <HtmlPreview text={() => file()?.text ?? ''} />
              </If>
            </If>
          </If>
        </If>
      </If>
    </View>
  )
}

function TruncatedNote(props: { readonly file: () => { readonly truncated: boolean; readonly size: number } | null }) {
  return (
    <If when={props.file()?.truncated === true}>
      <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingVertical: 8 }}>
        <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.6, color: token('foreground') }}>
          文件有 {formatBytes(props.file()?.size ?? 0)}，这里只显示开头一段。
        </Text>
      </View>
    </If>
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

function ImagePreview(props: { readonly path: () => string; readonly src: () => string; readonly size: () => number }) {
  const natural = linkedSignal<{ readonly width: number; readonly height: number } | null>(() => {
    void props.src()
    return null
  })
  const failed = linkedSignal<boolean>(() => {
    void props.src()
    return false
  })
  const actual = linkedSignal<boolean>(() => {
    void props.path()
    return false
  })
  const dimensions = (): string => {
    const size = natural()
    return size === null ? '' : `${String(size.width)} × ${String(size.height)}`
  }
  return (
    <View testID="files-image-preview" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        style={{
          height: 32,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          borderBottomWidth: hairline(),
          borderBottomColor: token('divider-subtle'),
        }}
      >
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            color: token('cp-ink-subtle'),
            numberOfLines: 1,
          }}
        >
          {[dimensions(), formatBytes(props.size())].filter((part) => part !== '').join(' · ')}
        </Text>
        <ImageModeButton label={actual() ? '适应窗口' : '原始尺寸'} onPress={() => actual.set(!actual())} />
      </View>
      <If
        when={failed()}
        else={
          <If
            when={actual() && natural() !== null}
            else={
              <View style={{ flex: 1, minHeight: 0, padding: 12 }}>
                <Image
                  src={props.src()}
                  accessibilityLabel="图片预览"
                  fadeDuration={0}
                  onLoad={(event) => natural.set({ width: event.size.width, height: event.size.height })}
                  onError={() => failed.set(true)}
                  style={{ flex: 1, alignSelf: 'stretch', objectFit: 'contain' }}
                />
              </View>
            }
          >
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <Scroll horizontal style={{ flexGrow: 0 }}>
                <View style={{ padding: 12 }}>
                  <Image
                    src={props.src()}
                    accessibilityLabel="图片预览"
                    fadeDuration={0}
                    onError={() => failed.set(true)}
                    style={{
                      width: natural()?.width ?? 0,
                      height: natural()?.height ?? 0,
                      objectFit: 'none',
                    }}
                  />
                </View>
              </Scroll>
            </Scroll>
          </If>
        }
      >
        <PanelPlaceholder title="图片没能加载" description="文件可能已被删除，或格式不受支持。" />
      </If>
    </View>
  )
}

function ImageModeButton(props: { readonly label: string; readonly onPress: () => void }) {
  const hovering = signal(false)
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        height: 24,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 8,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: hovering() ? token('dock-hover') : 'transparent',
      }}
    >
      {props.label}
    </Button>
  )
}

function DelimitedPreview(props: {
  readonly text: () => string
  readonly kind: 'csv' | 'tsv'
  readonly size: () => number
  readonly truncated: boolean
}) {
  const table = computed<DelimitedTable>(() => parseDelimited(props.text(), props.kind === 'tsv' ? '\t' : ','))
  const widths = computed<readonly number[]>(() => {
    const current = table()
    const columns = Math.max(current.header.length, ...current.rows.map((row) => row.length), 1)
    const result: number[] = []
    for (let column = 0; column < columns; column += 1) {
      let longest = current.header[column]?.length ?? 0
      for (const row of current.rows) longest = Math.max(longest, row[column]?.length ?? 0)
      result.push(Math.max(CELL_MIN_WIDTH, Math.min(CELL_MAX_WIDTH, 28 + Math.min(longest, 40) * CELL_CHAR_WIDTH)))
    }
    return result
  })
  const headerCells = computed<readonly { readonly index: number; readonly text: string }[]>(() => {
    const count = widths().length
    return Array.from({ length: count }, (_, index) => ({
      index,
      text: table().header[index] ?? '',
    }))
  })
  const totalWidth = computed(() => ROW_NUMBER_WIDTH + widths().reduce((sum, width) => sum + width, 0))
  const note = computed<string | null>(() => {
    const current = table()
    if (current.truncated) return `只显示前 ${String(current.rows.length)} 行、前 ${String(widths().length)} 列。`
    if (props.truncated) return `文件有 ${formatBytes(props.size())}，表格只解析了开头一段。`
    return null
  })
  return (
    <View testID="files-table-preview" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <If
        when={table().rows.length > 0 || table().header.length > 0}
        else={<PanelPlaceholder title="空表格" description="" />}
      >
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <Scroll horizontal>
            <View style={{ width: totalWidth(), padding: 12 }}>
              <View
                style={{
                  flexDirection: 'row',
                  borderBottomWidth: hairline(),
                  borderBottomColor: token('divider-subtle'),
                  backgroundColor: token('cp-timeline-output-surface'),
                }}
              >
                <TableCell width={ROW_NUMBER_WIDTH} text="#" muted />
                <Each of={headerCells()} key={(cell) => String(cell.index)}>
                  {(cell) => <TableCell width={widths()[cell().index] ?? CELL_MIN_WIDTH} text={cell().text} bold />}
                </Each>
              </View>
              <Each of={table().rows} key="index">
                {(row, rowIndex) => (
                  <View
                    style={{
                      flexDirection: 'row',
                      borderBottomWidth: hairline(),
                      borderBottomColor: token('divider-subtle'),
                    }}
                  >
                    <TableCell width={ROW_NUMBER_WIDTH} text={String(rowIndex() + 1)} muted />
                    <Each of={row()} key="index">
                      {(cell, columnIndex) => (
                        <TableCell width={widths()[columnIndex()] ?? CELL_MIN_WIDTH} text={cell()} />
                      )}
                    </Each>
                  </View>
                )}
              </Each>
              <If when={note() !== null}>
                <View style={{ paddingVertical: 8 }}>
                  <Text style={{ fontSize: 12, lineHeight: 16, color: token('cp-ink-subtle') }}>{note() ?? ''}</Text>
                </View>
              </If>
            </View>
          </Scroll>
        </Scroll>
      </If>
    </View>
  )
}

function TableCell(props: {
  readonly width: number
  readonly text: string
  readonly bold?: boolean
  readonly muted?: boolean
}) {
  return (
    <View
      style={{
        width: props.width,
        flexShrink: 0,
        paddingVertical: 5,
        paddingHorizontal: 8,
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          fontFamily: props.muted === true ? token('font-mono') : undefined,
          fontWeight: props.bold === true ? '600' : 'normal',
          color: props.muted === true ? token('cp-ink-subtle') : token('cp-timeline-body-ink'),
          numberOfLines: 1,
        }}
      >
        {props.text}
      </Text>
    </View>
  )
}

function HtmlPreview(props: { readonly text: () => string }) {
  const failed = linkedSignal<string | null>(() => {
    void props.text()
    return null
  })
  return (
    <View testID="files-html-preview" style={{ flex: 1, minHeight: 0 }}>
      <If when={failed() === null} else={<PanelPlaceholder title="HTML 没能预览" description={failed() ?? ''} />}>
        <WebView
          testID="files-html-webview"
          html={props.text()}
          incognito
          style={{ flex: 1, minHeight: 0 }}
          onError={(event) => failed.set(event.message)}
        />
      </If>
    </View>
  )
}

export function PanelPlaceholder(props: {
  readonly title: string
  readonly description: string
  readonly icon?: 'FolderNetwork' | 'FileDiff' | 'FileText'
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
        <Icon name={props.icon ?? 'FolderNetwork'} color={token('foreground')} />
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
