import {
  Button,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSelect,
  ToggleRow,
} from '@poietica/design-system/nsh'
import { type JSX, Text } from 'nsh'
import type { Preferences, PreferencesPatch } from '../contract/entities'

/*
 * 设置页：通用与外观两页，组名、行文案、说明与选项顺序照 Electron 的 settings-pages.tsx。
 * 页面只收偏好与写回回调；吉祥物两项走 uiState，同样由装配层注入。
 */

export interface GeneralSettingsPagesProps {
  readonly preferences: Preferences
  /** 别的功能贡献到本页的组（nsh 侧目前只有「运行时」）：按 order 排在通用页末尾。 */
  readonly sections?: readonly { readonly id: string; readonly node: JSX.Element }[]
  readonly models: readonly {
    readonly provider: string
    readonly id: string
    readonly name: string
    readonly enabled: boolean
  }[]
  readonly defaultModel: { readonly provider: string; readonly id: string } | null
  readonly onSetDefaultModel: (provider: string, model: string) => void
  readonly onUpdate: (patch: PreferencesPatch) => void
}

const COLOR_MODES = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const

const LANGUAGES = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
] as const

const DENSITIES = [
  { value: 'comfortable', label: '宽松' },
  { value: 'compact', label: '紧凑' },
] as const

const DEFAULT_PREFERENCES: PreferencesPatch = {
  theme: 'system',
  language: 'zh-CN',
  general: { sendWithModifier: false, confirmBeforeDelete: true, notifyOnCompletion: true },
  appearance: { density: 'comfortable', reduceMotion: false, messageTimestamps: false },
}

function modelOptions(props: GeneralSettingsPagesProps) {
  return props.models
    .filter((model) => model.enabled)
    .map((model) => ({ value: `${model.provider}::${model.id}`, label: model.name }))
}

function defaultModelValue(props: GeneralSettingsPagesProps): string {
  const held = props.defaultModel
  return held === null ? '' : `${held.provider}::${held.id}`
}

export function GeneralSettingsPage(props: GeneralSettingsPagesProps) {
  const general = () => props.preferences.general
  return (
    <SettingsContent testID="settings-general" title="通用">
      <SettingsPage>
        <SettingsGroup title="对话">
          <ToggleRow
            label="用修饰键发送"
            description="开启后 Enter 换行，Ctrl / ⌘ + Enter 发送；关闭时相反"
            checked={general().sendWithModifier}
            onChange={(sendWithModifier) => props.onUpdate({ general: { sendWithModifier } })}
          />
          <ToggleRow
            label="完成时通知"
            description="长任务结束时发一条系统通知；窗口在前台时只留屏幕上那一条"
            checked={general().notifyOnCompletion}
            divided
            onChange={(notifyOnCompletion) => props.onUpdate({ general: { notifyOnCompletion } })}
          />
        </SettingsGroup>

        <SettingsGroup title="模型">
          {modelOptions(props).length === 0 && props.defaultModel === null ? (
            <SettingsRow label="默认模型" description="还没有可用的模型，先在「模型」页添加服务商" />
          ) : (
            <SettingsRow label="默认模型" description="新对话使用的模型">
              <SettingsSelect
                value={defaultModelValue(props)}
                options={modelOptions(props)}
                accessibilityLabel="默认模型"
                onChange={(value) => {
                  const [provider, id] = value.split('::')
                  if (provider !== undefined && id !== undefined) props.onSetDefaultModel(provider, id)
                }}
              />
            </SettingsRow>
          )}
        </SettingsGroup>

        <SettingsGroup title="安全">
          <ToggleRow
            label="删除前确认"
            description="删除对话前再确认一次"
            checked={general().confirmBeforeDelete}
            onChange={(confirmBeforeDelete) => props.onUpdate({ general: { confirmBeforeDelete } })}
          />
        </SettingsGroup>

        <SettingsGroup title="重置">
          <SettingsRow label="恢复默认设置" description="把全部设置项还原为初始值">
            <Button variant="soft" size="xs" onPress={() => props.onUpdate(DEFAULT_PREFERENCES)}>
              <Text>恢复默认</Text>
            </Button>
          </SettingsRow>
        </SettingsGroup>

        <Each of={props.sections ?? []} key={(section) => section.id}>
          {(section) => section().node}
        </Each>
      </SettingsPage>
    </SettingsContent>
  )
}

export interface AppearanceSettingsProps {
  readonly preferences: Preferences
  readonly autoTour: boolean
  readonly followPointer: boolean
  readonly onUiState: (key: 'mascot.autoTour' | 'mascot.followPointer', value: boolean) => void
  readonly onUpdate: (patch: PreferencesPatch) => void
}

export function AppearanceSettingsPage(props: AppearanceSettingsProps) {
  const appearance = () => props.preferences.appearance
  return (
    <SettingsContent testID="settings-appearance" title="外观">
      <SettingsPage>
        <SettingsGroup title="主题与语言">
          <SettingsRow label="颜色模式" description="浅色、深色或跟随系统">
            <SettingsSelect
              value={props.preferences.theme}
              options={COLOR_MODES}
              accessibilityLabel="颜色模式"
              onChange={(theme) => props.onUpdate({ theme: theme as Preferences['theme'] })}
            />
          </SettingsRow>
          <SettingsRow label="界面语言" description="界面文案使用的语言" divided>
            <SettingsSelect
              value={props.preferences.language}
              options={LANGUAGES}
              accessibilityLabel="界面语言"
              onChange={(language) => props.onUpdate({ language: language as Preferences['language'] })}
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="界面">
          <SettingsRow label="显示密度" description="列表与消息之间的留白">
            <SettingsSelect
              value={appearance().density}
              options={DENSITIES}
              accessibilityLabel="显示密度"
              onChange={(density) =>
                props.onUpdate({ appearance: { density: density as Preferences['appearance']['density'] } })
              }
            />
          </SettingsRow>
          <ToggleRow
            label="减少动效"
            description="关掉过渡与位移动画，只保留状态变化"
            checked={appearance().reduceMotion}
            divided
            onChange={(reduceMotion) => props.onUpdate({ appearance: { reduceMotion } })}
          />
          <ToggleRow
            label="消息时间戳"
            description="在每条消息旁显示发生时间"
            checked={appearance().messageTimestamps}
            divided
            onChange={(messageTimestamps) => props.onUpdate({ appearance: { messageTimestamps } })}
          />
        </SettingsGroup>

        <SettingsGroup title="吉祥物">
          <ToggleRow
            label="自动巡演"
            description="欢迎页的吉祥物自动在各个场景之间巡演"
            checked={props.autoTour}
            onChange={(value) => props.onUiState('mascot.autoTour', value)}
          />
          <ToggleRow
            label="跟随指针"
            description="吉祥物的目光与身体跟随鼠标指针"
            checked={props.followPointer}
            divided
            onChange={(value) => props.onUiState('mascot.followPointer', value)}
          />
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}
