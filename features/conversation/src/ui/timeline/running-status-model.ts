import type { CompactionRow, InteractionJSON, NoticeRow, RetryRow, Row, ToolRow } from './model'
import { toolSubject } from './tool-line'

export type RunningLoaderState = 'thinking' | 'working' | 'waiting' | 'done' | 'error'

export interface RunningLoaderStatus {
  readonly state: RunningLoaderState
  readonly key: string
  readonly label: string
}

const WAITING_LABEL: Readonly<Record<InteractionJSON['interactionKind'], string>> = {
  approval: 'Waiting for approval',
  plan: 'Waiting for approval',
  confirm: 'Waiting for confirmation',
  select: 'Waiting for selection',
  input: 'Waiting for input',
  question: 'Waiting for your answer',
}

const TOOL_ACTIONS: Readonly<Record<string, string>> = {
  apply_patch: 'Editing',
  ast_edit: 'Editing',
  ast_grep: 'Searching',
  bash: 'Running',
  browser: 'Browsing',
  computer: 'Using the computer',
  context_notes: 'Updating notes',
  debug: 'Debugging',
  edit: 'Editing',
  eval: 'Running code',
  fetch: 'Fetching',
  find: 'Searching',
  generate_image: 'Generating an image',
  glob: 'Searching',
  grep: 'Searching',
  js: 'Running code',
  learn: 'Learning',
  lsp: 'Querying language server',
  manage_skill: 'Managing skills',
  memory_edit: 'Updating memory',
  new_context: 'Starting a new context',
  notebook: 'Running notebook',
  python: 'Running script',
  read: 'Reading',
  recall: 'Recalling',
  reflect: 'Reflecting',
  rewind: 'Rewinding',
  search: 'Searching',
  task: 'Delegating',
  think: 'Thinking',
  todo: 'Updating todos',
  web_search: 'Searching the web',
  write: 'Writing',
}

const ACTION_LIMIT = 44

function actionLabel(action: string, subject: string | undefined): string {
  const clean = subject === undefined ? '' : subject.replace(/\s+/g, ' ').trim()
  const line = clean === '' ? action : `${action} ${clean}`
  return line.length > ACTION_LIMIT ? `${line.slice(0, ACTION_LIMIT - 1)}…` : line
}

function toolLabel(row: ToolRow): string {
  const action = TOOL_ACTIONS[row.name.toLowerCase()] ?? `Running ${row.name}`
  return actionLabel(action, toolSubject(row.input))
}

function toolStatus(row: ToolRow): RunningLoaderStatus {
  if (row.state === 'running') {
    return { state: 'working', key: `tool:${row.key}:running`, label: toolLabel(row) }
  }
  if (row.state === 'error') return { state: 'error', key: `tool:${row.key}:error`, label: 'Error' }
  return { state: 'thinking', key: `tool:${row.key}:${row.state}`, label: 'Thinking' }
}

function compactionStatus(row: CompactionRow): RunningLoaderStatus {
  if (row.state === 'running') {
    return {
      state: 'working',
      key: `compaction:${row.key}:running`,
      label: row.handoff ? 'Generating handoff' : 'Compacting context',
    }
  }
  if (row.state === 'failed') return { state: 'error', key: `compaction:${row.key}:failed`, label: 'Error' }
  return { state: 'thinking', key: `compaction:${row.key}:${row.state}`, label: 'Thinking' }
}

function retryStatus(row: RetryRow): RunningLoaderStatus {
  if (row.state === 'running') {
    const label = row.maxAttempts > 0 ? `Retrying ${String(row.attempt)}/${String(row.maxAttempts)}` : 'Retrying'
    return { state: 'working', key: `retry:${row.key}:running`, label }
  }
  if (row.state === 'failed') return { state: 'error', key: `retry:${row.key}:failed`, label: 'Error' }
  return { state: 'thinking', key: `retry:${row.key}:${row.state}`, label: 'Thinking' }
}

function noticeStatus(row: NoticeRow): RunningLoaderStatus {
  if (row.level === 'error') return { state: 'error', key: `notice:${row.key}:error`, label: 'Error' }
  return { state: 'thinking', key: `notice:${row.key}`, label: 'Thinking' }
}

function rowStatus(row: Row): RunningLoaderStatus {
  switch (row.kind) {
    case 'tool':
      return toolStatus(row)
    case 'compaction':
      return compactionStatus(row)
    case 'retry':
      return retryStatus(row)
    case 'notice':
      return noticeStatus(row)
    case 'interaction':
      return {
        state: 'waiting',
        key: `interaction:${row.key}`,
        label: WAITING_LABEL[row.interactionKinds] ?? 'Waiting for response',
      }
    case 'assistant':
      return { state: 'thinking', key: `assistant:${row.key}`, label: 'Replying' }
    case 'link':
      return row.link.state === 'retrying'
        ? { state: 'working', key: `link:${row.key}`, label: 'Reconnecting' }
        : { state: 'thinking', key: `link:${row.key}:${row.link.state}`, label: 'Thinking' }
    case 'thinking':
      return { state: 'thinking', key: `thinking:${row.key}`, label: 'Thinking' }
    default:
      return { state: 'thinking', key: `row:${row.key}`, label: 'Thinking' }
  }
}

export function runningLoaderStatus(rows: readonly Row[], approval: InteractionJSON | null): RunningLoaderStatus {
  if (approval !== null) {
    return {
      state: 'waiting',
      key: `approval:${approval.interactionId}`,
      label: WAITING_LABEL[approval.interactionKind] ?? 'Waiting for response',
    }
  }
  const last = rows.at(-1)
  if (last === undefined) return { state: 'thinking', key: 'idle', label: 'Thinking' }
  return rowStatus(last)
}
