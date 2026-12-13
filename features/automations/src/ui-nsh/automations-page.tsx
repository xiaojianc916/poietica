import { Button, color, Page, Section, SettingRow, Switch } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import type { AutomationsSession, AutomationView } from './automations-session'

/*
 * 自动化页：任务清单（启停、运行）、下次运行时间与最近一次结局。
 * 新建/编辑任务的完整表单还没迁（M4 后续），这一页先把现有的任务管起来。
 */

export interface AutomationsPageProps {
  readonly session: AutomationsSession
}

export function AutomationsPage(props: AutomationsPageProps) {
  const items = () => props.session.items()
  return (
    <Page testID="automations-page" title="自动化" subtitle={`${String(items().length)} 个任务`}>
      {props.session.error() === null ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{props.session.error()}</Text>
      )}

      {items().length === 0 ? (
        <View style={{ paddingVertical: 24, alignItems: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>还没有定时任务。</Text>
        </View>
      ) : (
        <Section title="任务">
          <Each of={items()} key={(item) => item.id}>
            {(item) => (
              <SettingRow title={item().title} description={describe(item())}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={props.session.busy() === item().id}
                    onPress={() => void props.session.runNow(item().id)}
                  >
                    <Text>立即运行</Text>
                  </Button>
                  <Switch
                    testID={`automation-enabled-${item().id}`}
                    size="sm"
                    value={item().enabled}
                    accessibilityLabel={`${item().title} 启用`}
                    onChange={(enabled) => void props.session.setEnabled(item().id, enabled)}
                  />
                </View>
              </SettingRow>
            )}
          </Each>
        </Section>
      )}
    </Page>
  )
}

function describe(item: AutomationView): string {
  const parts: string[] = []
  if (item.nextRunAt !== null) parts.push(`下次 ${formatTime(item.nextRunAt)}`)
  else parts.push(item.enabled ? '未排期' : '已暂停')
  if (item.lastRun !== null) parts.push(`上次 ${outcomeText(item.lastRun.outcome)}`)
  parts.push(`已跑 ${String(item.runCount)} 次`)
  if (item.issue !== null) parts.push(item.issue)
  return parts.join(' · ')
}

function outcomeText(outcome: string): string {
  switch (outcome) {
    case 'succeeded':
      return '成功'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    case 'running':
      return '运行中'
    case 'awaiting':
      return '等批准'
    case 'skipped':
      return '跳过'
    default:
      return outcome
  }
}

function formatTime(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hour}:${minute}`
}
