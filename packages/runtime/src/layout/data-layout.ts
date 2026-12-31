import path from 'path'

export interface DataLayout {
  readonly root: string
  readonly preferencesFile: string
  readonly uiStateFile: string
  readonly keymapFile: string
  readonly windowStateFile: string
  readonly storageUsageFile: string
  readonly coreDir: string
  readonly dbFile: string
  readonly dbBackupsDir: string
  readonly journalBlobsDir: string
  readonly secretsFile: string
  readonly coreCwd: string
  readonly relayTokenFile: string
  readonly attachmentsDir: string
  readonly worktreesDir: string
  readonly checkpointsDir: string
  readonly ompRoot: string
  readonly ompAgentDir: string
  readonly ompBuiltinSkillsDir: string
  readonly ompBlobsDir: string
  readonly nativeHomeDir: string
  readonly toolsDir: string
  readonly hostPluginsDir: string
  readonly hostPluginsRegistryFile: string
  readonly hostPluginsSettingsFile: string
  readonly logsDir: string
  readonly mainLogPrefix: string
  readonly coreLogPrefix: string
  readonly chromiumSessionDir: string
}

export function dataLayout(root: string): DataLayout {
  if (!path.isAbsolute(root)) throw new Error(`数据根必须是绝对路径：${root}`)
  const r = path.resolve(root)
  const coreDir = path.join(r, 'core')
  const ompRoot = path.join(r, 'omp')
  const toolsDir = path.join(r, 'tools')
  const hostPluginsDir = path.join(r, 'plugins')
  const logsDir = path.join(r, 'logs')
  return Object.freeze({
    root: r,
    preferencesFile: path.join(r, 'preferences.json'),
    uiStateFile: path.join(r, 'ui-state.json'),
    keymapFile: path.join(r, 'keymap.json'),
    windowStateFile: path.join(r, 'window-state.json'),
    storageUsageFile: path.join(r, 'storage-usage.json'),
    coreDir,
    dbFile: path.join(coreDir, 'poietica.db'),
    dbBackupsDir: path.join(coreDir, 'backups'),
    journalBlobsDir: path.join(coreDir, 'journal-blobs'),
    secretsFile: path.join(r, 'secrets', 'vault.json'),
    coreCwd: path.join(coreDir, 'cwd'),
    relayTokenFile: path.join(coreDir, 'relay.token'),
    attachmentsDir: path.join(r, 'attachments'),
    worktreesDir: path.join(r, 'worktrees'),
    checkpointsDir: path.join(r, 'checkpoints'),
    ompRoot,
    ompAgentDir: path.join(ompRoot, 'agent'),
    ompBuiltinSkillsDir: path.join(ompRoot, 'builtin-skills'),
    ompBlobsDir: path.join(ompRoot, 'agent', 'blobs'),
    nativeHomeDir: path.join(r, 'native-home'),
    toolsDir,
    hostPluginsDir,
    hostPluginsRegistryFile: path.join(hostPluginsDir, 'registry.json'),
    hostPluginsSettingsFile: path.join(hostPluginsDir, 'settings.json'),
    logsDir,
    mainLogPrefix: path.join(logsDir, 'main'),
    coreLogPrefix: path.join(logsDir, 'core'),
    chromiumSessionDir: path.join(r, 'session'),
  })
}

export interface ResolveDataRootInput {
  readonly appDataDir: string
  readonly override: string | null
}

// nsh 的数据目录默认在 %APPDATA%\<app id>，应用 id 为 Poietica，与业务数据根
// %APPDATA%\Poietica 相同；数据根由应用自己解析，发布版与开发版共用。
export function resolveDataRoot(input: ResolveDataRootInput): string {
  if (input.override !== null && input.override.length > 0) {
    if (!path.isAbsolute(input.override)) throw new Error(`--poietica-data-root 必须是绝对路径：${input.override}`)
    return path.resolve(input.override)
  }
  return path.join(input.appDataDir, 'Poietica')
}
