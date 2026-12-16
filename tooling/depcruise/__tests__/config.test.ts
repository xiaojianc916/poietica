import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { cruise, type IConfiguration, type ICruiseResult } from 'dependency-cruiser'

/*
 * depcruise 配置的**自检**。`exclude` 与 `doNotFollow` 的分工写错会让规则静默失效：
 * exclude 只收我们自己的构建产物，外部包必须走 doNotFollow（节点仍在图里，针对它的规则照常判定）。
 */
const CONFIG = path.resolve(import.meta.dir, '../config.cjs')

interface Options {
  readonly exclude?: { readonly path?: string }
  readonly doNotFollow?: { readonly path?: string }
}

async function loadOptions(): Promise<Options> {
  const mod = (await import(CONFIG)) as { default?: { options?: Options } }
  return mod.default?.options ?? {}
}

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })))
})

async function cruiseFixture(relativeDirectory: string, files: Record<string, string>): Promise<ICruiseResult> {
  const temporary = await mkdtemp(path.join(tmpdir(), 'poietica-depcruise-'))
  temporaryRoots.push(temporary)
  const root = path.join(temporary, 'poietica')
  const directory = path.join(root, relativeDirectory)
  await mkdir(directory, { recursive: true })
  await Promise.all(
    Object.entries(files).map(async ([name, source]) => {
      const file = path.join(directory, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, source)
    }),
  )
  const { forbidden = [], options = {} } = ((await import(CONFIG)) as { default: IConfiguration }).default
  const result = await cruise(
    [relativeDirectory],
    { ...options, baseDir: root, ruleSet: { forbidden }, validate: true },
    options.enhancedResolveOptions,
  )

  if (typeof result.output === 'string') throw new Error('depcruise 应返回结构化结果')
  return result.output
}

function violationsOf(result: ICruiseResult, rule: string): string[] {
  return result.summary.violations
    .filter((violation) => violation.rule.name === rule)
    .map((violation) => violation.from)
}

describe('depcruise 配置的自检', () => {
  test('exclude 不含 dist：@oh-my-pi 的 types 指向 dist，排除它就等于让 omp-confined 失效', async () => {
    const exclude = (await loadOptions()).exclude?.path ?? ''
    expect(exclude).not.toContain('dist')
  })

  test('doNotFollow 含 node_modules / dist：这些是「不往里走」而不是「从图里删掉」', async () => {
    const doNotFollow = (await loadOptions()).doNotFollow?.path ?? ''
    for (const part of ['node_modules', 'dist']) {
      expect(doNotFollow).toContain(part)
    }
  })

  test('omp-confined 规则还在，例外只有 engine-omp、omp-types 与 apps/core/scripts', () => {
    const src = readFileSync(CONFIG, 'utf8')
    expect(src).toContain("name: 'omp-confined'")
    expect(src).toContain("pathNot: '^(packages/engine-omp/|packages/omp-types/|apps/core/scripts/)'")
  })

  test('workbench-agnostic 规则还在：workbench 与 core-kernel 不认识功能', () => {
    const src = readFileSync(CONFIG, 'utf8')
    expect(src).toContain("name: 'workbench-agnostic'")
    expect(src).toContain('^packages/(workbench|core-kernel)/')
  })

  test('真实解析：core-api 只在 core 子入口跨功能可用，ui-nsh / contract 被拒', async () => {
    const importFrom = (specifier: string) => `import { FakeServiceToken } from '${specifier}'\nvoid FakeServiceToken\n`
    const result = await cruiseFixture('features', {
      'attachments/src/core-api/index.ts': 'export const FakeServiceToken = true\n',
      'conversation/src/core/legal.ts': importFrom('../../../attachments/src/core-api'),
      'conversation/src/core-api/own.ts': importFrom('../contract'),
      'conversation/src/ui-nsh/illegal.ts': importFrom('../../../attachments/src/core-api'),
      'conversation/src/contract/illegal.ts': importFrom('../../../attachments/src/core-api'),
      'conversation/src/contract/index.ts': 'export const Dummy = true\n',
    })

    expect(violationsOf(result, 'feature-core-api-cross-process').sort()).toEqual([
      'features/conversation/src/contract/illegal.ts',
      'features/conversation/src/ui-nsh/illegal.ts',
    ])
  })

  test('真实解析：跨功能不得 import 对方的 core 实现', async () => {
    const result = await cruiseFixture('features', {
      'attachments/src/core/index.ts': 'export const implementation = true\n',
      'conversation/src/ui-nsh/illegal.ts':
        "import { implementation } from '../../../attachments/src/core'\nvoid implementation\n",
      'conversation/src/core/own.ts': 'export const own = true\n',
    })

    expect(violationsOf(result, 'feature-cross-impl')).toEqual(['features/conversation/src/ui-nsh/illegal.ts'])
  })
})

/* 空间边界必须双向约束：包不能反向认识应用装配与工具链。 */
describe('装配方向', () => {
  test('真实解析：packages 不得依赖 apps / tooling', async () => {
    const result = await cruiseFixture('packages', {
      'alpha/src/into-app.ts': "import { assemble } from '../../../apps/core/src/assemble'\nvoid assemble\n",
      'alpha/src/into-tooling.ts': "import { check } from '../../../tooling/checks/check'\nvoid check\n",
      'alpha/src/downward.ts': "import { foundation } from '../../foundation/src/foundation'\nvoid foundation\n",
      '../apps/core/src/assemble.ts': 'export const assemble = true\n',
      '../tooling/checks/check.ts': 'export const check = true\n',
      '../../packages/foundation/src/foundation.ts': 'export const foundation = true\n',
    })

    expect(violationsOf(result, 'packages-no-apps').sort()).toEqual([
      'packages/alpha/src/into-app.ts',
      'packages/alpha/src/into-tooling.ts',
    ])
  })
})
