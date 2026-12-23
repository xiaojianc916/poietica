export type LinkTarget =
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'anchor' }
  | { readonly kind: 'ignore' }

const EXTERNAL_SCHEME = /^(?:https?|mailto):/iu
const SCHEME = /^[a-z][a-z0-9+.-]*:/iu
const WINDOWS_DRIVE = /^[a-z]:[\\/]/iu
const LINE_SUFFIX = /^(.*?):(\d+)(?::\d+)?$/u

function normalizedPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+/gu, '/')
}

function relativeToRoot(path: string, root: string): string | null {
  if (root === '') return null
  const target = normalizedPath(path).replace(/\/+$/u, '')
  const base = normalizedPath(root).replace(/\/+$/u, '')
  const caseInsensitive = WINDOWS_DRIVE.test(base)
  const left = caseInsensitive ? target.toLowerCase() : target
  const right = caseInsensitive ? base.toLowerCase() : base
  if (!left.startsWith(`${right}/`)) return null
  return target.slice(base.length + 1)
}

function fileUrlPath(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'file:') return null
    const decoded = decodeURIComponent(parsed.pathname)
    if (/^\/[a-z]:\//iu.test(decoded)) return decoded.slice(1)
    return decoded
  } catch {
    return null
  }
}

function stripLineSuffix(path: string): string {
  const found = LINE_SUFFIX.exec(path)
  return found?.[1] ?? path
}

function fileTarget(path: string, root: string | null): LinkTarget {
  const relative = relativeToRoot(path, root ?? '')
  return relative === null ? { kind: 'ignore' } : { kind: 'file', path: relative }
}

function schemeTarget(text: string, root: string | null): LinkTarget | null {
  if (EXTERNAL_SCHEME.test(text)) return { kind: 'external', url: text }
  if (text.startsWith('//')) return { kind: 'ignore' }
  if (/^file:/iu.test(text)) {
    const path = fileUrlPath(text)
    return path === null ? { kind: 'ignore' } : fileTarget(path, root)
  }
  if (SCHEME.test(text) && !WINDOWS_DRIVE.test(text)) return { kind: 'ignore' }
  return null
}

function pathTarget(text: string, root: string | null): LinkTarget {
  const path = stripLineSuffix(normalizedPath(text))
  if (path === '') return { kind: 'ignore' }
  if (path.startsWith('/') || WINDOWS_DRIVE.test(path)) return fileTarget(path, root)
  return { kind: 'file', path: path.replace(/^\.\//u, '') }
}

export function linkTargetOf(raw: string, workspaceRoot: string | null): LinkTarget {
  const text = raw.trim()
  if (text === '') return { kind: 'ignore' }
  if (text.startsWith('#')) return { kind: 'anchor' }
  return schemeTarget(text, workspaceRoot) ?? pathTarget(text, workspaceRoot)
}
