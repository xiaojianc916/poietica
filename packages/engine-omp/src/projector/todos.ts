import type { AgentEvent, TranscriptTodoItem as TodoItem, TranscriptTodo } from '@poietica/runtime/model'
import { todoUpdated } from './events'

export const OMP_TODO_ID = 'omp.todo'

function statusOf(raw: unknown): TodoItem['status'] | null {
  switch (raw) {
    case 'completed':
      return 'done'
    case 'in_progress':
      return 'in_progress'
    case 'pending':
    case 'blocked':
      return 'pending'
    default:
      return null
  }
}

function tasksOf(phase: unknown): readonly unknown[] {
  const tasks = typeof phase === 'object' && phase !== null ? (phase as { readonly tasks?: unknown }).tasks : undefined
  return Array.isArray(tasks) ? tasks : []
}

function itemOf(task: unknown): TodoItem | null {
  if (typeof task !== 'object' || task === null) return null
  const { content, status } = task as { readonly content?: unknown; readonly status?: unknown }
  const mapped = statusOf(status)
  if (typeof content !== 'string' || content.trim() === '' || mapped === null) return null
  return { title: content, status: mapped }
}

export function todoItemsOf(phases: unknown): readonly TodoItem[] {
  if (!Array.isArray(phases)) return []
  return phases.flatMap((phase) =>
    tasksOf(phase).flatMap((task) => {
      const item = itemOf(task)
      return item === null ? [] : [item]
    }),
  )
}

export class TodoMirror {
  private last: TranscriptTodo | null = null

  constructor(private readonly now: () => number) {}

  get current(): TranscriptTodo | null {
    return this.last
  }

  sync(phases: unknown): AgentEvent[] {
    const items = todoItemsOf(phases)
    if (this.last === null && items.length === 0) return []
    if (this.last !== null && sameItems(this.last.items, items)) return []
    const todo: TranscriptTodo = { todoId: OMP_TODO_ID, items, updatedAt: new Date(this.now()).toISOString() }
    this.last = todo
    return [todoUpdated(todo, todo.updatedAt ?? new Date(this.now()).toISOString())]
  }
}

function sameItems(left: readonly TodoItem[], right: readonly TodoItem[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item.title === right[index]?.title && item.status === right[index]?.status)
  )
}
