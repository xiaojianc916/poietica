import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const here = import.meta.dir
const ROOT = path.join(here, '../../..')

function format(content: string, file: string): string {
  const formatted = spawnSync(
    process.execPath,
    ['fmt', `--stdin-filepath=${path.relative(ROOT, file).replaceAll('\\', '/')}`],
    { input: content, encoding: 'utf8' },
  )
  if (formatted.status !== 0) {
    console.error(`bun fmt 格式化失败：${formatted.stderr}`)
    process.exit(1)
  }
  return formatted.stdout
}
const SOURCES = [
  {
    input: path.join(here, '../src/agent/page-agent.ts'),
    output: path.join(here, '../src/agent/page-agent.source.generated.ts'),
    name: 'browserPageAgent',
    constant: 'BROWSER_PAGE_AGENT_BASE64',
  },
  {
    input: path.join(here, '../src/ui/picker-runtime.ts'),
    output: path.join(here, '../src/ui/picker-runtime.source.generated.ts'),
    name: 'pickerRuntime',
    constant: 'PICKER_RUNTIME_BASE64',
  },
] as const

export function inlineScriptSourceOf(typescript: string, name: string): string {
  const transpiler = new Bun.Transpiler({ loader: 'ts', target: 'browser' })
  const js = transpiler.transformSync(typescript)
  const marker = 'function ' + name + '('
  const start = js.indexOf(marker)
  const end = js.lastIndexOf('}')
  if (start < 0 || end < start) {
    console.error('找不到注入函数：' + name)
    process.exit(1)
  }
  return js.slice(start, end + 1).trim()
}

export function pageAgentSourceOf(typescript: string): string {
  return inlineScriptSourceOf(typescript, 'browserPageAgent')
}

export function pickerRuntimeSourceOf(typescript: string): string {
  return inlineScriptSourceOf(typescript, 'pickerRuntime')
}

if (import.meta.main) {
  for (const source of SOURCES) {
    const js = inlineScriptSourceOf(readFileSync(source.input, 'utf8'), source.name)
    const base64 = Buffer.from(js, 'utf8').toString('base64')
    const content = [
      '// 由 scripts/generate-inline-sources.ts 从同目录源码生成，勿手改。',
      'export const ' + source.constant + " = '" + base64 + "'",
      '',
    ].join('\n')
    writeFileSync(source.output, format(content, source.output), 'utf8')
    console.log('[browser] ' + source.name + ' 已生成：' + String(js.length) + ' 字符')
  }
}
