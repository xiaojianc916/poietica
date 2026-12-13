import { color, Page, Section, Segmented, SettingRow, Switch } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
import type { Preferences, PreferencesPatch } from '../contract/entities'

/*
 * 设置页：只做偏好本身（外观、语言、通用、更新、日志级别）。
 * 每一项写入都交给装配层，页面不发 RPC，也不自己落盘。
 */

export interface SettingsPageProps {
  readonly preferences: Preferences
  readonly error: string | null
  readonly onUpdate: (patch: PreferencesPatch) => void
}

const THEME_OPTIONS = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const

const LANGUAGE_OPTIONS = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en', label: 'English' },
] as const

const DENSITY_OPTIONS = [
  { value: 'comfortable', label: '舒适' },
  { value: 'compact', label: '紧凑' },
] as const

const LOG_OPTIONS = [
  { value: 'debug', label: '调试' },
  { value: 'info', label: '信息' },
  { value: 'warn', label: '警告' },
  { value: 'error', label: '错误' },
] as const

export function SettingsPage(props: SettingsPageProps) {
  const general = () => props.preferences.general
  const appearance = () => props.preferences.appearance
  return (
    <Page testID="settings-page" title="设置">
      <View style={{ gap: 20 }}>
        <Section title="外观">
          <SettingRow title="主题" description="跟随系统时随系统的深浅色切换">
            <Segmented
              testID="settings-theme"
              value={props.preferences.theme}
              options={THEME_OPTIONS}
              onChange={(theme) => props.onUpdate({ theme })}
            />
          </SettingRow>
          <SettingRow title="密度" description="紧凑会收紧列表与侧栏的行高">
            <Segmented
              testID="settings-density"
              value={appearance().density}
              options={DENSITY_OPTIONS}
              onChange={(density) => props.onUpdate({ appearance: { density } })}
            />
          </SettingRow>
          <SettingRow title="减少动效" description="关掉界面里的过渡与浮动">
            <Switch
              testID="settings-reduce-motion"
              size="sm"
              value={appearance().reduceMotion}
              onChange={(reduceMotion) => props.onUpdate({ appearance: { reduceMotion } })}
            />
          </SettingRow>
          <SettingRow title="消息时间戳" description="在每条消息旁显示发送时间" last>
            <Switch
              testID="settings-timestamps"
              size="sm"
              value={appearance().messageTimestamps}
              onChange={(messageTimestamps) => props.onUpdate({ appearance: { messageTimestamps } })}
            />
          </SettingRow>
        </Section>

        <Section title="语言">
          <SettingRow title="界面语言" description="切换后立即生效" last>
            <Segmented
              testID="settings-language"
              value={props.preferences.language}
              options={LANGUAGE_OPTIONS}
              onChange={(language) => props.onUpdate({ language })}
            />
          </SettingRow>
        </Section>

        <Section title="通用">
          <SettingRow title="仅用修饰键发送" description="Enter 换行，Ctrl+Enter 发送">
            <Switch
              testID="settings-send-modifier"
              size="sm"
              value={general().sendWithModifier}
              onChange={(sendWithModifier) => props.onUpdate({ general: { sendWithModifier } })}
            />
          </SettingRow>
          <SettingRow title="删除前确认">
            <Switch
              testID="settings-confirm-delete"
              size="sm"
              value={general().confirmBeforeDelete}
              onChange={(confirmBeforeDelete) => props.onUpdate({ general: { confirmBeforeDelete } })}
            />
          </SettingRow>
          <SettingRow title="完成时通知" last>
            <Switch
              testID="settings-notify"
              size="sm"
              value={general().notifyOnCompletion}
              onChange={(notifyOnCompletion) => props.onUpdate({ general: { notifyOnCompletion } })}
            />
          </SettingRow>
        </Section>

        <Section title="更新">
          <SettingRow title="自动检查更新" last>
            <Switch
              testID="settings-auto-check"
              size="sm"
              value={props.preferences.updates.autoCheck}
              onChange={(autoCheck) => props.onUpdate({ updates: { autoCheck } })}
            />
          </SettingRow>
        </Section>

        <Section title="日志">
          <SettingRow title="日志级别" description="只影响本地日志的详细程度" last>
            <Segmented
              testID="settings-log-level"
              value={props.preferences.logLevel}
              options={LOG_OPTIONS}
              onChange={(logLevel) => props.onUpdate({ logLevel })}
            />
          </SettingRow>
        </Section>

        {props.error === null ? null : (
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('destructive') }}>{props.error}</Text>
        )}
      </View>
    </Page>
  )
}
