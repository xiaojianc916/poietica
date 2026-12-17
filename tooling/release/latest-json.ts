#!/usr/bin/env bun
/**
 * 用 nsh update-manifest 为刚打好的 Windows 更新归档生成 latest.json 与校验和清单。
 * nsh 负责写清单（客户端 updater 认的那份）；这里补它不做的两件事：校验清单确实指向刚打出来的
 * 归档（版本、平台、URL、sha256、体积），以及把整份发布目录逐文件算成 SHA256SUMS.txt。
 *
 *   bun run latest-json <archive> <outDir> <tag> [previousArchive]
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

import { REPO_BASE } from './version'

export const WINDOWS_PLATFORM = 'windows-x86_64'
const ROOT = path.resolve(import.meta.dir, '../..')
const NSH_SCRIPT = path.join(ROOT, 'tooling/nsh/nsh.ts')
const ENTRY_DIR = path.join(ROOT, 'apps/desktop')

export type UpdaterPlatform = {
  readonly url?: string
  readonly sha256?: string
  readonly size?: number
}

export type UpdaterManifest = {
  readonly id?: string
  readonly version?: string
  readonly platforms?: Readonly<Record<string, UpdaterPlatform>>
}

export function archiveName(appName: string, version: string): string {
  return `${appName}-${version}-${WINDOWS_PLATFORM}.zip`
}

/** 下载地址由仓库基址与 tag 拼出；manifestFault 与发布脚本共用同一条式子。 */
export function downloadUrl(base: string, tag: string, archive: string): string {
  return `${base}/releases/download/${tag}/${encodeURIComponent(archive)}`
}

export function manifestFault(
  manifest: UpdaterManifest | undefined,
  input: { readonly tag: string; readonly archive: string; readonly appId: string; readonly repoBase: string },
): string | null {
  if (!manifest) {
    return 'latest.json 缺失：nsh update-manifest 没有产出更新清单'
  }
  const version = input.tag.replace(/^v/, '')
  if (manifest.version !== version) {
    return `latest.json 的版本是 ${manifest.version}，不是 ${version}`
  }
  if (manifest.id !== input.appId) {
    return `latest.json 的应用 id 是 ${manifest.id}，不是 ${input.appId}`
  }
  const entry = manifest.platforms?.[WINDOWS_PLATFORM]
  if (!entry) {
    return `latest.json 缺少 ${WINDOWS_PLATFORM} 平台条目`
  }
  const expected = downloadUrl(input.repoBase, input.tag, input.archive)
  if (entry.url !== expected) {
    return `latest.json 指向 ${entry.url}，不是 ${expected}`
  }
  if (!entry.sha256 || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
    return 'latest.json 没有合法的 sha256：客户端无法校验下载来的归档'
  }
  if (!Number.isInteger(entry.size) || (entry.size ?? 0) <= 0) {
    return 'latest.json 没有合法的归档体积'
  }
  return null
}

interface DesktopConfig {
  readonly name?: string
  readonly id?: string
  readonly version?: string
}

async function desktopConfig(): Promise<Required<DesktopConfig>> {
  const parsed = JSON.parse(await readFile(path.join(ENTRY_DIR, 'nsh.json'), 'utf8')) as DesktopConfig
  if (!parsed.name || !parsed.id || !parsed.version) {
    throw new Error('apps/desktop/nsh.json 缺 name / id / version')
  }
  return { name: parsed.name, id: parsed.id, version: parsed.version }
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

async function main(): Promise<void> {
  const [archivePath, outDir, tag, previousArchive] = process.argv.slice(2)
  if (!archivePath || !outDir || !tag) {
    console.error('用法：bun run latest-json <archive> <outDir> <tag> [previousArchive]')
    process.exit(2)
  }
  const config = await desktopConfig()
  const version = tag.replace(/^v/, '')
  const expectedArchive = archiveName(config.name, version)
  if (path.basename(archivePath) !== expectedArchive) {
    fail(`归档名是 ${path.basename(archivePath)}，应为 ${expectedArchive}`)
  }
  if (!existsSync(archivePath)) fail(`找不到归档：${archivePath}`)

  const baseUrl = `${REPO_BASE}/releases/download/${tag}`
  const args = [
    NSH_SCRIPT,
    'update-manifest',
    archivePath,
    '--entry',
    ENTRY_DIR,
    '--base-url',
    baseUrl,
    '--out',
    outDir,
  ]
  if (previousArchive) args.push('--previous', previousArchive)
  const result = spawnSync(process.execPath, ['run', ...args], { cwd: ROOT, stdio: 'inherit' })
  if (result.status !== 0) {
    fail(`nsh update-manifest 失败（退出码 ${String(result.status ?? '未知')}）`)
  }

  const manifestPath = path.join(outDir, 'latest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as UpdaterManifest
  const fault = manifestFault(manifest, { tag, archive: expectedArchive, appId: config.id, repoBase: REPO_BASE })
  if (fault) fail(fault)

  const entry = manifest.platforms?.[WINDOWS_PLATFORM]
  const bytes = await readFile(archivePath)
  const sha256 = Bun.SHA256.hash(bytes, 'hex')
  const size = (await stat(archivePath)).size
  if (sha256 !== entry?.sha256 || size !== entry?.size) {
    fail(`${expectedArchive} 的 sha256 / 体积与 latest.json 不一致：清单不可信`)
  }

  const files = (await readdir(outDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name !== 'SHA256SUMS.txt')
    .map((entry) => entry.name)
    .sort()
  const lines: string[] = []
  for (const name of files) {
    const digest = Bun.SHA256.hash(await readFile(path.join(outDir, name)), 'hex')
    lines.push(`${digest}  ${name}`)
  }
  await writeFile(path.join(outDir, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, 'utf8')
  console.log(`latest.json -> ${downloadUrl(REPO_BASE, tag, expectedArchive)}`)
}

if (import.meta.main) {
  await main()
}
