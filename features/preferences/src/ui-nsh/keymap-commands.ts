import type { KeymapCommand } from '@poietica/feature-preferences/ui-nsh/keymap-model'

/*
 * nsh 外壳的命令表：键位设置页与 keymap 绑定共用这一份。
 * id、标题、分类与默认键照原 Electron 各功能的 commands/keybindings 贡献；没接出真实动作的命令不列。
 * 原版的 when 条件在这里由动作自己判活（例如没有活动对话时文件/审查快捷键不抢事件）。
 */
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
  { id: 'workspaces.isolate', title: '为当前项目创建隔离副本', category: '工作区', defaultKey: null },
  { id: 'workspaces.deliver', title: '交付隔离副本到主仓库', category: '工作区', defaultKey: null },
  { id: 'workspaces.discard', title: '丢弃隔离副本', category: '工作区', defaultKey: null },
  { id: 'review.openChanges', title: '打开改动面板', category: 'Git', defaultKey: 'Ctrl+Shift+G' },
  { id: 'review.commit', title: '提交改动', category: 'Git', defaultKey: null },
  { id: 'files.openPanel', title: '打开文件面板', category: '文件', defaultKey: 'Ctrl+Shift+E' },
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
