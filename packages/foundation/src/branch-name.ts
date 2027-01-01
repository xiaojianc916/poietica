export const LOCAL_REF_PREFIX = 'refs/heads/'
export const REMOTE_REF_PREFIX = 'refs/remotes/'
export const WORKTREE_DIRECTORY = '.agents/worktrees'
export const WORKTREE_NAME_PREFIX = 'poietica-'

export type BranchNameProblem =
  | 'empty'
  | 'space'
  | 'character'
  | 'leading-dash'
  | 'leading-slash'
  | 'trailing-slash'
  | 'double-slash'
  | 'double-dot'
  | 'trailing-dot'
  | 'at'
  | 'at-brace'
  | 'dot-segment'
  | 'lock-segment'

const FORBIDDEN_BRANCH_CHARACTERS = /[~^:?*[\\]/

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function branchNameProblem(name: string): BranchNameProblem | null {
  if (name.length === 0) return 'empty'
  if (/\s/.test(name)) return 'space'
  if (hasControlCharacter(name) || FORBIDDEN_BRANCH_CHARACTERS.test(name)) return 'character'
  if (name.startsWith('-')) return 'leading-dash'
  if (name.startsWith('/')) return 'leading-slash'
  if (name.endsWith('/')) return 'trailing-slash'
  if (name.includes('//')) return 'double-slash'
  if (name.includes('..')) return 'double-dot'
  if (name.endsWith('.')) return 'trailing-dot'
  if (name === '@') return 'at'
  if (name.includes('@{')) return 'at-brace'
  const segments = name.split('/')
  if (segments.some((segment) => segment.startsWith('.'))) return 'dot-segment'
  if (segments.some((segment) => segment.endsWith('.lock'))) return 'lock-segment'
  return null
}

export function branchLabel(ref: string): string {
  const prefix = [LOCAL_REF_PREFIX, REMOTE_REF_PREFIX].find(
    (candidate) => ref.startsWith(candidate) && ref.length > candidate.length,
  )
  return prefix === undefined ? ref : ref.slice(prefix.length)
}

export function isRemoteRef(ref: string | null): boolean {
  return ref?.startsWith(REMOTE_REF_PREFIX) === true && ref.length > REMOTE_REF_PREFIX.length
}

export function localRefOf(branch: string): string {
  return `${LOCAL_REF_PREFIX}${branch}`
}
