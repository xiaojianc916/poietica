import { describe, expect, test } from 'bun:test'
import { CoreArgsError, parseCoreArgs } from '../core-args'

const EXE = 'C:\\Program Files\\Poietica\\resources\\core\\bun.exe'
const ENTRY = 'C:\\Program Files\\Poietica\\resources\\core\\core.js'
const COMPLETE = [EXE, ENTRY, 'serve', '--data-root', 'C:\\data', '--log-level', 'info']
const PROBE = { probeBuild: true }
const RELEASE = { probeBuild: false }

describe('parseCoreArgs', () => {
  test('RL-4 完整参数；--strict 位置任意', () => {
    expect(parseCoreArgs(COMPLETE, PROBE)).toEqual({
      mode: 'serve',
      dataRoot: 'C:\\data',
      logLevel: 'info',
      strict: false,
      probeMockModel: false,
    })
    expect(
      parseCoreArgs([EXE, ENTRY, 'serve', '--strict', '--data-root', 'C:\\data', '--log-level', 'info'], PROBE).strict,
    ).toBe(true)
    expect(parseCoreArgs([...COMPLETE, '--strict'], PROBE).strict).toBe(true)
  })

  test('RL-4 未知参数、重复参数、非 serve 模式、正式版的探针开关都报错', () => {
    expect(() => parseCoreArgs([...COMPLETE, '--foo'], PROBE)).toThrow('未知参数：--foo')
    expect(() => parseCoreArgs([...COMPLETE, '--relay-port', '4321'], PROBE)).toThrow('未知参数：--relay-port')
    expect(() => parseCoreArgs([...COMPLETE, '--data-root', 'C:\\other'], PROBE)).toThrow('参数重复：--data-root')
    expect(() => parseCoreArgs([EXE, ENTRY, 'probe'], PROBE)).toThrow('未知模式：probe')
    expect(() => parseCoreArgs([...COMPLETE, '--probe-mock-model'], RELEASE)).toThrow(CoreArgsError)
    expect(parseCoreArgs([...COMPLETE, '--probe-mock-model'], PROBE).probeMockModel).toBe(true)
  })
})
