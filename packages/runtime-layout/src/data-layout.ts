import path from 'node:path'

export interface DataLayout {
  readonly root: string
  readonly preferencesFile: string
  readonly uiStateFile: string
  readonly keymapFile: string
  readonly windowStateFile: string
  /** 存储占用上次测量的缓存（platform 的存储页读写；见 storage-service.ts） */
  readonly storageUsageFile: string
  readonly coreDir: string
  readonly dbFile: string
  /** 迁移前的数据库在线备份（ADR-004；只保留最近几份） */
  readonly dbBackupsDir: string
  /** Journal 大载荷的内容寻址仓库（ADR-005）：事件行里只留引用与预览 */
  readonly journalBlobsDir: string
  /**
   * 凭据库（ADR-008 / §13.4）：Host 用 Electron safeStorage（Windows 上即 DPAPI）加密后的密文。
   * 只有 Host 读写；Core 经 secrets 契约按需取用，磁盘上任何地方都不落明文。
   */
  readonly secretsFile: string
  readonly coreCwd: string
  /** browser relay `/ext` 口令（Core 生成并持久化，见 engine-omp 的 bootstrap/relay-token.ts；Host 的 browser 功能只读） */
  readonly relayTokenFile: string
  readonly attachmentsDir: string
  /** 隔离模式的工作树；由 workspaces 创建/回收（§14.1）。 */
  readonly worktreesDir: string
  /** 检查点的影子 git 仓库（ADR-010）：每个工作区一个裸仓库 */
  readonly checkpointsDir: string
  readonly ompRoot: string
  readonly ompAgentDir: string
  /**
   * 内容寻址的媒体目录（文件名 = 原始字节的 sha256），即 omp 的 `<agent>/blobs`。时间线上的图片只发 sha：
   * Core 发地址前保证字节在这里（engine-omp 的 blobMediaRef），Host 从这里读给界面。
   */
  readonly ompBlobsDir: string
  readonly nativeHomeDir: string
  readonly toolsDir: string
  readonly pythonDir: string
  readonly logsDir: string
  /** Host 主日志的文件前缀：实际文件是 `<mainLogPrefix>-YYYY-MM-DD.jsonl`（本地日历日） */
  readonly mainLogPrefix: string
  /** Core 日志的文件前缀：实际文件是 `<coreLogPrefix>-YYYY-MM-DD.jsonl`（本地日历日） */
  readonly coreLogPrefix: string
  readonly chromiumSessionDir: string
}

/** 纯函数：只做路径计算，不触碰磁盘。root 必须是绝对路径 */
export function dataLayout(root: string): DataLayout {
  if (!path.isAbsolute(root)) throw new Error(`数据根必须是绝对路径：${root}`)
  const r = path.resolve(root)
  const coreDir = path.join(r, 'core')
  const ompRoot = path.join(r, 'omp')
  const toolsDir = path.join(r, 'tools')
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
    ompBlobsDir: path.join(ompRoot, 'agent', 'blobs'),
    nativeHomeDir: path.join(r, 'native-home'),
    toolsDir,
    pythonDir: path.join(toolsDir, 'python'),
    logsDir,
    mainLogPrefix: path.join(logsDir, 'main'),
    coreLogPrefix: path.join(logsDir, 'core'),
    chromiumSessionDir: path.join(r, 'session'),
  })
}

export interface ResolveDataRootInput {
  readonly isPackaged: boolean
  /** Electron 的 app.getPath('appData')，即 %APPDATA% */
  readonly appDataDir: string
  /**
   * 命令行开关 --poietica-data-root=<绝对路径> 的值（Host 用 app.commandLine.getSwitchValue 读取，空字符串视为 null）。
   * 只在开发版生效，供冒烟测试与 E2E 测试使用临时数据根；安装版忽略它。
   */
  readonly override: string | null
}

export function resolveDataRoot(input: ResolveDataRootInput): string {
  if (!input.isPackaged && input.override !== null && input.override.length > 0) {
    if (!path.isAbsolute(input.override)) throw new Error(`--poietica-data-root 必须是绝对路径：${input.override}`)
    return path.resolve(input.override)
  }
  return path.join(input.appDataDir, input.isPackaged ? 'Poietica' : 'Poietica Dev')
}
