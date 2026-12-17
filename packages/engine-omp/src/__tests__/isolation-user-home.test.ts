import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

const fixtures = path.join(import.meta.dir, 'fixtures')
const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    const rel = path.relative(base, abs).split(path.sep).join('/')
    out.push(rel)
    if (statSync(abs).isDirectory()) walk(abs, base, out)
  }
  return out
}

describe('T-ISO-5：假用户目录', () => {
  test('完整走一遍引导与一轮对话之后，用户目录里除数据根外零写入', async () => {
    const fakeHome = mkdtempSync(path.join(tmpdir(), 'poietica-fake-home-'))
    made.push(fakeHome)
    const dataRoot = path.join(fakeHome, 'AppData', 'Roaming', 'Poietica')
    const proc = Bun.spawn([process.execPath, path.join(fixtures, 'iso-run.ts')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PI_TEST_RUNTIME: '0',
        USERPROFILE: fakeHome,
        HOME: fakeHome,
        POIETICA_TEST_ROOT: dataRoot,
      },
    })
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    const code = await proc.exited
    expect(stderr).not.toContain('隔离自检失败')
    expect({ code, stderr: stderr.slice(-400) }).toMatchObject({ code: 0 })
    expect(stdout).toContain('"ok":true')

    const realHome = homedir()
    if (path.resolve(fakeHome).startsWith(path.resolve(realHome))) {
    }
    const entries = walk(fakeHome)
    const allowedTop = new Set(['AppData', 'AppData/Roaming', 'AppData/Roaming/Poietica', '.bun'])
    for (const rel of entries) {
      if (allowedTop.has(rel)) continue
      if (rel.startsWith('AppData/Roaming/Poietica/')) continue
      if (rel.startsWith('.bun/')) continue
      throw new Error(`假用户目录里出现了数据根之外的路径：${rel}`)
    }
    expect(entries.some((rel) => rel === '.omp' || rel.startsWith('.omp/'))).toBe(false)
    expect(entries.some((rel) => rel === '.agents' || rel.startsWith('.agents/'))).toBe(false)
    expect(entries.some((rel) => rel === '.config' || rel.startsWith('.config/'))).toBe(false)
    expect(entries.some((rel) => rel.startsWith('AppData/Roaming/Poietica/omp/agent'))).toBe(true)
  }, 60_000)
})
