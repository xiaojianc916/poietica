import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type AgentFileChange, watchAgentFiles } from '../agent-file-watch'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-agent-watch-'))
  made.push(dir)
  return dir
}

async function waitFor(ready: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!ready()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for file watch')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('watchAgentFiles', () => {
  test('外部写入 models.yml 与 config.yml 时分别报告，dispose 后不再触发', async () => {
    const dir = tempDir()
    const modelsFile = path.join(dir, 'models.yml')
    const configFile = path.join(dir, 'config.yml')
    writeFileSync(modelsFile, 'providers: {}\n')
    writeFileSync(configFile, 'modelRoles:\n  default: own/model\n')
    const changes: AgentFileChange[] = []
    const watch = watchAgentFiles({
      modelsFile,
      configFile,
      intervalMs: 10,
      onChange: (change) => {
        changes.push(change)
      },
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 40))
      expect(changes).toEqual([])

      writeFileSync(modelsFile, 'providers:\n  magpie:\n    baseUrl: http://127.0.0.1:3425/v1\n')
      await waitFor(() => changes.length === 1)
      expect(changes[0]).toEqual({ models: true, config: false })

      writeFileSync(configFile, 'modelRoles:\n  default: magpie/demo/pro\n')
      await waitFor(() => changes.length === 2)
      expect(changes[1]).toEqual({ models: false, config: true })
    } finally {
      watch.dispose()
    }

    writeFileSync(modelsFile, 'providers: {}\n')
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(changes).toHaveLength(2)
  })

  test('文件首次出现也算变化', async () => {
    const dir = tempDir()
    const modelsFile = path.join(dir, 'models.yml')
    const configFile = path.join(dir, 'config.yml')
    const changes: AgentFileChange[] = []
    const watch = watchAgentFiles({
      modelsFile,
      configFile,
      intervalMs: 10,
      onChange: (change) => {
        changes.push(change)
      },
    })
    try {
      writeFileSync(configFile, 'modelRoles:\n  default: magpie/demo/pro\n')
      await waitFor(() => changes.length === 1)
      expect(changes[0]).toEqual({ models: false, config: true })
    } finally {
      watch.dispose()
    }
  })
})
