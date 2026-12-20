import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FOREIGN_PROVIDERS } from '../foreign-providers'

const ALLOWED: Readonly<Record<string, true>> = {
  native: true,
  'omp-plugins': true,
  'mcp-json': true,
  'ssh-json': true,
  agents: true,
  skillshare: true,
  'custom-context': true,
}

const discoveryDir = path.join(
  path.dirname(fileURLToPath(import.meta.resolve('@oh-my-pi/pi-coding-agent'))),
  'discovery',
)

function providerIds(): Set<string> {
  const ids = new Set<string>()
  for (const file of readdirSync(discoveryDir)) {
    if (!file.endsWith('.ts')) continue
    const source = readFileSync(path.join(discoveryDir, file), 'utf8')
    for (const match of source.matchAll(/const (?:[A-Z_]*_)?PROVIDER_ID = ["']([^"']+)["']/g))
      ids.add(match[1] as string)
  }
  return ids
}

describe('omp discovery provider 的隔离名单', () => {
  test('随包 omp 的每个 discovery provider 都被归入禁用或显式放行', () => {
    const ids = providerIds()
    expect(ids.size).toBeGreaterThanOrEqual(15)
    const unclassified = [...ids].filter((id) => !FOREIGN_PROVIDERS.includes(id) && ALLOWED[id] !== true)
    expect(unclassified).toEqual([])
  })

  test('禁用名单没有过期条目', () => {
    const ids = providerIds()
    expect(FOREIGN_PROVIDERS.filter((id) => !ids.has(id))).toEqual([])
  })

  test('禁用与放行不重叠', () => {
    expect(FOREIGN_PROVIDERS.filter((id) => ALLOWED[id] === true)).toEqual([])
  })
})
