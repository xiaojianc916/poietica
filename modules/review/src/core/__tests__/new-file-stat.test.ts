import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createGit } from '@poietica/git'
import { createTestLogger, tempDir } from '@poietica/testing/core'
import { createReviewService } from '../service'

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const maybe = hasGit() ? test : test.skip

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf8', windowsHide: true })
}

maybe('未跟踪文件跨流块：5000 行、无结尾换行，行数仍按整文件算', async () => {
  const root = await tempDir('review-stat-')
  const cwd = root.path
  try {
    git(cwd, ['init', '-q', '--initial-branch=main'])
    git(cwd, ['config', 'user.email', 'test@poietica.local'])
    git(cwd, ['config', 'user.name', 'Poietica Test'])
    git(cwd, ['config', 'commit.gpgsign', 'false'])
    fs.writeFileSync(path.join(cwd, 'seed.txt'), 'seed\n')
    git(cwd, ['add', 'seed.txt'])
    git(cwd, ['commit', '-q', '-m', 'init'])

    const lines = Array.from({ length: 5000 }, (_, index) => `第 ${index + 1} 行 ${'x'.repeat(40)}`)
    fs.writeFileSync(path.join(cwd, 'big.log'), lines.join('\n'))

    const service = createReviewService({ gitFor: (dir) => createGit({ cwd: dir }), logger: createTestLogger() })
    const files = await service.review(cwd, 'HEAD')
    const listed = files.find((file) => file.path === 'big.log')
    expect(listed?.additions).toBe(5000)
    expect(listed?.binary).toBe(false)
  } finally {
    await root.dispose()
  }
})
