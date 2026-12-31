import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { extensionsErrors } from '../../contract'
import { HOST_PLUGIN_MANIFEST_FILE, type HostPluginManifest, parseHostPluginManifest } from './manifest'
import {
  artifactOf,
  type HostPluginRecord,
  type HostPluginRegistry,
  readHostPluginRegistry,
  recordOf,
  writeHostPluginRegistry,
} from './registry'

export interface HostPluginStageInput {
  readonly sourceDir: string
  readonly pluginsDir: string
  readonly registryFile: string
  readonly now: () => string
}

export interface HostPluginRollbackInput {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly pluginId: string
  readonly now: () => string
}

export interface HostPluginToggleInput {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly pluginId: string
  readonly enabled: boolean
  readonly now: () => string
}

export interface HostPluginUninstallInput {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly pluginId: string
}

export interface StagedHostPlugin {
  readonly record: HostPluginRecord
  readonly manifest: HostPluginManifest
  readonly previousRecord: HostPluginRecord | null
}

function invalid(detail: string): never {
  throw new AppError(extensionsErrors.host_plugin_invalid_manifest, detail)
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

async function assertNoEscape(root: string, dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      const real = await realpath(full).catch(() => undefined)
      if (real === undefined || !(real === root || inside(root, real))) {
        invalid(`符号链接越出插件目录：${path.relative(root, full)}`)
      }
      continue
    }
    if (entry.isDirectory()) await assertNoEscape(root, full)
  }
}

async function assertEntryInside(root: string, entry: string): Promise<void> {
  const real = await realpath(path.join(root, entry)).catch(() => invalid(`entry 文件不存在：${entry}`))
  if (!inside(root, real)) invalid(`entry 越出插件目录：${entry}`)
  const info = await stat(real)
  if (!info.isFile()) invalid(`entry 不是文件：${entry}`)
}

async function listFiles(root: string, base = '', out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(path.join(root, base), { withFileTypes: true })) {
    const relative = base === '' ? entry.name : `${base}/${entry.name}`
    if (entry.isDirectory()) await listFiles(root, relative, out)
    else out.push(relative)
  }
  return out.sort()
}

