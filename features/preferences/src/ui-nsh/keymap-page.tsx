import { Button, SettingsContent, SettingsGroup, SettingsPage, SettingsRow } from '@poietica/design-system/nsh'
import { type KeyEvent, signal, Text, View } from 'nsh'

/*
 * 快捷键页（照 KeymapPage）：组头带「恢复默认」，每行 命令名 / `分类 · id` / 当前键。
 * 点键位进入录制：按下的下一枚组合键写回 keymap.set；Escape 取消。
 */

export interface KeymapCommand {
  readonly id: string
  readonly title: string
  readonly category: string
  readonly defaultKey: string | null
}

export interface KeymapPageProps {
  readonly commands: readonly KeymapCommand[]
  readonly overrides: Readonly<Record<string, string | null>>
  readonly onSet: (commandId: string, key: string | null) => void
  readonly onReset: () => void
}

export function KeymapPage(props: KeymapPageProps) {
  const recording = signal<string | null>(null)
  const keyOf = (command: KeymapCommand): string | null => {
    const held = props.overrides[command.id]
    return held === undefined ? command.defaultKey : held
  }
  const onKeyDown = (event: KeyEvent) => {
    const target = recording()
    if (target === null) return
    if (event.key === 'Escape') {
      recording.set(null)
      return
    }
    const normalized = normalize(event)
    if (normalized === null) return
    recording.set(null)
    props.onSet(target, normalized)
  }

  return (
    <View onKeyDown={onKeyDown} style={{ flex: 1, minHeight: 0 }}>
      <SettingsContent testID="settings-keymap" title="快捷键">
        <SettingsPage>
          <SettingsGroup
            title="全部命令"
            headerAction={
              <Button variant="soft" size="xs" testID="keymap-reset" onPress={() => props.onReset()}>
                <Text>恢复默认</Text>
              </Button>
            }
          >
            <Each of={props.commands} key={(command) => command.id}>
              {(command, index) => (
                <SettingsRow
                  label={command().title}
                  description={`${command().category} · ${command().id}`}
                  divided={index() > 0}
                >
                  <Button
                    variant="soft"
                    size="xs"
                    testID={`keymap-record-${command().id}`}
                    accessibilityLabel={`${command().title} 的按键`}
                    onPress={() => recording.set(recording() === command().id ? null : command().id)}
                  >
                    <Text>{recording() === command().id ? '按下按键…' : (keyOf(command()) ?? '未绑定')}</Text>
                  </Button>
                </SettingsRow>
              )}
            </Each>
          </SettingsGroup>
        </SettingsPage>
      </SettingsContent>
    </View>
  )
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'])

function normalize(event: KeyEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null
  if (event.key === 'Unidentified' || event.key === '') return null
  const parts: string[] = []
  if (event.modifiers.control) parts.push('Ctrl')
  if (event.modifiers.alt) parts.push('Alt')
  if (event.modifiers.shift) parts.push('Shift')
  if (event.modifiers.platform) parts.push('Meta')
  parts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key)
  return parts.join('+')
}
