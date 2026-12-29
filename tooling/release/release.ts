#!/usr/bin/env bun
/**
 * 在本机完成一次发布：bun release [patch|minor|major|版本号] [--yes] [--draft]
 * 构建、上传、验通道全部本地用 gh 完成，不依赖仓库 Secret、不等 CI。这是唯一的发布链：
 * `.github/workflows/` 下只有 CI，不按 tag 发版（推 tag 只用于留档）。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'

import {
  archiveName,
  ENTRY_DIR,
  installerName,
  manifestFault,
  packageFileName,
  RELEASE_KEYS,
  readDesktopConfig,
  releaseBaseUrl,
  type UpdaterManifest,
  WINDOWS_PLATFORM,
} from './manifest'
import {
  type Bump,
  bumped,
  compareVersions,
  LOCK_FILES,
  packageVersion,
  REPO_BASE,
  SEMVER,
  VERSION_FILES,
  VERSION_SOURCE,
} from './version'

const MAIN_BRANCH = 'main'
const BUNDLE_DIR = 'apps/desktop/release'
const CORE_DIST_DIR = 'apps/core/dist'
const STAGE_DIR = 'dist-release'
const CORE_REQUIRED_FILES = ['poietica.exe', 'pi_natives.win32-x64.node'] as const
/* 本脚本由 bun 跑起来，process.execPath 就是那个 bun —— 不指望 PATH 上恰好还有一个。 */
const BUN = process.execPath
/* Windows 自带的 bsdtar 支持按扩展名（-a）打 zip，不必额外装打包工具。 */
const TAR_EXE =
  process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'

class Abort extends Error {}

/** 版本号已写入、但还没提交。Ctrl+C 与异常路径都靠它决定要不要签回去。 */
let versionFilesDirty = false

function line(argv: readonly string[]): string {
  return argv.map((value) => (/\s/.test(value) ? JSON.stringify(value) : value)).join(' ')
}

/** onFail 决定失败时抛 Abort 还是只记一句（回滚路径不能再抛）。 */
function spawn(argv: readonly string[], onFail: 'throw' | 'log'): void {
  console.log(`    $ ${line(argv)}`)
  const [program, ...args] = argv
  const result = spawnSync(program ?? '', args, { stdio: 'inherit' })
  if (result.status !== 0) {
    if (onFail === 'throw') {
      throw new Abort(`命令失败（退出码 ${result.status ?? '未知'}）：${line(argv)}`)
    }
    console.log(`    回滚命令失败，请手动处理：${line(argv)}`)
  }
}

function run(...argv: string[]): void {
  spawn(argv, 'throw')
}

/** 失败返回 null，用于探测。 */
function capture(...argv: string[]): string | null {
  const [program, ...args] = argv
  const result = spawnSync(program ?? '', args, { encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

const tryRun = (...argv: string[]): void => spawn(argv, 'log')

/**
 * 一次提问开一个 readline，问完就关 —— gh auth login 要独占终端，常驻 readline 会占着 stdin
 * 互相吃键；而 readline 一旦 close 就暂停 stdin，「关掉再重开」会让下一个问题等不到回车（实测卡死）。
 */
async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })

  try {
    return (await terminal.question(question)).trim()
  } finally {
    terminal.close()
  }
}

/** 跑一条要独占终端的交互式命令；此时没有任何 readline 活着，stdin 完整地归它。 */
function interactive(...argv: string[]): void {
  const [program, ...args] = argv
  const result = spawnSync(program ?? '', args, { stdio: 'inherit' })

  if (result.status !== 0) {
    throw new Abort(`命令失败（退出码 ${result.status ?? '未知'}）：${line(argv)}`)
  }
}

function restoreVersionFiles(): void {
  if (!versionFilesDirty) {
    return
  }
  console.log('')
  console.log('    正在把版本号改动签回去，仓库回到发布前的状态。')
  tryRun('git', 'restore', '--', ...VERSION_FILES, ...LOCK_FILES)
  versionFilesDirty = false
}

function onInterrupt(): void {
  console.log('')
  console.log('已中断。')
  restoreVersionFiles()
  process.exit(130)
}

process.on('SIGINT', onInterrupt)