async function digestOf(root: string): Promise<string> {
  const hash = createHash('sha256')
  for (const relative of await listFiles(root)) {
    hash.update(relative)
    hash.update('\0')
    hash.update(await readFile(path.join(root, relative)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

async function readManifestAt(dir: string): Promise<HostPluginManifest> {
  let text: string
  try {
    text = await readFile(path.join(dir, HOST_PLUGIN_MANIFEST_FILE), 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') {
      throw new AppError(
        extensionsErrors.host_plugin_install_failed,
        `目录里没有 ${HOST_PLUGIN_MANIFEST_FILE}：${dir}`,
      )
    }
    throw error
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    invalid(`${HOST_PLUGIN_MANIFEST_FILE} 不是合法 JSON：${String(error)}`)
  }
  return parseHostPluginManifest(raw)
}

export function hostPluginDataDirOf(pluginsDir: string, pluginId: string): string {
  return path.join(pluginsDir, 'data', pluginId)
}

export async function stageHostPlugin(input: HostPluginStageInput): Promise<StagedHostPlugin> {
  const source = await realpath(input.sourceDir).catch(() => {
    throw new AppError(extensionsErrors.host_plugin_install_failed, `源目录不可读：${input.sourceDir}`)
  })
  await assertNoEscape(source, source)
  const manifest = await readManifestAt(source)
  await assertEntryInside(source, manifest.entry)
  const registry = await readHostPluginRegistry(input.registryFile)
  const existing = recordOf(registry, manifest.id)
  if (existing !== undefined && existing.version === manifest.version) {
    throw new AppError(extensionsErrors.host_plugin_already_installed, `${manifest.id} ${manifest.version} 已安装`)
  }
  const staging = path.join(input.pluginsDir, 'staging', `${manifest.id}-${randomUUID()}`)
  const target = path.join(input.pluginsDir, 'installed', manifest.id, manifest.version)
  try {
    await cp(source, staging, { recursive: true, dereference: true })
    const digest = await digestOf(staging)
    await mkdir(path.dirname(target), { recursive: true })
    await rm(target, { recursive: true, force: true })
    await rename(staging, target)
    const now = input.now()
    const record: HostPluginRecord = {
      id: manifest.id,
      version: manifest.version,
      installPath: target,
      source,
      digest,
      installedAt: existing?.installedAt ?? now,
      lastUpdated: now,
      enabled: existing?.enabled ?? false,
      previous: existing === undefined ? null : artifactOf(existing),
    }
    await mkdir(hostPluginDataDirOf(input.pluginsDir, manifest.id), { recursive: true })
    return { record, manifest, previousRecord: existing ?? null }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export async function commitHostPlugin(input: {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly staged: StagedHostPlugin
}): Promise<HostPluginRecord> {
  const record = input.staged.record
  const registry = await readHostPluginRegistry(input.registryFile)
  const next: HostPluginRegistry = {
    version: 1,
    plugins: [...registry.plugins.filter((row) => row.id !== record.id), record],
  }
  await writeHostPluginRegistry(input.registryFile, next)
  await pruneVersions(input.pluginsDir, record)
  return record
}

export async function discardHostPlugin(input: {
  readonly pluginsDir: string
  readonly staged: StagedHostPlugin
}): Promise<void> {
  await rm(input.staged.record.installPath, { recursive: true, force: true })
}

export async function rollbackHostPlugin(input: HostPluginRollbackInput): Promise<HostPluginRecord> {
  const registry = await readHostPluginRegistry(input.registryFile)
  const record = recordOf(registry, input.pluginId)
  if (record === undefined) {
    throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${input.pluginId}`)
  }
  const previous = record.previous
  if (previous === null) {
    throw new AppError(extensionsErrors.host_plugin_update_failed, `没有可回退的版本：${input.pluginId}`)
  }
  const nextRecord: HostPluginRecord = {
    ...record,
    version: previous.version,
    installPath: previous.installPath,
    digest: previous.digest,
    previous: null,
    lastUpdated: input.now(),
  }
  const next: HostPluginRegistry = {
    version: 1,
    plugins: registry.plugins.map((row) => (row.id === nextRecord.id ? nextRecord : row)),
  }
  await writeHostPluginRegistry(input.registryFile, next)
  if (record.installPath !== previous.installPath) await rm(record.installPath, { recursive: true, force: true })
  return nextRecord
}

async function pruneVersions(pluginsDir: string, record: HostPluginRecord): Promise<void> {
  const root = path.join(pluginsDir, 'installed', record.id)
  const keep = new Set([path.basename(record.installPath)])
  if (record.previous !== null) keep.add(path.basename(record.previous.installPath))
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || keep.has(entry.name)) continue
    await rm(path.join(root, entry.name), { recursive: true, force: true })
  }
}

export async function uninstallHostPlugin(input: HostPluginUninstallInput): Promise<void> {
  const registry = await readHostPluginRegistry(input.registryFile)
  const record = recordOf(registry, input.pluginId)
  if (record === undefined) {
    throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${input.pluginId}`)
  }
  await rm(path.join(input.pluginsDir, 'installed', record.id), { recursive: true, force: true })
  const next: HostPluginRegistry = {
    version: 1,
    plugins: registry.plugins.filter((row) => row.id !== record.id),
  }
  await writeHostPluginRegistry(input.registryFile, next)
}

export async function setHostPluginEnabled(input: HostPluginToggleInput): Promise<HostPluginRecord> {
  const registry = await readHostPluginRegistry(input.registryFile)
  const record = recordOf(registry, input.pluginId)
  if (record === undefined) {
    throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${input.pluginId}`)
  }
  const nextRecord: HostPluginRecord = { ...record, enabled: input.enabled, lastUpdated: input.now() }
  const next: HostPluginRegistry = {
    version: 1,
    plugins: registry.plugins.map((row) => (row.id === nextRecord.id ? nextRecord : row)),
  }
  await writeHostPluginRegistry(input.registryFile, next)
  return nextRecord
}

export function manifestFileOf(installPath: string): string {
  return path.join(installPath, HOST_PLUGIN_MANIFEST_FILE)
}
