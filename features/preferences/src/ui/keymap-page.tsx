import { SettingsContent, SettingsGroup, SettingsPage, SettingsRow } from '@poietica/design-system'
import { type KeyEvent, keymap, signal, View } from 'nsh'
import { Button } from 'nsh-ui'
import { nshKeystroke } from './keymap-commands'
import type { KeymapCommand } from './keymap-model'

export type { KeymapCommand } from './keymap-model'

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
              <Button variant="secondary" size="xs" testID="keymap-reset" onPress={() => props.onReset()}>
                恢复默认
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
                    variant="secondary"
                    size="xs"
                    testID={`keymap-record-${command().id}`}
                    accessibilityLabel={`${command().title} 的按键`}
                    onPress={() => recording.set(recording() === command().id ? null : command().id)}
                  >
                    {recording() === command().id ? '按下按键…' : keyLabel(keyOf(command()))}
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

function keyLabel(label: string | null): string {
  if (label === null) return '未绑定'
  const keystroke = nshKeystroke(label)
  return keystroke === null ? label : keymap.label(keystroke)
}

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