async function confirm(question: string, fallback = true): Promise<boolean> {
  const hint = fallback ? 'Y/n' : 'y/N'
  const answer = (await ask(`    ${question} (${hint}) `)).toLowerCase()

  if (answer === '') {
    return fallback
  }
  return answer === 'y' || answer === 'yes'
}

/**
 * 发布链沿用 nsh 官方签名体系：更新清单由 update 密钥签名（updater.publicKey），
 * TSX 包由 release 密钥签名并用 root.pub 校验（updater.packages.roots）。
 */
function reportSigning(): void {
  const required = [RELEASE_KEYS.root, RELEASE_KEYS.releaseSecret, RELEASE_KEYS.releaseCert, RELEASE_KEYS.updateSecret]
  const missing = required.filter((file) => !existsSync(file))
  if (missing.length > 0) {
    throw new Abort(
      `发布签名材料不完整，缺少：${missing.join(', ')}。请按 nsh 官方流程用 nsh keygen / nsh certify 放入 keys/。`,
    )
  }
  console.log('    签名材料齐全：清单由 keys/update.secret 签名，OTA 包由 keys/release.secret 签名')
}

async function readCurrentVersion(): Promise<string> {
  const current = packageVersion(await readFile(VERSION_SOURCE, 'utf8').catch(() => ''))

  if (!current || !SEMVER.test(current)) {
    throw new Abort(`${VERSION_SOURCE} 里读不到合法的语义化版本号。`)
  }
  return current
}

async function checkBranch(): Promise<string> {
  const branch = capture('git', 'rev-parse', '--abbrev-ref', 'HEAD')

  if (branch === null) {
    throw new Abort('git 不可用，或者这里不是一个 git 仓库。')
  }
  if (branch === MAIN_BRANCH) {
    return branch
  }

  console.log(`    当前分支是 ${branch}，不是 ${MAIN_BRANCH}`)
  if (!(await confirm('仍然从这个分支发布？', false))) {
    throw new Abort('已取消。')
  }
  return branch
}

function checkWorkingTree(): void {
  const dirty = capture('git', 'status', '--porcelain=v1', '--untracked-files=all')

  if (dirty === null) {
    throw new Abort('git status 执行失败，无法确认工作区状态。')
  }
  if (dirty !== '') {
    throw new Abort('工作区有未提交的改动。发布必须来自一个确定的提交，请先提交或暂存。')
  }
}

function syncWithRemote(): void {
  console.log('    正在与远端对表…')
  run('git', 'fetch', 'origin', '--tags', '--quiet')

  const behind = capture('git', 'rev-list', '--count', `HEAD..origin/${MAIN_BRANCH}`)
  if (behind !== '0' && behind !== null) {
    throw new Abort(`本地落后远端 ${behind} 个提交，请先 git pull。`)
  }
}

/**
 * 没登录就地登录，不把人踢出去：这条链已经跑了十几分钟，因为一个能当场做完的步骤退场，
 * 整条链就得从头再跑。非交互终端（CI、管道）下 gh 问不了问题，那时才如实报错。
 */
async function requireGh(): Promise<void> {
  if (capture('gh', '--version') === null) {
    throw new Abort('找不到 gh 命令。请先安装 GitHub CLI：https://cli.github.com')
  }
  if (capture('gh', 'auth', 'status') !== null) {
    return
  }

  console.log('')
  console.log('    gh 尚未登录，现在开始登录；登录完成后发布流程会自己继续。')

  if (process.stdin.isTTY !== true) {
    throw new Abort('当前不是交互终端，无法就地登录。请先运行：gh auth login')
  }

  interactive('gh', 'auth', 'login')

  if (capture('gh', 'auth', 'status') === null) {
    throw new Abort('gh 登录没有完成。请手动运行：gh auth login')
  }

  console.log('    登录完成，继续发布。')
}

async function preflight(): Promise<{ branch: string; current: string }> {
  console.log('\n[1] 起飞前检查：确认这台机器可以安全地发一个版本')

  const rootPackage = JSON.parse(await readFile('package.json', 'utf8').catch(() => 'null')) as {
    name?: string
  } | null
  if (rootPackage?.name !== 'poietica') {
    throw new Abort('请在仓库根目录运行这个脚本。')
  }

  const current = await readCurrentVersion()
  const branch = await checkBranch()

  checkWorkingTree()
  syncWithRemote()
  await requireGh()
  reportSigning()

  console.log('    通过。')
  return { branch, current }
}

