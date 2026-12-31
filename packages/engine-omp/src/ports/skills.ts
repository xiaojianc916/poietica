import { cp, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { discoverSkills } from '@oh-my-pi/pi-coding-agent'
import { parseFrontmatter } from '@oh-my-pi/pi-utils'
import { AppError, type Logger, mapLimited, SystemErrorCode } from '@poietica/foundation'
import type { SkillInfo, SkillsPort } from '@poietica/runtime-protocol'
import { isInside } from '@poietica/storage/files'
import type { z } from 'zod'
import { toEngineError } from '../errors'
import { readSetting, type SettingsScope } from '../settings-access'
import { addArrayMember, flushOf, removeArrayMember } from './settings-writes'

const DISABLED_EXTENSIONS = 'disabledExtensions'
const SKILLS_DIR_NAME = 'skills'

const STAT_CONCURRENCY = 8

export interface SkillsPortDeps {
  readonly root: SettingsScope
  readonly ompAgentDir: string
  readonly builtinSkillsDir: string
  readonly logger: Logger
}

export class OmpSkillsPort implements SkillsPort {
  constructor(private readonly d: SkillsPortDeps) {}

  async list(cwd: string | null): Promise<z.infer<typeof SkillInfo>[]> {
    try {
      const found = await discoverSkills(cwd ?? process.cwd(), undefined, this.#discoverySettings())
      const disabled = new Set(this.#disabledNames())
      return found.skills.map((skill) => ({
        id: skill.name,
        name: skill.name,
        description: skill.description,
        source: this.#sourceOf(skill.source, skill._source?.level, skill.filePath),
        enabled: !disabled.has(`skill:${skill.name}`),
        path: skill.baseDir,
      }))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    try {
      const key = `skill:${id}`
      if (enabled) removeArrayMember(this.d.root, DISABLED_EXTENSIONS, key)
      else addArrayMember(this.d.root, DISABLED_EXTENSIONS, key)
      await flushOf(this.d.root)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async installFromDirectory(dir: string): Promise<z.infer<typeof SkillInfo>> {
    try {
      const name = path.basename(path.resolve(dir))
      const target = await this.#installInto(dir, name)
      return this.#infoOf(target, name)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async installFromZip(zipFile: string): Promise<z.infer<typeof SkillInfo>> {
    try {
      const staging = await mkdtemp(path.join(tmpdir(), 'poietica-skill-'))
      try {
        await extractZip(zipFile, staging)
        const root = await skillRootIn(staging)
        const name = path.basename(root)
        const target = await this.#installInto(root, name)
        return this.#infoOf(target, name)
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async forget(id: string): Promise<void> {
    try {
      removeArrayMember(this.d.root, DISABLED_EXTENSIONS, `skill:${id}`)
      await flushOf(this.d.root)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async read(id: string): Promise<{ markdown: string }> {
    try {
      const found = await discoverSkills(process.cwd(), undefined, this.#discoverySettings())
      const skill = found.skills.find((item) => item.name === id)
      if (skill === undefined) {
        throw new AppError(SystemErrorCode.notFound, `没有这个技能：${id}`)
      }
      return { markdown: await readFile(skill.filePath, 'utf8') }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async #installInto(source: string, name: string): Promise<string> {
    const base = path.join(this.d.ompAgentDir, SKILLS_DIR_NAME)
    await mkdir(base, { recursive: true })
    const target = path.join(base, name)
    const stale = `${target}.old-${Date.now().toString(36)}`
    let moved = false
    try {
      await rename(target, stale)
      moved = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    try {
      await cp(source, target, { recursive: true })
      if (moved) await rm(stale, { recursive: true, force: true })
    } catch (error) {
      if (moved) await rename(stale, target).catch(() => undefined)
      throw error
    }
    return target
  }

  async #infoOf(target: string, fallbackName: string): Promise<z.infer<typeof SkillInfo>> {
    const markdown = await readFile(path.join(target, 'SKILL.md'), 'utf8').catch(() => '')
    const { frontmatter } = parseFrontmatter(markdown, { level: 'off' })
    return {
      id: fallbackName,
      name: stringOf(frontmatter.name) ?? fallbackName,
      description: stringOf(frontmatter.description) ?? '',
      source: 'user',
      enabled: !this.#disabledNames().includes(`skill:${fallbackName}`),
      path: target,
    }
  }

  #disabledNames(): readonly string[] {
    const value = readSetting(this.d.root, DISABLED_EXTENSIONS)
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  }

  #discoverySettings(): Parameters<typeof discoverSkills>[2] {
    const configured = readSetting(this.d.root, 'skills.customDirectories')
    const dirs = Array.isArray(configured)
      ? configured.filter((entry): entry is string => typeof entry === 'string')
      : []
    return {
      customDirectories: dirs.includes(this.d.builtinSkillsDir) ? dirs : [...dirs, this.d.builtinSkillsDir],
    }
  }

  #sourceOf(source: string, level: string | undefined, filePath: string): 'builtin' | 'user' | 'project' {
    if (isInside(this.d.builtinSkillsDir, filePath, { orEqual: true })) return 'builtin'
    if (level === 'project') return 'project'
    if (level === 'native' || source.includes('managed')) return 'builtin'
    return 'user'
  }
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

async function extractZip(zipFile: string, into: string): Promise<void> {
  const info = await stat(zipFile)
  if (!info.isFile()) throw new AppError(SystemErrorCode.invalidParams, `不是文件：${zipFile}`)
  const archive = new Bun.Archive(await Bun.file(zipFile).arrayBuffer())
  await archive.extract(into)
}

async function skillRootIn(dir: string): Promise<string> {
  if (await hasSkillFile(dir)) return dir
  const entries = await Array.fromAsync(new Bun.Glob('*').scan({ cwd: dir, onlyFiles: false }))
  type StatOutcome = { readonly ok: true; readonly isDir: boolean } | { readonly ok: false; readonly error: unknown }
  const stats = await mapLimited(entries, STAT_CONCURRENCY, async (entry): Promise<StatOutcome> => {
    try {
      return { ok: true, isDir: (await stat(path.join(dir, entry))).isDirectory() }
    } catch (error) {
      return { ok: false, error }
    }
  })
  const directories: string[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const outcome = stats[index]!
    if (!outcome.ok) throw outcome.error
    if (outcome.isDir) directories.push(path.join(dir, entries[index]!))
  }
  const hasSkill = await mapLimited(directories, STAT_CONCURRENCY, hasSkillFile)
  const first = hasSkill.findIndex((found) => found)
  if (first >= 0) return directories[first]!
  throw new AppError(SystemErrorCode.invalidParams, '压缩包里没有 SKILL.md')
}

async function hasSkillFile(dir: string): Promise<boolean> {
  return await stat(path.join(dir, 'SKILL.md'))
    .then((info) => info.isFile())
    .catch(() => false)
}
