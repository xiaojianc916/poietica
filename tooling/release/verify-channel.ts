#!/usr/bin/env bun
/**
 * 按客户端真正会去访问的那条地址，验证刚发布的版本已经出现在更新通道上：
 * nsh/updater（updater.github）拉的是仓库 latest release 上的 latest.json，就查那一个地址与它
 * 指向的 Windows 归档，验的是「用户机器上会发生的事」。
 *
 * 用法：bun run verify:channel <tag>
 */

import process from 'node:process'

import { installerName, type UpdaterManifest, WINDOWS_PLATFORM } from './manifest'
import { REPO_BASE } from './version'

const ATTEMPTS = 18
const RETRY_MS = 5_000
const APP_ID = 'com.poietica.Poietica'
const APP_NAME = 'Poietica'

/**
 * 本仓的 bun preset 不带 DOM lib，全局 `Response` 成员是残缺的（没有 ok / status / text）；
 * 按结构声明我们要用的那几格（与 features/python/src/core/index.ts 同一个理由）。
 */
type HttpResponse = {
  readonly ok: boolean
  readonly status: number
  text(): Promise<string>
}

/** nsh 的 latest.json：应用 id、版本、各平台归档与 OTA 签名包。 */
export type Manifest = UpdaterManifest

export function channelFault(manifest: Manifest, tag: string): string | null {
  const version = tag.replace(/^v/, '')
  if (manifest.version !== version) {
    return `the published manifest is ${manifest.version}, expected ${version}`
  }
  if (manifest.id !== APP_ID) {
    return `the published manifest is for ${manifest.id}, expected ${APP_ID}`
  }
  const entry = manifest.platforms?.[WINDOWS_PLATFORM]
  if (!entry?.url || !entry.sha256 || !Number.isInteger(entry.size) || (entry.size ?? 0) <= 0) {
    return `the published manifest has no complete ${WINDOWS_PLATFORM} archive entry`
  }
  if (!entry.url.includes(`/releases/download/${tag}/`)) {
    return `the published archive does not point at ${tag}: ${entry.url}`
  }
  if (!entry.url.endsWith('.zip')) {
    return `the published archive is not a Windows zip: ${entry.url}`
  }
  const pkg = manifest.package
  if (
    !pkg?.url ||
    !pkg.sha256 ||
    !Number.isInteger(pkg.size) ||
    (pkg.size ?? 0) <= 0 ||
    typeof pkg.minRuntime !== 'string' ||
    pkg.minRuntime === ''
  ) {
    return 'the published manifest has no complete OTA package entry'
  }
  if (pkg.version !== version) {
    return `the published package version is ${pkg.version}, expected ${version}`
  }
  if (!pkg.url.includes(`/releases/download/${tag}/`)) {
    return `the published package does not point at ${tag}: ${pkg.url}`
  }
  if (!pkg.url.endsWith('.nshpkg')) {
    return `the published package is not a .nshpkg: ${pkg.url}`
  }
  return null
}

/** 资产必须在那个地址上真实可取；HEAD 足够，不下字节。 */
async function requireAsset(url: string): Promise<void> {
  const response = (await fetch(url, {
    method: 'HEAD',
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
  })) as unknown as HttpResponse

  if (!response.ok) {
    throw new Error(`${url} 返回了 ${response.status}`)
  }
}

async function verify(endpoint: string, tag: string): Promise<Manifest> {
  let lastError: unknown
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = (await fetch(endpoint, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
      })) as unknown as HttpResponse
      if (!response.ok) {
        throw new Error(`${endpoint} 返回了 ${response.status}`)
      }
      const manifest = JSON.parse(await response.text()) as Manifest
      const fault = channelFault(manifest, tag)
      if (fault) {
        throw new Error(fault)
      }
      const url = manifest.platforms?.[WINDOWS_PLATFORM]?.url ?? ''
      const packageUrl = manifest.package?.url ?? ''
      const installerUrl = `${REPO_BASE}/releases/download/${tag}/${installerName(APP_NAME, tag.replace(/^v/, ''))}`
      await requireAsset(url)
      await requireAsset(packageUrl)
      await requireAsset(installerUrl)
      await requireAsset(`${endpoint.replace(/latest\.json$/, '')}latest.json.sig`)
      return manifest
    } catch (error) {
      lastError = error
      if (attempt < ATTEMPTS) {
        await Bun.sleep(RETRY_MS)
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function main(): Promise<void> {
  const tag = process.argv[2]
  if (!tag) {
    throw new Error('用法：bun run verify:channel <tag>')
  }
  /* nsh/updater 的 github 默认检查地址就是仓库 latest release 上的 latest.json。 */
  const endpoint = `${REPO_BASE}/releases/latest/download/latest.json`
  const manifest = await verify(endpoint, tag)
  const url = manifest.platforms?.[WINDOWS_PLATFORM]?.url ?? ''
  const pkg = manifest.package?.url ?? ''
  console.log(`更新通道正常：${manifest.version}（${url.split('/').at(-1) ?? url} + ${pkg.split('/').at(-1) ?? pkg}）`)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
