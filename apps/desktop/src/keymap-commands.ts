import type { KeymapCommand } from '@poietica/feature-preferences/ui-nsh/keymap'

/*
 * nsh 外壳目前的命令表：键位设置页要列出来的那一份。
 * 原 Electron 的清单来自各功能的 commands 贡献；nsh 侧命令注册还没迁完，先把外壳已有的动作列出来。
 */
export const KEYMAP_COMMANDS: readonly KeymapCommand[] = [
  { id: 'conversation.new', title: '新建对话', category: '对话', defaultKey: 'Ctrl+N' },
  { id: 'preferences.open', title: '打开设置', category: '设置', defaultKey: 'Ctrl+,' },
  { id: 'review.openChanges', title: '打开代码审查', category: '代码审查', defaultKey: 'Ctrl+Shift+G' },
  { id: 'files.toggle', title: '打开文件面板', category: '面板', defaultKey: 'Ctrl+Shift+E' },
  { id: 'terminal.toggle', title: '打开终端', category: '面板', defaultKey: 'Ctrl+`' },
  { id: 'browser.toggle', title: '打开浏览器', category: '面板', defaultKey: 'Ctrl+Shift+B' },
]

/** 这条命令此刻生效的键（键位页的 override 优先；null = 人主动解绑）。 */
export function keyOfCommand(
  command: KeymapCommand,
  overrides: Readonly<Record<string, string | null>>,
): string | null {
  const held = overrides[command.id]
  return held === undefined ? command.defaultKey : held
}

/**
 * 键位页写出的显示串（`Ctrl+Shift+G`）→ nsh 的 keystroke（`mod+shift+g`）。
 * 解析不了就返回 null；调用方跳过并记一条 warn，不把坏键位交给平台。
 */
export function nshKeystroke(label: string | null): string | null {
  if (label === null) return null
  const parts = label
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  const key = parts.at(-1)
  if (key === undefined) return null
  const modifiers: string[] = []
  for (const part of parts.slice(0, -1)) {
    const mapped = MODIFIER_NAMES[part.toLowerCase()]
    if (mapped === undefined) return null
    modifiers.push(mapped)
  }
  return [...modifiers, key.toLowerCase()].join('+')
}

const MODIFIER_NAMES: Readonly<Record<string, string>> = {
  ctrl: 'mod',
  control: 'mod',
  alt: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
}

export interface KeyBinding {
  readonly commandId: string
  readonly keystroke: string
}

/** 把命令表与 override 展开成一组 nsh keymap 绑定。 */
export function keyBindingsOf(
  commands: readonly KeymapCommand[],
  overrides: Readonly<Record<string, string | null>>,
): readonly KeyBinding[] {
  const bindings: KeyBinding[] = []
  for (const command of commands) {
    const keystroke = nshKeystroke(keyOfCommand(command, overrides))
    if (keystroke !== null) bindings.push({ commandId: command.id, keystroke })
  }
  return bindings
}
