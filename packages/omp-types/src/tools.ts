import type { TaskToolDetails } from '@oh-my-pi/pi-coding-agent/task/task-details'
import type { AskParams } from '@oh-my-pi/pi-coding-agent/tools/ask'
import type { BashToolInput } from '@oh-my-pi/pi-coding-agent/tools/bash'
import type { AskToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ask'
import type { AstEditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ast-edit'
import type { AstGrepToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/ast-grep'
import type { BashToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/bash'
import type { DebugToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/debug'
import type { EditToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/edit'
import type { EvalStatusEvent, EvalToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/eval'
import type { ReadUrlToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/fetch'
import type { FindToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/find'
import type { GhToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/github'
import type { GlToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/gitlab'
import type { GlobToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/glob'
import type { GoalToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/goal'
import type { GrepToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/grep'
import type { LspToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/lsp'
import type { MCPToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/mcp'
import type { ReadToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/read'
import type { TodoItem, TodoPhase, TodoToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/todo'
import type { VibeToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/vibe'
import type { WriteToolDetails } from '@oh-my-pi/pi-coding-agent/tools/details/write'
import type { GitlabInput } from '@oh-my-pi/pi-coding-agent/tools/gl-types'
import type { GlobToolInput } from '@oh-my-pi/pi-coding-agent/tools/glob'
import type { GrepToolInput } from '@oh-my-pi/pi-coding-agent/tools/grep'
import type { FindToolInput } from '@oh-my-pi/pi-coding-agent/tools/jfind'
import type { OutputMeta } from '@oh-my-pi/pi-coding-agent/tools/output-meta-format'
import type { ReadToolInput } from '@oh-my-pi/pi-coding-agent/tools/read'
import type { VideoReadToolDetails } from '@oh-my-pi/pi-coding-agent/tools/video-read'
import type { WriteToolInput } from '@oh-my-pi/pi-coding-agent/tools/write'

export interface OmpToolContentBlock {
  readonly type: string
  readonly text?: string
  readonly data?: string
  readonly mimeType?: string
}

export interface OmpToolAsyncJob {
  readonly state: string
  readonly jobId: string
  readonly type?: string
}

export interface OmpToolDetailBase {
  readonly meta?: OutputMeta
  readonly async?: OmpToolAsyncJob
}

export interface OmpEditToolInput {
  readonly path?: string
  readonly oldText?: string
  readonly newText?: string
  readonly old_string?: string
  readonly new_string?: string
  readonly input?: string
}

export type OmpEvalDetails = EvalToolDetails
export type OmpEvalStatusEvent = EvalStatusEvent

export interface OmpEvalToolInput {
  readonly language?: string
  readonly code?: string
  readonly title?: string
  readonly cells?: readonly { readonly code?: string }[]
}

export interface OmpFetchToolInput {
  readonly url?: string
  readonly path?: string
}

export interface OmpBrowserToolInput {
  readonly action?: string
  readonly name?: string
  readonly url?: string
  readonly code?: string
  readonly fn?: string
  readonly chain?: unknown
}

export interface OmpShowImageToolInput {
  readonly path: string
  readonly caption?: string
}

export interface OmpShowImageToolDetails {
  readonly kind: 'image'
  readonly attachmentId: string
  readonly sha256: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly width?: number
  readonly height?: number
  readonly caption?: string
}

export interface OmpComputerToolInput {
  readonly action?: string
  readonly code?: string
  readonly fn?: string
  readonly chain?: unknown
}

export interface OmpAstEditToolInput {
  readonly paths?: readonly string[]
  readonly ops?: readonly { readonly pat?: string }[]
}

export interface OmpAstGrepToolInput {
  readonly pat?: string
  readonly path?: string
}

export interface OmpLspToolInput {
  readonly action?: string
  readonly file?: string
  readonly symbol?: string
  readonly query?: string
}

export interface OmpTodoToolInput {
  readonly op?: string
  readonly task?: string | readonly string[]
  readonly phase?: string
  readonly items?: readonly string[]
  readonly list?: readonly { readonly phase?: string; readonly items?: readonly string[] }[]
}

export interface OmpTaskToolInput {
  readonly task?: string
  readonly name?: string
  readonly agent?: string
  readonly description?: string
  readonly context?: string
  readonly tasks?: readonly {
    readonly name?: string
    readonly task?: string
    readonly description?: string
    readonly agent?: string
  }[]
}

export interface OmpYieldingToolInput {
  readonly type?: string | readonly string[]
  readonly error?: string
  readonly data?: unknown
}

export interface OmpThinkToolInput {
  readonly thoughts?: string
}

export interface OmpGoalToolInput {
  readonly op?: string
  readonly objective?: string
  readonly token_budget?: number
}

export interface OmpCheckpointToolInput {
  readonly goal?: string
}

export interface OmpRewindToolInput {
  readonly report?: string
}

export interface OmpContextNotesToolInput {
  readonly text?: string
}

export interface OmpHubToolInput {
  readonly op?: string
  readonly to?: string
  readonly name?: string
  readonly from?: string
  readonly application?: string
}

export interface OmpWebSearchToolInput {
  readonly query?: string
  readonly recency?: string
}

export interface OmpGithubToolInput {
  readonly op?: string
  readonly repo?: string
  readonly path?: string
  readonly pr?: string | readonly string[]
  readonly branch?: string
  readonly query?: string
  readonly title?: string
  readonly run?: string
}

export interface OmpDebugToolInput {
  readonly action?: string
  readonly program?: string
  readonly file?: string
  readonly function?: string
  readonly name?: string
  readonly expression?: string
}

export interface OmpVideoReadToolInput {
  readonly action?: string
  readonly video_id?: string
  readonly start_seconds?: number
  readonly end_seconds?: number
  readonly modalities?: readonly string[]
  readonly frames?: {
    readonly fps?: number
    readonly crop?: { readonly x?: number; readonly y?: number; readonly width?: number; readonly height?: number }
    readonly size?: { readonly width?: number; readonly height?: number }
  }
  readonly compression?: number | null
}

export interface OmpSecurityScanToolInput {
  readonly action?: string
  readonly target_kind?: string
  readonly plan_id?: string
  readonly scan_id?: string
}

export interface OmpMemoryEditToolInput {
  readonly op?: string
  readonly id?: string
}

export interface OmpIdaToolInput {
  readonly action?: string
  readonly db?: string
  readonly target?: string
}

export interface OmpRetainToolInput {
  readonly items?: readonly { readonly content?: string }[]
}

export interface OmpRecallToolInput {
  readonly query?: string
}

export interface OmpLearnToolInput {
  readonly memory?: string
  readonly skill?: { readonly name?: string; readonly action?: string }
}

export interface OmpManageSkillToolInput {
  readonly action?: string
  readonly name?: string
  readonly description?: string
  readonly body?: string
}

export interface OmpImageGenToolInput {
  readonly subject?: string
  readonly changes?: string | readonly string[]
}

export interface OmpTtsToolInput {
  readonly text?: string
  readonly output_path?: string
}

export interface OmpVibeSpawnToolInput {
  readonly cli?: string
  readonly prompt?: string
}

export interface OmpVibeSendToolInput {
  readonly session?: string
  readonly message?: string
}

export interface OmpVibeSessionToolInput {
  readonly session?: string
}

export interface OmpVibeWaitToolInput {
  readonly sessions?: readonly string[]
}

export type OmpNoToolInput = Readonly<Record<string, never>>

export type OmpMcpToolDetails = MCPToolDetails & OmpToolDetailBase

export type OmpTodoItem = TodoItem
export type OmpTodoPhase = TodoPhase

export type OmpOpaqueToolDetails = Readonly<Record<string, unknown>>

export interface OmpPreludeToolDetails {
  readonly url?: string
  readonly screenshots?: readonly unknown[]
}

export interface OmpWebSearchToolDetails {
  readonly response?: { readonly sources?: readonly unknown[] }
}

export interface OmpToolInputs {
  readonly apply_patch: OmpEditToolInput
  readonly ask: AskParams
  readonly ast_edit: OmpAstEditToolInput
  readonly ast_grep: OmpAstGrepToolInput
  readonly bash: BashToolInput
  readonly browser: OmpBrowserToolInput
  readonly checkpoint: OmpCheckpointToolInput
  readonly computer: OmpComputerToolInput
  readonly context_notes: OmpContextNotesToolInput
  readonly debug: OmpDebugToolInput
  readonly edit: OmpEditToolInput
  readonly eval: OmpEvalToolInput
  readonly fetch: OmpFetchToolInput
  readonly find: FindToolInput
  readonly generate_image: OmpImageGenToolInput
  readonly github: OmpGithubToolInput
  readonly gitlab: GitlabInput
  readonly glob: GlobToolInput
  readonly goal: OmpGoalToolInput
  readonly grep: GrepToolInput
  readonly hub: OmpHubToolInput
  readonly ida: OmpIdaToolInput
  readonly intelligent_ui_guide: OmpNoToolInput
  readonly js: OmpEvalToolInput
  readonly learn: OmpLearnToolInput
  readonly lsp: OmpLspToolInput
  readonly manage_skill: OmpManageSkillToolInput
  readonly memory_edit: OmpMemoryEditToolInput
  readonly new_context: OmpNoToolInput
  readonly notebook: OmpEvalToolInput
  readonly propose: OmpNoToolInput
  readonly puppeteer: OmpBrowserToolInput
  readonly python: OmpEvalToolInput
  readonly read: ReadToolInput
  readonly recall: OmpRecallToolInput
  readonly reflect: OmpRecallToolInput
  readonly reject: OmpNoToolInput
  readonly report_issue: OmpNoToolInput
  readonly report_tool_issue: OmpNoToolInput
  readonly resolve: OmpNoToolInput
  readonly retain: OmpRetainToolInput
  readonly rewind: OmpRewindToolInput
  readonly search: GrepToolInput
  readonly security_scan: OmpSecurityScanToolInput
  readonly show_image: OmpShowImageToolInput
  readonly task: OmpTaskToolInput
  readonly think: OmpThinkToolInput
  readonly todo: OmpTodoToolInput
  readonly tts: OmpTtsToolInput
  readonly vibe_kill: OmpVibeSessionToolInput
  readonly vibe_list: OmpNoToolInput
  readonly vibe_send: OmpVibeSendToolInput
  readonly vibe_spawn: OmpVibeSpawnToolInput
  readonly vibe_wait: OmpVibeWaitToolInput
  readonly video_read: OmpVideoReadToolInput
  readonly wait: OmpNoToolInput
  readonly web_search: OmpWebSearchToolInput
  readonly write: WriteToolInput
  readonly yield: OmpYieldingToolInput
}

export interface OmpToolDetailFields {
  readonly apply_patch: EditToolDetails
  readonly ask: AskToolDetails
  readonly ast_edit: AstEditToolDetails
  readonly ast_grep: AstGrepToolDetails
  readonly bash: BashToolDetails
  readonly browser: OmpPreludeToolDetails
  readonly checkpoint: OmpOpaqueToolDetails
  readonly computer: OmpPreludeToolDetails
  readonly context_notes: OmpOpaqueToolDetails
  readonly debug: DebugToolDetails
  readonly edit: EditToolDetails
  readonly eval: EvalToolDetails
  readonly fetch: ReadUrlToolDetails
  readonly find: FindToolDetails
  readonly generate_image: OmpOpaqueToolDetails
  readonly github: GhToolDetails
  readonly gitlab: GlToolDetails
  readonly glob: GlobToolDetails
  readonly goal: GoalToolDetails
  readonly grep: GrepToolDetails
  readonly hub: OmpOpaqueToolDetails
  readonly ida: OmpOpaqueToolDetails
  readonly intelligent_ui_guide: OmpOpaqueToolDetails
  readonly js: EvalToolDetails
  readonly learn: OmpOpaqueToolDetails
  readonly lsp: LspToolDetails
  readonly manage_skill: OmpOpaqueToolDetails
  readonly memory_edit: OmpOpaqueToolDetails
  readonly new_context: OmpOpaqueToolDetails
  readonly notebook: EvalToolDetails
  readonly propose: OmpOpaqueToolDetails
  readonly puppeteer: OmpPreludeToolDetails
  readonly python: EvalToolDetails
  readonly read: ReadToolDetails
  readonly recall: OmpOpaqueToolDetails
  readonly reflect: OmpOpaqueToolDetails
  readonly reject: OmpOpaqueToolDetails
  readonly report_issue: OmpOpaqueToolDetails
  readonly report_tool_issue: OmpOpaqueToolDetails
  readonly resolve: OmpOpaqueToolDetails
  readonly retain: OmpOpaqueToolDetails
  readonly rewind: OmpOpaqueToolDetails
  readonly search: GrepToolDetails
  readonly security_scan: OmpOpaqueToolDetails
  readonly show_image: OmpShowImageToolDetails
  readonly task: TaskToolDetails
  readonly think: OmpOpaqueToolDetails
  readonly todo: TodoToolDetails
  readonly tts: OmpOpaqueToolDetails
  readonly vibe_kill: VibeToolDetails
  readonly vibe_list: VibeToolDetails
  readonly vibe_send: VibeToolDetails
  readonly vibe_spawn: VibeToolDetails
  readonly vibe_wait: VibeToolDetails
  readonly video_read: VideoReadToolDetails
  readonly wait: OmpOpaqueToolDetails
  readonly web_search: OmpWebSearchToolDetails
  readonly write: WriteToolDetails
  readonly yield: OmpOpaqueToolDetails
}

export type OmpToolName = keyof OmpToolInputs

export type OmpToolInput<N extends OmpToolName> = OmpToolInputs[N]
export type OmpToolDetails<N extends OmpToolName> = OmpToolDetailFields[N] & OmpToolDetailBase

export interface OmpToolOutput<N extends OmpToolName> {
  readonly content?: readonly OmpToolContentBlock[]
  readonly details?: OmpToolDetails<N>
}

export interface OmpGenericToolInput {
  readonly [key: string]: unknown
}

export interface OmpGenericToolDetails extends OmpToolDetailBase {
  readonly [key: string]: unknown
}

export interface OmpGenericToolOutput {
  readonly content?: readonly OmpToolContentBlock[]
  readonly details?: OmpGenericToolDetails
}

export type OmpToolInputOf = OmpToolInput<OmpToolName> | OmpGenericToolInput

export type OmpToolOutputOf = OmpToolOutput<OmpToolName> | OmpGenericToolOutput | string

export type OmpToolDetailsOf = OmpToolDetails<OmpToolName> | OmpGenericToolDetails | OmpMcpToolDetails | undefined
