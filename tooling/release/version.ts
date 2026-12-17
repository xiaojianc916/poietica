import { readFileSync } from 'node:fs'

/* 仓库地址取自根 package.json 的 repository：发布脚本与客户端更新地址同源。 */
const ROOT_PACKAGE = 'package.json'

function repositoryBase(): string {
  const source = JSON.parse(readFileSync(new URL(`../../${ROOT_PACKAGE}`, import.meta.url), 'utf8')) as {
    repository?: string | { url?: string }
  }
  const url = typeof source.repository === 'string' ? source.repository : source.repository?.url
  const parsed = new URL((url ?? '').replace('git+', ''))
  const parts = parsed.pathname.split('/').filter(Boolean)
  const owner = parts[0]
  const rawRepo = parts[1]
  const repo = rawRepo?.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo
  if (parsed.hostname !== 'github.com' || owner === undefined || repo === undefined) {
    throw new Error(`${ROOT_PACKAGE}：repository 不是 GitHub 地址，更新地址无从确定`)
  }
  return `https://github.com/${owner}/${repo}`
}

export const REPO_BASE = repositoryBase()

export const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export type Bump = { readonly patch: string; readonly minor: string; readonly major: string }

function coreOf(version: string): readonly [bigint, bigint, bigint] {
  const match = SEMVER.exec(version)
  if (!match) throw new Error(`invalid semantic version: ${version}`)
  const [, major = '0', minor = '0', patch = '0'] = match
  return [BigInt(major), BigInt(minor), BigInt(patch)]
}

export function bumped(version: string): Bump {
  const [major, minor, patch] = coreOf(version)
  return {
    patch: `${major}.${minor}.${patch + 1n}`,
    minor: `${major}.${minor + 1n}.0`,
    major: `${major + 1n}.0.0`,
  }
}

/**
 * 语义化版本的先后交给 Bun 的官方实现（Bun.semver.order）。只在比较这一刻放宽：
 * 发布链认不认这个版本号仍由上面的 SEMVER 正则判（`v1.2.3`、`01.2.3` 会被 Bun 当合法收下，产品不接受）。
 */
export function compareVersions(left: string, right: string): number {
  return Bun.semver.order(left, right)
}

/**
 * 版本号的唯一来源是 `apps/desktop/package.json` 的 version；Host 与 Core 总是一起发布，
 * apps/core 与根 package.json 必须跟它一致（根包 private，但版本号留着不同样会误导）。
 * Core 另有一处派生落点：core-manifest.json（由 core:build 写、verify-dist 核对），不在这个列表里。
 */
export const VERSION_SOURCE = 'apps/desktop/package.json'

export const VERSION_FILES = [
  'package.json',
  'apps/desktop/package.json',
  'apps/desktop/nsh.json',
  'apps/core/package.json',
] as const

/** 构建号只写在 nsh.json；应用构建与签名包共用这个单调递增的计数器。 */
export const BUILD_SOURCE = 'apps/desktop/nsh.json'

/** 顶层 build 必须是正整数，发布链每次调用 version:set 都会加一。 */
export function buildOf(text: string): number | undefined {
  const match = /^ {2}"build":\s*(\d+)\s*,?\s*$/m.exec(text)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

export function nextBuildOf(text: string): number | undefined {
  const current = buildOf(text)
  return current === undefined ? undefined : current + 1
}

/**
 * 锁文件由包管理器重算、不手改（手写解析等于造第二个事实）。漏掉它的代价实测过：
 * legacy v0.4.3 的发布提交留下旧版 Cargo.lock，而签回与精确 add 只认 VERSION_FILES。
 */
export const LOCK_FILES = ['bun.lock'] as const

/** 重算某个锁文件的命令：交给它自己的包管理器写，我们只负责调用。 */
export const LOCK_COMMANDS: Record<(typeof LOCK_FILES)[number], readonly [string, ...string[]]> = {
  /* 只重写锁文件，不碰 node_modules，也不跑 prepare。 */
  'bun.lock': ['bun', 'install', '--lockfile-only'],
}

/** 读一份 package.json 的顶层 version（JSON 解析，不靠正则猜）。 */
export function packageVersion(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : undefined
  } catch {
    return undefined
  }
}
