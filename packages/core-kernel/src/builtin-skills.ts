import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'

export interface BuiltinSkillSpec {
  readonly name: string
  readonly description: string
  readonly body: string
  /** 技能目录内的附加文件，键为相对 POSIX 路径（例如 references/diagram.md）。 */
  readonly files?: Readonly<Record<string, string>>
}

export interface BuiltinSkillRegistry {
  register(spec: BuiltinSkillSpec): void
}

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

export function createBuiltinSkillRegistry(
  moduleId: string,
  skills: Map<string, BuiltinSkillSpec>,
  isFrozen: () => boolean,
): BuiltinSkillRegistry {
  return {
    register(spec) {
      if (isFrozen()) {
        throw new AppError(SystemErrorCode.conflict, `${moduleId} 在 setup 之后注册内置技能 ${spec.name}：技能集已冻结`)
      }
      if (!SKILL_NAME.test(spec.name)) {
        throw new AppError(
          SystemErrorCode.invalidParams,
          `内置技能名不合法：${spec.name}（只能用小写字母、数字、连字符）`,
        )
      }
      if (spec.description.trim() === '' || /[\r\n]/u.test(spec.description)) {
        throw new AppError(SystemErrorCode.invalidParams, `内置技能 ${spec.name} 的说明必须是非空单行文本`)
      }
      if (skills.has(spec.name)) {
        throw new AppError(SystemErrorCode.conflict, `内置技能重名：${spec.name}`)
      }
      validateFiles(spec)
      skills.set(spec.name, spec)
    },
  }
}

function validateFiles(spec: BuiltinSkillSpec): void {
  for (const file of Object.keys(spec.files ?? {})) {
    const normalized = path.posix.normalize(file)
    const segments = normalized.split('/')
    const valid =
      file === normalized &&
      normalized !== '' &&
      normalized !== 'SKILL.md' &&
      !normalized.startsWith('/') &&
      segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
    if (!valid) {
      throw new AppError(
        SystemErrorCode.invalidParams,
        `内置技能 ${spec.name} 的文件路径不合法：${file}（必须是技能目录内的相对路径）`,
      )
    }
  }
}

function skillMarkdown(skill: BuiltinSkillSpec): string {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trim()}\n`
}

export async function materializeBuiltinSkills(
  dir: string,
  skills: ReadonlyMap<string, BuiltinSkillSpec>,
  logger: Logger,
): Promise<void> {
  try {
    await mkdir(dir, { recursive: true })
    const existing = await readdir(dir, { withFileTypes: true })
    for (const entry of existing) {
      if (!skills.has(entry.name)) await rm(path.join(dir, entry.name), { recursive: true, force: true })
    }
    for (const skill of skills.values()) {
      const target = path.join(dir, skill.name)
      await rm(target, { recursive: true, force: true })
      await mkdir(target, { recursive: true })
      await writeFile(path.join(target, 'SKILL.md'), skillMarkdown(skill), 'utf8')
      for (const [relative, content] of Object.entries(skill.files ?? {})) {
        const file = path.join(target, ...relative.split('/'))
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, content, 'utf8')
      }
    }
  } catch (error) {
    logger.warn('builtin skills materialize failed', {
      event: 'core.builtin_skills.materialize_failed',
      dir,
      error: String(error),
    })
  }
}