async function askPresetTarget(next: { patch: string; minor: string; major: string }): Promise<string | undefined> {
  console.log(`      1. 修订版  ${next.patch}   （修 bug、小改动）`)
  console.log(`      2. 次版本  ${next.minor}   （加功能）`)
  console.log(`      3. 主版本  ${next.major}   （不兼容变更）`)
  console.log('      4. 手动输入')
  for (;;) {
    const answer = await ask('    请输入序号：')
    if (answer === '1') {
      return next.patch
    }
    if (answer === '2') {
      return next.minor
    }
    if (answer === '3') {
      return next.major
    }
    if (answer === '4') {
      return undefined
    }
    console.log('    序号不在范围内，再试一次。')
  }
}

/**
 * 本地 tag 与远端 tag 都要看：只删了本地那份，push 时照样会撞车。
 * 已经发出去过的版本号不要复用 —— 已经装上它的客户端不会再看到同号更新。
 */
function assertTagFree(tag: string): void {
  const localTag = capture('git', 'rev-parse', '-q', '--verify', `refs/tags/${tag}`)
  const remoteTag = capture('git', 'ls-remote', '--tags', 'origin', `refs/tags/${tag}`)

  if (localTag === null && (remoteTag === null || remoteTag === '')) {
    return
  }
  throw new Abort(
    [
      `tag ${tag} 已经存在。`,
      '如果那次发布是失败的，先撤掉它：',
      `  gh release delete ${tag} --yes`,
      `  git push origin :refs/tags/${tag}`,
      `  git tag -d ${tag}`,
    ].join('\n'),
  )
}

function targetFromPresets(next: Bump, requested: string | undefined): string {
  const presets = new Map([
    ['patch', next.patch],
    ['minor', next.minor],
    ['major', next.major],
  ])
  return presets.get(requested ?? 'patch') ?? requested ?? next.patch
}

async function resolveTarget(current: string, requested: string | undefined, yes: boolean): Promise<string> {
  const next = bumped(current)

  if (requested === undefined && !yes) {
    console.log(`    当前版本 ${current}`)
    return (await askPresetTarget(next)) ?? ''
  }
  return targetFromPresets(next, requested)
}

async function pickVersion(
  current: string,
  requested: string | undefined,
  yes: boolean,
): Promise<{ target: string; tag: string }> {
  console.log('\n[2] 选版本')
  const next = bumped(current)
  let target = await resolveTarget(current, requested, yes)

  /* 手动输入写错就重问：门禁可能已经跑了十几分钟，不该因为一个笔误退场。 */
  while (!SEMVER.test(target)) {
    if (target !== '') {
      console.log(`    不是合法的版本号：${target}`)
    }
    target = await ask(`    输入版本号（如 ${next.patch}-beta.1）：`)
  }
  if (compareVersions(target, current) <= 0) {
    throw new Abort(`目标版本 ${target} 必须比当前版本 ${current} 新`)
  }

  const tag = `v${target}`
  assertTagFree(tag)

  console.log(`    ${current} → ${target}`)
  if (!yes && !(await confirm('确认开始？'))) {
    throw new Abort('已取消。')
  }
  return { target, tag }
}

async function gate(): Promise<void> {
  console.log('\n[3] 质量门禁：类型、lint、依赖规则、全部测试')
  console.log('    放在写版本号之前跑。门禁失败时仓库还没被动过，什么都不用回滚。')
  if (!(await confirm('现在跑完整门禁？（推荐）'))) {
    console.log('    已跳过门禁。')
    return
  }
  run(BUN, 'run', 'all')
}

function applyVersion(target: string): void {
  console.log('\n[4] 写版本号')
  run(BUN, 'run', 'version:set', target)
  versionFilesDirty = true
  run(BUN, 'run', 'check:versions', `v${target}`)
}

interface DesktopNshConfig {
  readonly name: string
  readonly id: string
  readonly version: string
  readonly build: number
}

async function desktopConfig(): Promise<DesktopNshConfig> {
  try {
    return await readDesktopConfig()
  } catch (error) {
    throw new Abort(error instanceof Error ? error.message : String(error))
  }
}

