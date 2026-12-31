import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { z } from 'zod'
import { extensionsErrors } from '../../contract'

const HostPluginSettingsFile = z.object({
  version: z.literal(1),
  plugins: z.record(z.string(), z.record(z.string(), z.unknown())),
})

type HostPluginSettings = z.infer<typeof HostPluginSettingsFile>

const EMPTY: HostPluginSettings = Object.freeze({ version: 1 as const, plugins: {} })

async function readSettings(file: string): Promise<HostPluginSettings> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return EMPTY
    throw error
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new AppError(extensionsErrors.host_plugin_settings_corrupt, `设置文件不是合法 JSON：${String(error)}`)
  }
  const parsed = HostPluginSettingsFile.safeParse(raw)
  if (!parsed.success) {
    throw new AppError(extensionsErrors.host_plugin_settings_corrupt, '设置文件结构不符合预期')
  }
  return parsed.data
}

export async function readHostPluginSettings(
  file: string,
  pluginId: string,
): Promise<Readonly<Record<string, unknown>>> {
  const settings = await readSettings(file)
  return settings.plugins[pluginId] ?? {}
}

export async function writeHostPluginSettings(
  file: string,
  pluginId: string,
  values: Readonly<Record<string, unknown>>,
): Promise<Readonly<Record<string, unknown>>> {
  const settings = await readSettings(file)
  const next: HostPluginSettings = {
    version: 1,
    plugins: { ...settings.plugins, [pluginId]: { ...values } },
  }
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  await rename(temp, file)
  return next.plugins[pluginId] ?? {}
}
