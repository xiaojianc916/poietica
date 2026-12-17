/*
 * 斜杠命令输出 → 顶部横幅的文案与补救动作（照原版 command-dispatch 的 announceOutput / remedyOf）。
 * 多行输出只放第一行并标明总行数；改名没成给「手动改名」，多行给「复制全部输出」。
 */

export type CommandNoticeTone = 'info' | 'success' | 'warning' | 'error'

export interface CommandOutputLike {
  readonly seq?: number
  readonly command: string
  readonly text: string
  readonly tone: CommandNoticeTone
}

export interface CommandNoticeAction {
  readonly label: string
  readonly run: () => void
}

export interface CommandNotice {
  readonly text: string
  readonly tone: CommandNoticeTone
  readonly actions?: readonly CommandNoticeAction[]
  readonly holdMs?: number
}

export interface CommandRemedies {
  readonly openRename: () => void
  readonly copyOutput: (text: string) => void
}

export const REMEDY_HOLD_MS = 8_000

export function commandNoticeOf(output: CommandOutputLike, remedies: CommandRemedies): CommandNotice {
  const lines = output.text.split('\n').filter((line) => line.trim() !== '')
  const first = lines[0] ?? output.text
  const action = remedyOf(output, lines.length, remedies)
  return {
    text: lines.length > 1 ? `${first}（共 ${lines.length} 行）` : first,
    tone: output.tone,
    ...(action === undefined ? {} : { actions: [action], holdMs: REMEDY_HOLD_MS }),
  }
}

function remedyOf(
  output: CommandOutputLike,
  lines: number,
  remedies: CommandRemedies,
): CommandNoticeAction | undefined {
  if (output.command.startsWith('/rename') && (output.tone === 'warning' || output.tone === 'error')) {
    return { label: '手动改名', run: remedies.openRename }
  }
  if (lines > 1) {
    return { label: '复制全部输出', run: () => remedies.copyOutput(output.text) }
  }
  return undefined
}
