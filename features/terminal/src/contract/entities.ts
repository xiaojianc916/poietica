import { z } from 'zod'

export const TerminalId = z.string().regex(/^t\d+$/)
export const TerminalInfo = z.object({
  terminalId: TerminalId,
  cwd: z.string(),
  shell: z.string(),
  title: z.string(),
  exited: z.boolean(),
  exitCode: z.number().int().nullable(),
})
export type TerminalInfo = z.infer<typeof TerminalInfo>
export const MAX_TERMINALS = 10
export const REPLAY_BYTES = 256 * 1024
