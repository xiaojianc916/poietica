import { computeFile, parseUnifiedPatch, wholeFile } from '@poietica/git/diff'
import type { BenchConfig, Scenario } from '../harness'

function patchOf(files: number, lines: number, changes: number): string {
  const sections: string[] = []
  for (let file = 0; file < files; file += 1) {
    const name = `src/module-${file}/component.ts`
    const stride = Math.max(2, Math.floor(lines / Math.max(1, changes)))
    const body: string[] = []
    for (let line = 1; line <= lines; line += 1) {
      if (line % stride === 0 && body.filter((entry) => entry.startsWith('-')).length < changes) {
        body.push(`-const value${line} = compute(${line}, "old")`)
        body.push(`+const value${line} = compute(${line}, "new", ${file})`)
      } else {
        body.push(` const value${line} = compute(${line}, "context")`)
      }
    }
    sections.push(
      [
        `diff --git a/${name} b/${name}`,
        'index 1111111..2222222 100644',
        `--- a/${name}`,
        `+++ b/${name}`,
        `@@ -1,${lines} +1,${lines} @@`,
        ...body,
      ].join('\n'),
    )
  }
  return `${sections.join('\n')}\n`
}

function fileContent(lines: number, changed: boolean): { before: string; after: string } {
  const before: string[] = []
  const after: string[] = []
  for (let line = 1; line <= lines; line += 1) {
    const text = `const item${line} = build(${line}, "value-${line % 17}")`
    before.push(text)
    after.push(changed && line % 10 === 0 ? `const item${line} = build(${line}, "changed-${line % 13}")` : text)
  }
  return { before: before.join('\n'), after: after.join('\n') }
}

function sampleOf(config: BenchConfig): number {
  return config.quick ? 3 : 6
}

export function diffScenarios(config: BenchConfig): Scenario[] {
  const samples = sampleOf(config)
  const files = config.quick ? 12 : 30
  const lines = config.quick ? 60 : 100
  const changes = config.quick ? 6 : 10
  const patch = patchOf(files, lines, changes)
  const large = fileContent(config.quick ? 1000 : 2000, true)
  const whole = fileContent(config.quick ? 2000 : 5000, false).before

  return [
    {
      suite: 'diff',
      id: 'parse-patch-emphasised',
      title: '解析统一补丁并做词级强调',
      workload: `${files} 文件 × ${lines} 行，每文件 ${changes} 处改动`,
      unit: '文件',
      iterations: 1,
      warmup: 1,
      samples,
      create() {
        return {
          run() {
            const parsed = parseUnifiedPatch(patch, true)
            if (parsed.length !== files) throw new Error(`解析文件数不符：${parsed.length}`)
            return parsed.length
          },
        }
      },
    },
    {
      suite: 'diff',
      id: 'parse-patch-plain',
      title: '解析统一补丁（关闭词级强调）',
      workload: `${files} 文件 × ${lines} 行，每文件 ${changes} 处改动`,
      unit: '文件',
      iterations: config.quick ? 1 : 2,
      warmup: 1,
      samples,
      create() {
        return {
          run() {
            const parsed = parseUnifiedPatch(patch, false)
            if (parsed.length !== files) throw new Error(`解析文件数不符：${parsed.length}`)
            return parsed.length
          },
        }
      },
    },
    {
      suite: 'diff',
      id: 'compute-file',
      title: '两版文本生成行差异',
      workload: `${config.quick ? 1000 : 2000} 行，10% 行改动`,
      unit: '文件',
      iterations: 1,
      warmup: 1,
      samples,
      create() {
        return {
          run() {
            const file = computeFile('src/app.ts', large.before, large.after)
            if (file.stat.added === 0) throw new Error('文件差异没有新增行')
            return 1
          },
        }
      },
    },
    {
      suite: 'diff',
      id: 'whole-file',
      title: '整份文件切分为差异行',
      workload: `${config.quick ? 2000 : 5000} 行`,
      unit: '文件',
      iterations: 1,
      warmup: 1,
      samples,
      create() {
        return {
          run() {
            const file = wholeFile('src/app.ts', whole)
            if (file.rows.length === 0) throw new Error('整文件没有生成行')
            return 1
          },
        }
      },
    },
  ]
}
