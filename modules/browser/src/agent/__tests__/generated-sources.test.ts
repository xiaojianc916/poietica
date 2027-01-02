import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pageAgentSourceOf, pickerRuntimeSourceOf } from '../../../scripts/generate-inline-sources'
import { pickerRuntimeSource } from '../../ui/picker-runtime-source'
import { browserPageAgentSource } from '../page-agent-source'

describe('注入页面的内联源码', () => {
  test('page-agent.source.generated.ts 与 page-agent.ts 的转译结果一致且可求值', () => {
    const file = path.join(import.meta.dir, '../page-agent.ts')
    const source = browserPageAgentSource()
    expect(source).toBe(pageAgentSourceOf(readFileSync(file, 'utf8')))
    const factory = new Function('return (' + source + '\n)') as () => unknown
    expect(typeof factory()).toBe('function')
  })

  test('picker-runtime.source.generated.ts 与 picker-runtime.ts 的转译结果一致且可求值', () => {
    const file = path.join(import.meta.dir, '../../ui/picker-runtime.ts')
    const source = pickerRuntimeSource()
    expect(source).toBe(pickerRuntimeSourceOf(readFileSync(file, 'utf8')))
    const factory = new Function('return (' + source + '\n)') as () => unknown
    expect(typeof factory()).toBe('function')
  })
})
