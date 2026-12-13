import { color, Icon, points, Switch } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import type { AutomationsSession, AutomationView } from './automations-session'

/*
 * 自动化页（照 Electron 的 automations-surface / automation-list）：
 * 768 居中、pt-10 pb-16 px-8；30 号标题 + 12/20 说明；空态是 16 圆角空卡；有任务时筛选条 + 两列卡片。
 */

export interface AutomationsPageProps {
  readonly session: AutomationsSession
}

const FILTERS = ['全部', '进行中', '已完成', '失败'] as const
type Filter = (typeof FILTERS)[number]

export function AutomationsPage(props: AutomationsPageProps) {
  const filter = signal<Filter>('全部')
  const keepAwake = signal(false)
  const items = () => props.session.items()
  const visible = () => items().filter((item) => matches(item, filter()))

  return (
    <View testID="automations-page" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <View style={{ flex: 1, minHeight: 0, width: '100%' }}>
        <View
          style={{
            width: '100%',
            maxWidth: 768,
            alignSelf: 'center',
            paddingTop: 40,
            paddingHorizontal: 32,
            paddingBottom: 64,
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 30, lineHeight: 36, fontWeight: '600', color: color('foreground') }}>自动化</Text>
          <Text style={{ fontSize: 12, lineHeight: 20, color: color('muted-foreground') }}>
            按计划运行任务，或在需要时随时执行。关闭此页面不会停止任务，应用退出期间不执行。
          </Text>

          {props.session.error() === null ? null : (
            <Text style={{ fontSize: 14, lineHeight: 22, color: color('destructive'), marginTop: 8 }}>
              {props.session.error()}
            </Text>
          )}

          {items().length === 0 ? (
            <View
              style={{
                marginTop: 32,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 20,
                paddingVertical: 64,
                paddingHorizontal: 24,
                borderWidth: 1,
                borderColor: color('border'),
                borderRadius: 16,
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>还没有定时任务</Text>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <View style={{ marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  <Each of={FILTERS} key="index">
                    {(tab) => (
                      <View
                        role="button"
                        accessibilityLabel={tab()}
                        accessibilityState={{ selected: filter() === tab() }}
                        onPress={() => filter.set(tab())}
                        hoverStyle={{ backgroundColor: color('sidebar-accent') }}
                        style={{
                          paddingVertical: 4,
                          paddingHorizontal: 10,
                          borderRadius: points('radius-md'),
                          backgroundColor: filter() === tab() ? color('sidebar-accent') : 'transparent',
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            lineHeight: 16,
                            color: filter() === tab() ? color('foreground') : color('muted-foreground'),
                          }}
                        >
                          {tab()}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
                <View style={{ flex: 1 }} />
                <View
                  role="button"
                  accessibilityLabel="刷新自动化目录"
                  onPress={() => void props.session.refresh()}
                  hoverStyle={{ backgroundColor: color('sidebar-accent') }}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon name="RefreshCw" color={color('muted-foreground')} size={16} />
                </View>
              </View>

              <KeepAwakeRow value={keepAwake} onChange={(value) => keepAwake.set(value)} />

              <Text style={{ marginTop: 24, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
                已创建任务
              </Text>

              {visible().length === 0 ? (
                <Text
                  style={{
                    paddingVertical: 40,
                    textAlign: 'center',
                    fontSize: 12,
                    lineHeight: 17.4,
                    color: color('muted-foreground'),
                  }}
                >
                  这个筛选下没有任务
                </Text>
              ) : (
                <View style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                  <Each of={visible()} key={(item) => item.id}>
                    {(item) => <TaskCard item={item()} session={props.session} />}
                  </Each>
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    </View>
  )
}

function TaskCard(props: { item: AutomationView; session: AutomationsSession }) {
  return (
    <View
      testID={`automation-${props.item.id}`}
      style={{
        flexDirection: 'column',
        borderRadius: 12,
        borderWidth: 1,
        borderColor: color('border'),
        backgroundColor: color('card'),
        paddingHorizontal: 16,
        paddingVertical: 14,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text
          style={{
            flex: 1,
            fontSize: 12,
            lineHeight: 17.4,
            fontWeight: '500',
            numberOfLines: 1,
            color: color('foreground'),
          }}
        >
          {props.item.title}
        </Text>
        <Switch
          testID={`automation-enabled-${props.item.id}`}
          size="sm"
          value={props.item.enabled}
          accessibilityLabel={`${props.item.title} 启用`}
          onChange={(enabled) => void props.session.setEnabled(props.item.id, enabled)}
        />
      </View>
      <Text
        style={{
          marginTop: 6,
          fontSize: 12,
          lineHeight: 20,
          numberOfLines: 2,
          color: color('muted-foreground'),
        }}
      >
        {props.item.prompt}
      </Text>
      {props.item.issue === null ? null : (
        <Text style={{ marginTop: 6, fontSize: 12, lineHeight: 17.4, color: color('destructive') }}>
          {props.item.issue}
        </Text>
      )}
      <View style={{ marginTop: 'auto', flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 12 }}>
        <Icon name="Clock" color={props.item.enabled ? color('success') : color('muted-foreground')} size={16} />
        <Text
          style={{
            flexShrink: 1,
            fontSize: 12,
            lineHeight: 17.4,
            color: props.item.enabled ? color('success') : color('muted-foreground'),
            numberOfLines: 1,
          }}
        >
          {planLine(props.item)}
        </Text>
        <View style={{ flex: 1 }} />
        <View
          style={{
            paddingVertical: 2,
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: color('sidebar-accent'),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            {`已运行 ${String(props.item.runCount)} 次`}
          </Text>
        </View>
        <View
          role="button"
          accessibilityLabel={`立即运行 ${props.item.title}`}
          onPress={() => void props.session.runNow(props.item.id)}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Play" color={color('muted-foreground')} size={14} />
        </View>
      </View>
    </View>
  )
}

function KeepAwakeRow(props: { value: () => boolean; onChange: (value: boolean) => void }) {
  return (
    <View
      style={{
        marginTop: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 14,
        paddingHorizontal: 20,
        borderWidth: 1,
        borderColor: color('border'),
        borderRadius: 16,
      }}
    >
      <Icon name="Info" color={color('muted-foreground')} size={16} />
      <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>运行会话时保持电脑唤醒</Text>
      <View style={{ flex: 1 }} />
      <Switch size="md" value={props.value()} accessibilityLabel="运行会话时保持电脑唤醒" onChange={props.onChange} />
    </View>
  )
}

function matches(item: AutomationView, filter: Filter): boolean {
  if (filter === '全部') return true
  if (filter === '进行中') return item.lastRun?.outcome === 'running' || item.lastRun?.outcome === 'awaiting'
  if (filter === '已完成') return item.lastRun?.outcome === 'succeeded'
  return item.lastRun?.outcome === 'failed'
}

function planLine(item: AutomationView): string {
  if (item.nextRunAt !== null) {
    const date = new Date(item.nextRunAt)
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    const hour = String(date.getHours()).padStart(2, '0')
    const minute = String(date.getMinutes()).padStart(2, '0')
    return `下次 ${month}-${day} ${hour}:${minute}`
  }
  return item.enabled ? '未排期' : '已暂停'
}
