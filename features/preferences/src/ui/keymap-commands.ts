import type { KeymapCommand } from '@poietica/feature-preferences/ui/keymap-model'

export const KEYMAP_COMMANDS: readonly KeymapCommand[] = [
  { id: 'conversation.newThread', title: '新建对话', category: '对话', defaultKey: 'Ctrl+N' },
  { id: 'conversation.cancelTurn', title: '停止运行', category: '对话', defaultKey: 'Escape' },
  { id: 'conversation.focusComposer', title: '聚焦输入框', category: '对话', defaultKey: 'Ctrl+L' },
  { id: 'conversation.renameThread', title: '重命名对话', category: '对话', defaultKey: null },
  { id: 'conversation.forkThread', title: '分支对话', category: '对话', defaultKey: null },
  { id: 'conversation.exportThread', title: '导出对话为 Markdown', category: '对话', defaultKey: null },
  { id: 'conversation.deleteThread', title: '删除对话', category: '对话', defaultKey: null },
  { id: 'preferences.open', title: '打开设置', category: '设置', defaultKey: 'Ctrl+,' },
  { id: 'workspaces.open', title: '打开文件夹…', category: '工作区', defaultKey: 'Ctrl+O' },
  { id: 'workspaces.isolate', title: '为当前工作区创建隔离副本', category: '工作区', defaultKey: null },
  { id: 'workspaces.deliver', title: '交付隔离副本到主仓库', category: '工作区', defaultKey: null },
  { id: 'workspaces.discard', title: '丢弃隔离副本', category: '工作区', defaultKey: null },
  { id: 'review.openChanges', title: '打开改动面板', category: 'Git', defaultKey: 'Ctrl+Shift+G' },
  { id: 'review.commit', title: '提交改动', category: 'Git', defaultKey: 'Ctrl+Enter' },
  { id: 'files.openPanel', title: '打开文件面板', category: '文件', defaultKey: 'Ctrl+Shift+E' },
  { id: 'files.addAttachment', title: '添加附件', category: '文件', defaultKey: 'Ctrl+U' },
  { id: 'terminal.toggle', title: '切换终端面板', category: '终端', defaultKey: 'Ctrl+`' },
  { id: 'terminal.new', title: '新建终端', category: '终端', defaultKey: 'Ctrl+Shift+`' },
  { id: 'terminal.closeActive', title: '关闭当前终端', category: '终端', defaultKey: null },
  { id: 'terminal.clear', title: '清屏', category: '终端', defaultKey: null },
  { id: 'browser.toggle', title: '切换浏览器面板', category: '浏览器', defaultKey: 'Ctrl+Shift+B' },
  { id: 'browser.newTab', title: '新建浏览器标签页', category: '浏览器', defaultKey: null },
  { id: 'browser.focusAddress', title: '聚焦地址栏', category: '浏览器', defaultKey: 'Ctrl+Shift+L' },
  { id: 'browser.pickElement', title: '拾取网页元素', category: '浏览器', defaultKey: null },
  { id: 'platform.openDevtools', title: '打开开发者工具', category: '应用', defaultKey: 'Ctrl+Shift+I' },
  { id: 'platform.openDataFolder', title: '打开数据文件夹', category: '应用', defaultKey: null },
  { id: 'extensions.installSkillFromFolder', title: '从文件夹安装技能', category: '技能', defaultKey: null },
  { id: 'extensions.installSkillFromZip', title: '从 zip 安装技能', category: '技能', defaultKey: null },
]

export function keyOfCommand(
  command: KeymapCommand,
  overrides: Readonly<Record<string, string | null>>,
): string | null {
  const held = overrides[command.id]
  return held === undefined ? command.defaultKey : held
}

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