function assertPackageLayout(packagedDir: string, name: string): void {
  const required = [path.join(packagedDir, `${name}.exe`), path.join(packagedDir, 'nsh', 'bundle.nshc')]
  const missing = required.filter((file) => !existsSync(file))
  if (missing.length > 0) {
    throw new Abort(`nsh 打包目录 ${packagedDir} 不完整，缺少：${missing.join(', ')}`)
  }
}

async function coreDeliveryFiles(): Promise<string[]> {
  const manifestPath = path.join(CORE_DIST_DIR, 'core-manifest.json')
  if (!existsSync(manifestPath)) {
    throw new Abort(`Core manifest 不存在：${manifestPath}（先跑 bun run core:build 与 core:verify-dist）`)
  }
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { sha256?: Record<string, unknown> }
  const names = Object.keys(manifest.sha256 ?? {})
  const missing = CORE_REQUIRED_FILES.filter((name) => !names.includes(name))
  if (missing.length > 0) {
    throw new Abort(`Core manifest 缺少必需产物：${missing.join(', ')}（先跑 bun run core:build 与 core:verify-dist）`)
  }
  return names.sort()
}

async function copyCoreIntoPackage(packagedDir: string): Promise<void> {
  const target = path.join(packagedDir, 'nsh', 'assets', 'core')
  await mkdir(target, { recursive: true })
  const files = await coreDeliveryFiles()
  for (const name of files) {
    const source = path.join(CORE_DIST_DIR, name)
    if (!existsSync(source)) {
      throw new Abort(`Core 构建产物缺少必需文件：${source}（先跑 bun run core:build 与 core:verify-dist）`)
    }
    await copyFile(source, path.join(target, name))
  }
  console.log(`    已随包复制 Core 文件 ${files.length} 个到 ${target}`)
}

function zipPackage(packagedDir: string, archivePath: string): void {
  rmSync(archivePath, { force: true })
  run(TAR_EXE, '-a', '-c', '-f', path.resolve(archivePath), '-C', path.resolve(BUNDLE_DIR), path.basename(packagedDir))
}

