import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { noopLogger } from '@poietica/foundation'
import { tempDir } from '@poietica/testing/core'
import { type BuiltinSkillSpec, createBuiltinSkillRegistry, materializeBuiltinSkills } from '../builtin-skills'
import { defineCoreModule } from '../module'
import { memoryLayout } from '../testing/memory-layout'
import { makeKernel } from './helpers'

const SKILL: BuiltinSkillSpec = {
  name: 'demo-skill',
  description: '演示: 带引号 "说明"',
  body: '# Demo\n\n正文',
  files: { 'references/one.md': '参考内容' },
}

describe('内置技能', () => {
  test('模块注册的内置技能在启动时落盘为 SKILL.md 与参考文件', async () => {
    const h = await makeKernel([
      defineCoreModule({
        id: 'alpha',
        setup(ctx) {
          ctx.builtinSkills.register(SKILL)
        },
      }),
    ])
    const dir = path.join(memoryLayout(h.dataDir).ompBuiltinSkillsDir, 'demo-skill')
    const markdown = readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
    expect(markdown).toContain('name: demo-skill')
    expect(markdown).toContain('description: "演示: 带引号 \\"说明\\""')
    expect(markdown).toContain('# Demo')
    expect(readFileSync(path.join(dir, 'references/one.md'), 'utf8')).toBe('参考内容')
    await h.dispose()
  })

  test('落盘时清理旧版本留下的内置技能目录', async () => {
    const dir = await tempDir('builtin-skills-')
    const stale = path.join(dir.path, 'stale-skill')
    mkdirSync(stale, { recursive: true })
    writeFileSync(path.join(stale, 'SKILL.md'), 'stale', 'utf8')
    await materializeBuiltinSkills(dir.path, new Map([[SKILL.name, SKILL]]), noopLogger)
    expect(existsSync(stale)).toBe(false)
    expect(existsSync(path.join(dir.path, 'demo-skill', 'SKILL.md'))).toBe(true)
    await dir.dispose()
  })

  test('注册校验：非法名、多行说明、越界文件、重名与冻结后注册都被拒', () => {
    const skills = new Map<string, BuiltinSkillSpec>()
    let frozen = false
    const registry = createBuiltinSkillRegistry('alpha', skills, () => frozen)
    const register =
      (spec: BuiltinSkillSpec): (() => void) =>
      () =>
        registry.register(spec)

    expect(register({ ...SKILL, name: 'Bad Name' })).toThrow('内置技能名不合法')
    expect(register({ ...SKILL, description: '第一行\n第二行' })).toThrow('非空单行文本')
    expect(register({ ...SKILL, files: { '../escape.md': 'x' } })).toThrow('文件路径不合法')
    expect(register({ ...SKILL, files: { 'SKILL.md': 'x' } })).toThrow('文件路径不合法')
    registry.register(SKILL)
    expect(register(SKILL)).toThrow('内置技能重名')
    frozen = true
    expect(register({ ...SKILL, name: 'late-skill' })).toThrow('技能集已冻结')
  })
})
