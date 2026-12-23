import type { z } from 'zod'

export interface EngineToolContext {
  readonly cwd: string
  readonly signal: AbortSignal
  readonly sessionKey: string
}
export interface EngineToolImage {
  readonly data: string
  readonly mimeType: string
}
export interface EngineToolResult {
  readonly text: string
  readonly details?: unknown
  readonly images?: readonly EngineToolImage[]
  readonly isError?: boolean
}

export interface EngineToolSpec<P extends z.ZodType = z.ZodType> {
  readonly name: string
  readonly label: string
  readonly description: string
  readonly parameters: P
  readonly parametersJsonSchema?: unknown
  readonly approval: 'read' | 'write' | 'exec'
  readonly streamInput?: boolean
  execute(params: z.output<P>, ctx: EngineToolContext): Promise<EngineToolResult>
}
