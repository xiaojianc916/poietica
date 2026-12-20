import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(import.meta.dir, '../../../..')
const featureFile = path.join(repoRoot, 'features/agent-settings/src/ui/conditions.ts')
const ompEntry = path.dirname(fileURLToPath(import.meta.resolve('@oh-my-pi/pi-coding-agent')))
const ompFile = path.join(ompEntry, 'config/settings-ui.ts')

const HANDLED: Readonly<Record<string, true>> = {
  advisorEnabled: true,
  hindsightActive: true,
  mnemopiActive: true,
  autolearnActive: true,
  autoThinkingActive: true,
  usageAwareFallbackEnabled: true,
  planModeEnabled: true,
  planAutosaveEnabled: true,
  usageLinesShown: true,
  requestUsageShown: true,
  spotlightEnabled: true,
}

const IGNORED: Readonly<Record<string, true>> = {
  hasImageProtocol: true,
  macOS: true,
  vimModeEnabled: true,
  composerPredictionsEnabled: true,
  nativeRendering: true,
  contextFilesExtraNotProject: true,
  restrictedFoldersNotProject: true,
  perCallModelAllowNotProject: true,
  unpausedProvidersNotProject: true,
  lspProjectConfigNotProject: true,
  lspLocalBinariesNotProject: true,
  lspWorkspaceDiagnosticsNotProject: true,
}

function keysOf(source: string, declaration: string): Set<string> {
  const start = source.indexOf(declaration)
  if (start < 0) throw new Error(`找不到 ${declaration}`)
  const bodyStart = source.indexOf('{', start)
  const bodyEnd = source.indexOf('\n}', bodyStart)
  if (bodyStart < 0 || bodyEnd < 0) throw new Error(`${declaration} 的形状变了`)
  const body = source.slice(bodyStart + 1, bodyEnd)
  const keys = new Set<string>()
  for (const match of body.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*):/gm)) keys.add(match[1] as string)
  return keys
}

describe('agent-settings 与 omp 条件名的一致性', () => {
  const ompConditions = keysOf(readFileSync(ompFile, 'utf8'), 'const CONDITIONS')
  const predicates = keysOf(readFileSync(featureFile, 'utf8'), 'const PREDICATES')

  test('omp 的每个 condition 要么已实现，要么有明确的忽略理由', () => {
    const unclassified = [...ompConditions].filter((name) => HANDLED[name] !== true && IGNORED[name] !== true)
    expect(unclassified).toEqual([])
  })

  test('实现与忽略名单都没有过期条目', () => {
    expect(Object.keys(HANDLED).filter((name) => !ompConditions.has(name))).toEqual([])
    expect(Object.keys(IGNORED).filter((name) => !ompConditions.has(name))).toEqual([])
  })

  test('界面侧 PREDICATES 与 HANDLED 一致', () => {
    expect([...predicates].sort()).toEqual(Object.keys(HANDLED).sort())
  })
})
