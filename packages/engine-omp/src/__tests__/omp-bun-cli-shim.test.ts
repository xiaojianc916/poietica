import { describe, expect, test } from 'bun:test'
import { runBunCli } from '../omp-bun-cli-shim'

describe('runBunCli 替身', () => {
  test('通过真实 bun 执行命令并返回 stdout', async () => {
    const result = await runBunCli(['-e', 'console.log("shim-ok")'], process.cwd())
    expect(result).toEqual({ exitCode: 0, stdout: 'shim-ok\n', stderr: '' })
  })

  test('非零退出码和 stderr 原样返回', async () => {
    const result = await runBunCli(['-e', 'console.error("boom"); process.exit(2)'], process.cwd())
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('boom')
  })
})
