import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { isInside } from '@poietica/storage/files'
import { filesErrors } from '../../contract/files/errors'

export interface ResolvedPath {
  readonly absolute: string
  readonly relative: string
}

export interface RealPath extends ResolvedPath {
  readonly real: string
}

export function toRelative(root: string, absolute: string): string {
  return path.relative(root, absolute).split(path.sep).join('/')
}

function outside(input: string): AppError {
  return new AppError(filesErrors.outside_workspace, `不在工作区内：${input}`, { path: input })
}

export function resolveLexical(root: string, input: string): ResolvedPath {
  const trimmed = input.trim()
  const absolute = path.resolve(root, trimmed === '' ? '.' : trimmed)
  if (!isInside(root, absolute, { orEqual: true })) {
    throw outside(input)
  }
  return { absolute, relative: toRelative(root, absolute) }
}

export function fsFailure(cause: unknown, input: string): unknown {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause ? String(cause.code) : ''
  if (code === 'ENOENT') return new AppError(filesErrors.not_found, `文件不存在：${input}`, { path: input })
  if (code === 'ENOTDIR') return new AppError(filesErrors.not_a_directory, `不是目录：${input}`, { path: input })
  if (code === 'EISDIR') return new AppError(filesErrors.is_directory, `是目录：${input}`, { path: input })
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') {
    return new AppError(filesErrors.unreadable, `无法读取：${input}`, { path: input, cause: code })
  }
  return cause
}

export async function resolveReal(root: string, input: string): Promise<RealPath> {
  const lexical = resolveLexical(root, input)
  const [realRoot, real] = await Promise.all([
    realpath(root),
    realpath(lexical.absolute).catch((cause: unknown) => {
      throw fsFailure(cause, input)
    }),
  ])
  if (!isInside(realRoot, real, { orEqual: true })) {
    throw outside(input)
  }
  return { ...lexical, real }
}
