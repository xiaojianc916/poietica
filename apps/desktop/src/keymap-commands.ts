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
