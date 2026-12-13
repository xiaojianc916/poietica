import { color, Segmented, SettingsContent, SettingsGroup, SettingsPage } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import type { UsageSession } from './usage-session'

/*
 * 用量页：窗口（30/90 天）、每日 token 柱、模型合计与消息数。
 * 柱图是令牌画的（不引图表库）：同一窗口内按最大值归一，柱宽均分。
 */

export interface UsagePageProps {
  readonly session: UsageSession
}

const WINDOWS = [
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天' },
] as const

export function UsagePage(props: UsagePageProps) {
  const session = props.session
  const totalTokens = () => session.tokens().reduce((sum, day) => sum + day.tokens, 0)
  const totalMessages = () => session.messages().reduce((sum, day) => sum + day.count, 0)
  const modelTotals = () => {
    const totals = new Map<string, number>()
    for (const row of session.models()) totals.set(row.model, (totals.get(row.model) ?? 0) + row.tokens)
    return [...totals.entries()].sort((left, right) => right[1] - left[1])
  }

  return (
    <SettingsContent testID="usage-page" title="用量">
      <SettingsPage>
        <View style={{ gap: 24 }}>
          <View style={{ alignSelf: 'flex-start' }}>
            <Segmented
              testID="usage-window"
              value={String(session.days())}
              options={WINDOWS}
              onChange={(value) => void session.setDays(Number(value))}
            />
          </View>

          {session.error() === null ? null : (
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{session.error()}</Text>
          )}

          <SettingsGroup title="概览">
            <View style={{ flexDirection: 'row', gap: 24, padding: 14 }}>
              <Figure label="Token" value={formatNumber(totalTokens())} />
              <Figure label="消息" value={formatNumber(totalMessages())} />
              <Figure label="模型" value={String(modelTotals().length)} />
            </View>
          </SettingsGroup>

          <SettingsGroup title="每日 token">
            <View style={{ padding: 14, gap: 8 }}>
              <View style={{ height: 120, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}>
                <Each of={session.tokens()} key={(day) => day.day}>
                  {(day) => (
                    <View
                      style={{
                        flex: 1,
                        height: barHeight(day().tokens, maxOf(session.tokens())),
                        borderRadius: 2,
                        backgroundColor: color('primary'),
                        opacity: 0.8,
                      }}
                    />
                  )}
                </Each>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                  {session.tokens()[0]?.day ?? ''}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                  {session.tokens().at(-1)?.day ?? ''}
                </Text>
              </View>
            </View>
          </SettingsGroup>

          <SettingsGroup title="按模型">
            {modelTotals().length === 0 ? (
              <View style={{ padding: 14 }}>
                <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>
                  这个窗口没有用量。
                </Text>
              </View>
            ) : (
              <Each of={modelTotals()} key={(entry) => entry[0]}>
                {(entry) => (
                  <View
                    style={{
                      height: 36,
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: 14,
                      borderBottomWidth: 1,
                      borderBottomColor: color('cp-hairline'),
                    }}
                  >
                    <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: color('foreground') }}>
                      {entry()[0]}
                    </Text>
                    <Text style={{ fontSize: 13, lineHeight: 18, color: color('muted-foreground') }}>
                      {formatTokens(entry()[1])}
                    </Text>
                  </View>
                )}
              </Each>
            )}
          </SettingsGroup>
        </View>
      </SettingsPage>
    </SettingsContent>
  )
}

function Figure(props: { label: string; value: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>{props.label}</Text>
      <Text style={{ fontSize: 22, lineHeight: 28, fontWeight: '600', color: color('foreground') }}>{props.value}</Text>
    </View>
  )
}

function maxOf(days: readonly { readonly tokens: number }[]): number {
  let max = 0
  for (const day of days) max = Math.max(max, day.tokens)
  return max
}

function barHeight(tokens: number, max: number): number {
  if (max <= 0 || tokens <= 0) return 1
  return Math.max(1, Math.round((tokens / max) * 120))
}

function formatTokens(tokens: number): string {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
}

function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN')
}
