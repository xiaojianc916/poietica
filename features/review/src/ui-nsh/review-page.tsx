import { Button, color, Page, Section, Segmented } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import { DiffView } from 'nsh/base'
import type { ReviewSession } from './review-session'

/*
 * 代码审查页：分支/改动清单 + 选中文件的行带。
 * 清单行 40 高（路径 + 增删数 + 暂存键），行带按补丁行数取高、最多 40rem。
 */

export interface ReviewPageProps {
  readonly session: ReviewSession
  readonly workspaceName: string | null
}

const BASE_OPTIONS = [
  { value: 'HEAD', label: '全部改动' },
  { value: 'index', label: '已暂存' },
] as const

export function ReviewPage(props: ReviewPageProps) {
  const session = props.session
  const branch = () => session.status()?.branch ?? props.workspaceName ?? '未选择项目'
  const files = () => session.files()

  return (
    <Page testID="review-page" title="代码审查" subtitle={branch()}>
      <View style={{ gap: 16, alignSelf: 'flex-start' }}>
        <Segmented
          testID="review-base"
          value={session.base()}
          options={BASE_OPTIONS}
          onChange={(base) => void session.setBase(base)}
        />
      </View>

      {session.error() === null ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{session.error()}</Text>
      )}

      <Section title={`改动（${String(files().length)}）`}>
        {files().length === 0 ? (
          <View style={{ paddingVertical: 16, paddingHorizontal: 14 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>没有待审查的改动。</Text>
          </View>
        ) : (
          <Each of={files()} key={(file) => file.path}>
            {(file) => (
              <View
                testID={`review-file-${file().path}`}
                role="button"
                onPress={() => void session.select(file().path)}
                hoverStyle={{ backgroundColor: color('accent') }}
                style={{
                  minHeight: 40,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingHorizontal: 14,
                  borderBottomWidth: 1,
                  borderBottomColor: color('cp-hairline'),
                  backgroundColor: session.selected() === file().path ? color('accent') : 'transparent',
                }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground'), numberOfLines: 1 }}>
                    {file().path}
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                    {file().change} · +{String(file().additions)} −{String(file().deletions)}
                  </Text>
                </View>
                <Button
                  variant="outline"
                  size="xs"
                  onPress={() => void session.toggleStage(file().path)}
                  accessibilityLabel={session.base() === 'index' ? `取消暂存 ${file().path}` : `暂存 ${file().path}`}
                >
                  <Text>{session.base() === 'index' ? '取消暂存' : '暂存'}</Text>
                </Button>
              </View>
            )}
          </Each>
        )}
      </Section>

      {session.patch() === null ? null : (
        <Section title={session.selected() ?? '补丁'}>
          <View style={{ overflow: 'hidden', borderRadius: 10 }}>
            <DiffView
              testID="review-patch"
              patch={session.patch() ?? ''}
              layout="unified"
              fontSize={12}
              lineHeight={20}
              contentInset={{ top: 8, bottom: 8 }}
              style={{ height: diffHeight(patchRows(session.patch() ?? '')) }}
            />
          </View>
        </Section>
      )}
    </Page>
  )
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
  return Math.min(640, Math.max(40, rows * 20 + 16))
}
