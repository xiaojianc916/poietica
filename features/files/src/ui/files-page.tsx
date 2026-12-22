import { Page, Pressable, Section } from '@poietica/design-system'
import { Text, token, View } from 'nsh'
import { TextView } from 'nsh/base'
import type { FileEntryView, FilesSession } from './files-session'

export interface FilesPageProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
}

export function FilesPage(props: FilesPageProps) {
  const session = props.session
  const title = () => (session.path() === '' ? (props.workspaceName ?? '文件') : session.path())
  const file = () => session.file()

  return (
    <Page testID="files-page" title="文件" subtitle={title()}>
      {session.error() === null ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('destructive') }}>{session.error()}</Text>
      )}

      <Section title={session.path() === '' ? '工作区根目录' : session.path()}>
        <Pressable
          testID="files-up"
          accessibilityLabel="上一级"
          onPress={() => void session.up()}
          hoverStyle={{ backgroundColor: token('accent') }}
          style={{
            height: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 14,
            borderBottomWidth: 1,
            borderBottomColor: token('cp-hairline'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 18, color: token('muted-foreground') }}>..</Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>上一级</Text>
        </Pressable>
        <Each of={session.entries()} key={(entry) => entry.path}>
          {(entry) => <EntryRow entry={entry()} onPress={() => void session.openEntry(entry())} />}
        </Each>
        {session.truncated() ? (
          <View style={{ paddingVertical: 8, paddingHorizontal: 14 }}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
              还有没列出的条目（超过上限）。
            </Text>
          </View>
        ) : null}
      </Section>

      {file() === null ? (
        session.binary() || session.image() ? (
          <Section title="预览">
            <View style={{ paddingVertical: 16, paddingHorizontal: 14 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, color: token('muted-foreground') }}>
                {session.image() ? '这是一张图片，图片预览随 M5 的资源通道落地。' : '这是二进制文件，不预览正文。'}
              </Text>
            </View>
          </Section>
        ) : null
      ) : (
        <Section title={file()?.path ?? ''}>
          <View style={{ padding: 12 }}>
            <TextView
              testID="files-content"
              document={{
                blocks: [
                  {
                    type: 'codeBlock',
                    code: file()?.text ?? '',
                    language: languageOf(file()?.path ?? ''),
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
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground'), marginTop: 8 }}>
                只读了文件开头一段。
              </Text>
            ) : null}
          </View>
        </Section>
      )}
    </Page>
  )
}

function EntryRow(props: { entry: FileEntryView; onPress: () => void }) {
  return (
    <Pressable
      testID={`file-${props.entry.path}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('accent') }}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        borderBottomWidth: 1,
        borderBottomColor: token('cp-hairline'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <Text
        style={{
          flex: 1,
          fontSize: 13,
          lineHeight: 18,
          numberOfLines: 1,
          color: props.entry.ignored ? token('muted-foreground') : token('foreground'),
        }}
      >
        {props.entry.kind === 'directory' ? `${props.entry.name}/` : props.entry.name}
      </Text>
    </Pressable>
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
