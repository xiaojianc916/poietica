import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { REPO_BASE } from './version'

export const WINDOWS_PLATFORM = 'windows-x86_64'
export const ENTRY_DIR = 'apps/desktop'
export const RELEASE_KEYS = {
  root: 'keys/root.pub',
  rootSecret: 'keys/root.secret',
  releaseSecret: 'keys/release.secret',
  releaseCert: 'keys/release.cert',
  updateSecret: 'keys/update.secret',
  updatePublic: 'keys/update.pub',
} as const

export type UpdaterPlatformAsset = {
  readonly url?: string
  readonly sha256?: string
  readonly size?: number
}

export type UpdaterPackageAsset = UpdaterPlatformAsset & {
  readonly version?: string
  readonly build?: number
  readonly minRuntime?: string
}

export type UpdaterManifest = {
  readonly id?: string
  readonly version?: string
  readonly notes?: string | null
  readonly platforms?: Readonly<Record<string, UpdaterPlatformAsset>>
  readonly package?: UpdaterPackageAsset
}

export interface DesktopConfig {
  readonly name: string
  readonly id: string
  readonly version: string
  readonly build: number
}

export function archiveName(appName: string, version: string): string {
  return `${appName}-${version}-${WINDOWS_PLATFORM}.zip`
}

export function installerName(appName: string, version: string): string {
  return `${appName}-${version}-${WINDOWS_PLATFORM}-setup.exe`
}

export function packageFileName(appId: string, build: number): string {
  return `${appId}-${build}.nshpkg`
}

/** 下载地址由仓库基址与 tag 拼出；清单、发布脚本与通道校验共用。 */
export function downloadUrl(base: string, tag: string, file: string): string {
  return `${base}/releases/download/${tag}/${encodeURIComponent(file)}`
}

export function releaseBaseUrl(tag: string): string {
  return `${REPO_BASE}/releases/download/${tag}`
}

export async function readDesktopConfig(): Promise<DesktopConfig> {
  const parsed = JSON.parse(await readFile(path.join(ENTRY_DIR, 'nsh.json'), 'utf8')) as {
    name?: unknown
    id?: unknown
    version?: unknown
    build?: unknown
  }
  if (
    typeof parsed.name !== 'string' ||
    parsed.name === '' ||
    typeof parsed.id !== 'string' ||
    parsed.id === '' ||
    typeof parsed.version !== 'string' ||
    parsed.version === '' ||
    typeof parsed.build !== 'number' ||
    !Number.isSafeInteger(parsed.build) ||
    parsed.build < 1
  ) {
    throw new Error('apps/desktop/nsh.json 缺 name / id / version / build')
  }
  return { name: parsed.name, id: parsed.id, version: parsed.version, build: parsed.build }
}

function validAsset(asset: UpdaterPlatformAsset | undefined): boolean {
  return (
    asset !== undefined &&
    typeof asset.url === 'string' &&
    asset.url !== '' &&
    typeof asset.sha256 === 'string' &&
    /^[0-9a-f]{64}$/i.test(asset.sha256) &&
    Number.isSafeInteger(asset.size) &&
    (asset.size ?? 0) > 0
  )
}

export function manifestFault(
  manifest: UpdaterManifest | undefined,
  input: {
    readonly tag: string
    readonly archive: string
    readonly appId: string
    readonly repoBase: string
    readonly build: number
  },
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
  if (!validAsset(entry)) {
    return `latest.json 缺少完整的 ${WINDOWS_PLATFORM} 平台条目`
  }
  const expectedArchiveUrl = downloadUrl(input.repoBase, input.tag, input.archive)
  if (entry?.url !== expectedArchiveUrl) {
    return `latest.json 的归档指向 ${entry?.url}，不是 ${expectedArchiveUrl}`
  }

  const pkg = manifest.package
  if (!validAsset(pkg)) {
    return 'latest.json 缺少完整的 package 条目（OTA 签名包）'
  }
  if (pkg?.version !== version) {
    return `latest.json 的 package 版本是 ${pkg?.version}，不是 ${version}`
  }
  if (pkg?.build !== input.build) {
    return `latest.json 的 package 构建号是 ${pkg?.build}，不是 ${input.build}`
  }
  const expectedPackageUrl = downloadUrl(input.repoBase, input.tag, packageFileName(input.appId, input.build))
  if (pkg?.url !== expectedPackageUrl) {
    return `latest.json 的 package 指向 ${pkg?.url}，不是 ${expectedPackageUrl}`
  }
  if (typeof pkg?.minRuntime !== 'string' || pkg.minRuntime === '') {
    return 'latest.json 的 package 缺少 minRuntime'
  }
  return null
}
