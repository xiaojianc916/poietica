import { describe, expect, test } from 'bun:test'
import { ompToolView } from '../../omp-tool-view'

/*
 * omp 的 todo schema 里 `task` 是 `string | string[]`：`done` / `rm` / `drop` 可以一次点一串。
 * 之前按单字符串建模，数组主语一路流到折叠行，`item.subject.trim` 抛错，把整块对话换成错误页。
 */
describe('todo 的 task 可以是一串任务', () => {
  test('done 一次点多项：折叠行只说数量，不把整张清单塞进去', () => {
    const view = ompToolView('todo', { op: 'done', task: ['a', 'b', 'c'] }, null)

    expect(view.headline).toBe('完成任务 3 项任务')
    expect(view.subject).toBe('3 项任务')
    expect(typeof view.subject).toBe('string')
  })

  test('单个字符串与 phase 的既有说法不变', () => {
    expect(ompToolView('todo', { op: 'done', task: 'a' }, null).headline).toBe('完成任务 a')
    expect(ompToolView('todo', { op: 'append', phase: 'Audit' }, null).headline).toBe('追加任务 Audit')
  })
})