function findIscc(): string | null {
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => dir !== '')
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(
    (base): base is string => base !== undefined && base !== '',
  )
  const candidates = [
    ...pathDirs.flatMap((dir) => ['ISCC.exe', 'iscc.exe', 'iscc'].map((file) => path.join(dir, file))),
    ...bases.flatMap((base) => [
      path.join(base, 'Inno Setup 7', 'ISCC.exe'),
      path.join(base, 'Programs', 'Inno Setup 7', 'ISCC.exe'),
    ]),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/* nsh package 在复制 Core 之前先编了一次安装器，那份没有 core/；Core 落位后按同一脚本重编。 */
function buildWindowsInstaller(name: string): string {
  const script = path.join(BUNDLE_DIR, `${name}.iss`)
  if (!existsSync(script)) {
    throw new Abort(`nsh package 没有生成 Inno Setup 脚本：${script}`)
  }
  const iscc = findIscc()
  if (iscc === null) {
    throw new Abort(
      '找不到 Inno Setup 7 的 ISCC.exe，无法生成 Windows 安装器。请先安装：winget install --id JRSoftware.InnoSetup.7 -e',
    )
  }
  /* nsh package 生成的脚本没有 SetupArchitecture，Inno Setup 7 默认出 32 位安装器。 */
  const text = readFileSync(script, 'utf8')
  if (!/^SetupArchitecture=/m.test(text)) {
    writeFileSync(script, text.replace(/^\[Setup\](\r?\n)/m, `[Setup]$1SetupArchitecture=x64$1`))
  }
  run(iscc, '/Q', `/O${path.resolve(BUNDLE_DIR)}`, path.resolve(script))
  const setup = path.join(BUNDLE_DIR, `${name}-setup.exe`)
  if (!existsSync(setup)) {
    throw new Abort(`Inno Setup 没有生成安装器：${setup}`)
  }
  console.log(`    已生成 Windows 安装器 ${setup}`)
  return setup
}

async function reportAssets(archive: string, packageFile: string): Promise<UpdaterManifest> {
  const manifest = JSON.parse(await readFile(path.join(STAGE_DIR, 'latest.json'), 'utf8')) as UpdaterManifest
  const files = (await readdir(STAGE_DIR, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
  const digests = new Map<string, string>()
  for (const name of files) {
    digests.set(name, Bun.SHA256.hash(await readFile(path.join(STAGE_DIR, name)), 'hex'))
  }
  const size = (await stat(path.join(STAGE_DIR, archive))).size / 1024 / 1024
  console.log('')
  console.log(`    更新归档 ${archive}`)
  console.log(`    体积     ${size.toFixed(1)} MB`)
  console.log(`    SHA256   ${digests.get(archive)?.slice(0, 16)}…`)
  console.log(`    OTA 包   ${packageFile}`)
  console.log(`    校验和   ${digests.size} 个资产`)
  for (const name of files) {
    console.log(`             ${name}`)
  }
  console.log(`    清单版本 ${manifest.version}（${manifest.id} / build ${String(manifest.package?.build ?? '?')}）`)
  console.log('')
  return manifest
}

async function assertFileMatches(
  filePath: string,
  expected: { readonly sha256?: string; readonly size?: number } | undefined,
): Promise<void> {
  const bytes = await readFile(filePath)
  const sha256 = Bun.SHA256.hash(bytes, 'hex')
  if (expected?.sha256 !== sha256 || expected.size !== bytes.length) {
    throw new Abort(`${path.basename(filePath)} 与 latest.json 的 sha256 / 体积不一致`)
  }
}

async function buildAndStage(target: string, tag: string, current: string): Promise<string> {
  console.log('\n[5] 清空构建目录')
  console.log('    残留产物会让清单指向旧版本的归档，校验照样能过，客户端会陷入更新死循环。')
  await rm(BUNDLE_DIR, { recursive: true, force: true })
  await rm(STAGE_DIR, { recursive: true, force: true })

  console.log('\n[6] 构建安装包（这一步最久，编译 Core 与界面）')
  run(BUN, 'run', 'build:release')
  const config = await desktopConfig()
  if (config.version !== target) {
    throw new Abort(`apps/desktop/nsh.json 的版本是 ${config.version}，不是 ${target}。`)
  }
  const packagedDir = path.join(BUNDLE_DIR, config.name)
  assertPackageLayout(packagedDir, config.name)
  /* 随包放一份新版 dxil.dll，避免系统 PATH 里的旧校验器让 wgpu/DXC 着色器管线创建失败。 */
  await copyFile('tooling/nsh/dxil.dll', path.join(packagedDir, 'dxil.dll'))
  await copyCoreIntoPackage(packagedDir)
  const archive = archiveName(config.name, target)
  zipPackage(packagedDir, path.join(BUNDLE_DIR, archive))
  const installer = buildWindowsInstaller(config.name)
  /* 十几分钟没人会一直盯着终端。跑完敲一下铃，把人叫回来做后面的确认。 */
  process.stdout.write('\u0007')

  console.log('\n[7] 收集产物并签名')
  await mkdir(STAGE_DIR, { recursive: true })
  const stagedArchive = path.join(STAGE_DIR, archive)
  await copyFile(path.join(BUNDLE_DIR, archive), stagedArchive)
  await copyFile(installer, path.join(STAGE_DIR, installerName(config.name, target)))
  const packagePath = path.join(STAGE_DIR, packageFileName(config.id, config.build))
  run(
    BUN,
    'run',
    'nsh',
    'publish',
    ENTRY_DIR,
    '--key',
    RELEASE_KEYS.releaseSecret,
    '--cert',
    RELEASE_KEYS.releaseCert,
    '-o',
    packagePath,
  )
  run(BUN, 'run', 'nsh', 'verify', packagePath, '--root', RELEASE_KEYS.root)
  const previous = await stagePreviousArchive(current, config.name)
  const manifestArgs = [
    BUN,
    'run',
    'nsh',
    'update-manifest',
    stagedArchive,
    '--package',
    packagePath,
    '--entry',
    ENTRY_DIR,
    '--base-url',
    releaseBaseUrl(tag),
    '--key',
    RELEASE_KEYS.updateSecret,
    '--out',
    STAGE_DIR,
  ]
  if (previous !== null) manifestArgs.push('--previous', previous)
  run(...manifestArgs)

  const manifest = await reportAssets(archive, path.basename(packagePath))
  const fault = manifestFault(manifest, {
    tag,
    archive,
    appId: config.id,
    repoBase: REPO_BASE,
    build: config.build,
  })
  if (fault) throw new Abort(fault)
  await assertFileMatches(stagedArchive, manifest.platforms?.[WINDOWS_PLATFORM])
  await assertFileMatches(packagePath, manifest.package)
  if (!existsSync(path.join(STAGE_DIR, 'latest.json.sig'))) {
    throw new Abort('latest.json.sig 缺失：updater.publicKey 要求签名清单随发布上传')
  }

  console.log('    下一步会推送 tag 并创建 release —— 这是最后一个能无痕退出的地方。')
  if (!(await confirm('以上信息正确，继续发布？'))) {
    throw new Abort('已取消。产物留在 dist-release，未推送任何东西。')
  }
  return archive
}

/**
 * 差分下载要上一版的归档：从上一个 release 取回来传给 nsh update-manifest，生成对应补丁
 * 随这一版一起上传。取不到不算失败：首次发布或上一版没有更新归档时，客户端整包下载一次。
 */
async function stagePreviousArchive(previousVersion: string, appName: string): Promise<string | null> {
  const previousTag = `v${previousVersion}`
  const previousArchive = archiveName(appName, previousVersion)
  const listed = capture('gh', 'release', 'view', previousTag, '--json', 'assets', '--jq', '.assets[].name')
  const names = (listed ?? '').split(/\r?\n/).map((entry) => entry.trim())
  if (!names.includes(previousArchive)) {
    console.log(`    ${previousTag} 没有 ${previousArchive}：这一版不生成差分补丁`)
    return null
  }
  const dir = path.join(STAGE_DIR, 'previous')
  await mkdir(dir, { recursive: true })
  if (capture('gh', 'release', 'download', previousTag, '--pattern', previousArchive, '--dir', dir) === null) {
    console.log(`    取不到 ${previousTag} 的 ${previousArchive}：这一版不生成差分补丁`)
    return null
  }
  return path.join(dir, previousArchive)
}

type PublishState = { committed: boolean; tagPushed: boolean }

async function commitAndTag(tag: string, branch: string, state: PublishState): Promise<void> {
  console.log('\n[8] 提交并打标')

  /* 精确 add 不用 -A：发布提交要被打 tag，-A 会把构建留下的产物卷进内容不可预期的提交。 */
  run('git', 'add', '--', ...VERSION_FILES, ...LOCK_FILES)
  run('git', 'commit', '-m', `release: ${tag}`)
  state.committed = true
  versionFilesDirty = false

  run('git', 'tag', '-a', tag, '-m', tag)
  /* 只推这一次的 tag：`--follow-tags` 会把本地**所有**注解 tag 一起推出去。仓库里躺着
     历史发布失败后被回滚掉的 v0.2.10 / v0.2.11，一次 --follow-tags 就把它们复活到远端 ——
     远端多出两个没有 release 的版本 tag，任何按 tag 触发的自动化都会跟着跑一遍。 */
  run('git', 'push', 'origin', branch, `refs/tags/${tag}`)
  state.tagPushed = true
}

async function createRelease(tag: string, yes: boolean, draft: boolean): Promise<void> {
  console.log('\n[9] 发布：上传更新归档、清单、补丁与校验和到 GitHub Release')

  const assets = (await readdir(STAGE_DIR, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => `${STAGE_DIR}/${entry.name}`)
    .sort()
  const createArgs = ['release', 'create', tag, ...assets, '--title', tag, '--generate-notes']

  const prerelease = tag.includes('-')
  if (draft) {
    createArgs.push('--draft')
  } else if (prerelease) {
    createArgs.push('--prerelease')
  } else {
    createArgs.push('--latest')
  }

  const label = draft ? '草稿' : prerelease ? '预发布' : '正式'
  if (!yes && !(await confirm(`创建${label} release ${tag}？`))) {
    throw new Abort('已取消。tag 已推送，release 没建 —— 用 gh release create 补建，或按下面的撤回。')
  }
  run('gh', ...createArgs)
}

async function publish(options: { branch: string; tag: string; yes: boolean; draft: boolean }): Promise<void> {
  const { branch, tag, yes, draft } = options
  const state: PublishState = { committed: false, tagPushed: false }

  try {
    await commitAndTag(tag, branch, state)
    await createRelease(tag, yes, draft)

    /* 草稿与预发布都不进稳定通道，验了也对不上，跳过。 */
    if (!draft && !tag.includes('-')) {
      console.log('\n[10] 验证更新通道：用客户端真正会去访问的那条地址确认新版本')
      run(BUN, 'run', 'verify:channel', tag)
    }
  } catch (error) {
    await unwind({ branch, tag, state, error })
    throw new Abort('发布未完成。')
  }
}

/**
 * 顺序是从外往里：release → 远端 tag → 本地 tag → 版本号提交；最后一步分两种情况，
 * 因为推没推出去决定了能不能直接把提交抹掉。
 */
async function unwind(options: { branch: string; tag: string; state: PublishState; error: unknown }): Promise<void> {
  const { branch, tag, state, error } = options
  console.log('')
  console.log(`发布中断：${error instanceof Error ? error.message : String(error)}`)
  console.log('')

  if (!(await confirm('要撤回这次发布吗？（删除 release、tag，并回退版本号提交）', true))) {
    console.log(`已保留现场。tag ${tag} 与版本号提交仍在。`)
    return
  }

  if (capture('gh', 'release', 'view', tag) !== null) {
    tryRun('gh', 'release', 'delete', tag, '--yes')
  }
  if (state.tagPushed) {
    tryRun('git', 'push', 'origin', `:refs/tags/${tag}`)
  }
  if (capture('git', 'rev-parse', '-q', '--verify', `refs/tags/${tag}`) !== null) {
    tryRun('git', 'tag', '-d', tag)
  }

  if (!state.committed) {
    restoreVersionFiles()
    return
  }
  if (state.tagPushed) {
    /* 提交已经在远端，历史不能改写，只能再补一个反向提交。 */
    tryRun('git', 'revert', '--no-edit', 'HEAD')
    tryRun('git', 'push', 'origin', branch)
    console.log(`已撤回 ${tag}，并推送了一个 revert 提交。`)
    return
  }

  /* 还没推出去：直接把这个本地提交抹掉，版本号回到发布前。 */
  tryRun('git', 'reset', '--hard', 'HEAD~1')
  console.log(`已撤回 ${tag}，版本号提交已丢弃，仓库回到发布前的状态。`)
}

function printHandover(target: string, tag: string, draft: boolean): void {
  console.log('')
  console.log(`  ${tag} ${draft ? '已建为草稿' : '发布完成'}。`)

  if (!draft) {
    const releaseUrl = capture('gh', 'release', 'view', tag, '--json', 'url', '--jq', '.url')
    if (releaseUrl) {
      console.log(`  ${releaseUrl}`)
    }
  }

  console.log('')
  if (draft) {
    console.log('  草稿对客户端不可见（15 页 §10.5）。人工验收通过后转正：')
    console.log(`    gh release edit ${tag} --draft=false --latest`)
    console.log('')
  }
  console.log('  还剩下机器做不了的那一步（16 页 §7 发布清单）：')
  console.log('    1. 打开已经装着旧版本的 Poietica')
  console.log('    2. 等出现更新提示')
  console.log('    3. 点它，看进度填满，再点重启')
  console.log(`    4. 重启后确认版本号已经是 ${target}`)
  console.log('')
}

function printHelp(): void {
  console.log(
    [
      '用法：bun release [patch|minor|major|版本号] [--yes] [--draft]',
      '',
      '本机发布：构建、上传、验通道全在本地完成，不经过 GitHub Actions。',
      '  --yes    跳过所有确认',
      '  --draft  建草稿而不是正式发布（人工验收后再转正）',
    ].join('\n'),
  )
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      yes: { type: 'boolean', short: 'y' },
      draft: { type: 'boolean' },
    },
  })
  if (values.help) {
    printHelp()
    return
  }
  if (positionals.length > 1) {
    throw new Abort('最多只能指定一个版本参数')
  }

  console.log('\nPoietica 发布流程 · 本地构建 + gh 发布\n')

  const yes = values.yes === true
  const draft = values.draft === true
  const { branch, current } = await preflight()
  const { target, tag } = await pickVersion(current, positionals[0], yes)

  await gate()

  try {
    applyVersion(target)
    await buildAndStage(target, tag, current)
    await publish({ branch, tag, yes, draft })
  } finally {
    restoreVersionFiles()
  }

  printHandover(target, tag, draft)
}

main().catch((error: unknown) => {
  console.error('')
  console.error(error instanceof Abort ? error.message : String(error))
  process.exitCode = 1
})
