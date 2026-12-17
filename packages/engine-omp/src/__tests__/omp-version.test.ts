import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { OMP_VERSION, OMP_VERSION_UNKNOWN } from '../omp-version'

describe('OMP_VERSION', () => {
  function installedVersion(): string {
    const entry = Bun.resolveSync('@oh-my-pi/pi-coding-agent', import.meta.dir)
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(path.dirname(entry)), 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof pkg.version === 'string' ? pkg.version : ''
  }

  test('解析到的是随包那份 omp 的版本，不是哨兵', () => {
    const installed = installedVersion()
    expect(installed).not.toBe('')
    expect(OMP_VERSION).toBe(installed)
    expect(OMP_VERSION).not.toBe(OMP_VERSION_UNKNOWN)
    expect(OMP_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })
})
