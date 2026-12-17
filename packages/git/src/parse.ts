export type FileChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'untracked' | 'conflicted'

export interface PorcelainEntry {
  readonly kind: 'ordinary' | 'renamed' | 'unmerged' | 'untracked' | 'ignored'
  readonly index: string
  readonly worktree: string
  readonly path: string
  readonly oldPath: string | null
}

export interface PorcelainStatus {
  readonly oid: string | null
  readonly head: string | null
  readonly upstream: string | null
  readonly ahead: number
  readonly behind: number
  readonly entries: readonly PorcelainEntry[]
}

function afterFields(record: string, n: number): string {
  let at = 0
  for (let i = 0; i < n; i++) {
    at = record.indexOf(' ', at) + 1
    if (at === 0) return ''
  }
  return record.slice(at)
}

export function parsePorcelainV2(stdout: string): PorcelainStatus {
  const tokens = stdout.split('\0')
  const header: BranchHeader = { oid: null, head: null, upstream: null, ahead: 0, behind: 0 }
  const entries: PorcelainEntry[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t === '') continue
    if (t.startsWith('# ')) {
      readBranchLine(header, t.slice(2))
      continue
    }
    const entry = entryOf(t, tokens[i + 1])
    if (entry === null) continue
    if (entry.kind === 'renamed') i++
    entries.push(entry)
  }
  return { ...header, entries }
}

interface BranchHeader {
  oid: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
}

function readBranchLine(header: BranchHeader, line: string): void {
  const [key, ...rest] = line.split(' ')
  const value = rest.join(' ')
  if (key === 'branch.oid') header.oid = value === '(initial)' ? null : value
  else if (key === 'branch.head') header.head = value === '(detached)' ? null : value
  else if (key === 'branch.upstream') header.upstream = value
  else if (key === 'branch.ab') {
    const [a, b] = value.split(' ')
    header.ahead = Number(a?.slice(1) ?? 0) || 0
    header.behind = Number(b?.slice(1) ?? 0) || 0
  }
}

function entryOf(line: string, next: string | undefined): PorcelainEntry | null {
  const index = line[2]!
  const worktree = line[3]!
  switch (line[0]) {
    case '1':
      return { kind: 'ordinary', index, worktree, path: afterFields(line, 8), oldPath: null }
    case '2':
      return { kind: 'renamed', index, worktree, path: afterFields(line, 9), oldPath: next ?? '' }
    case 'u':
      return { kind: 'unmerged', index, worktree, path: afterFields(line, 10), oldPath: null }
    case '?':
      return { kind: 'untracked', index: '?', worktree: '?', path: line.slice(2), oldPath: null }
    case '!':
      return { kind: 'ignored', index: '!', worktree: '!', path: line.slice(2), oldPath: null }
    default:
      return null
  }
}

export interface ChangeEntry {
  readonly path: string
  readonly change: FileChangeKind
  readonly oldPath: string | null
}

export function changeKindOf(code: string): FileChangeKind {
  switch (code) {
    case 'A':
      return 'added'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    default:
      return 'modified'
  }
}

export function toChangeLists(entries: readonly PorcelainEntry[]): { staged: ChangeEntry[]; unstaged: ChangeEntry[] } {
  const staged: ChangeEntry[] = []
  const unstaged: ChangeEntry[] = []
  for (const e of entries) {
    if (e.kind === 'ordinary' || e.kind === 'renamed') {
      if (e.index !== '.') staged.push({ path: e.path, change: changeKindOf(e.index), oldPath: oldPathOf(e) })
      if (e.worktree !== '.') unstaged.push({ path: e.path, change: changeKindOf(e.worktree), oldPath: null })
      continue
    }
    const change = unstagedChangeOf(e)
    if (change !== null) unstaged.push({ path: e.path, change, oldPath: null })
  }
  return { staged, unstaged }
}

function oldPathOf(entry: PorcelainEntry): string | null {
  return entry.kind === 'renamed' ? entry.oldPath : null
}

function unstagedChangeOf(entry: PorcelainEntry): FileChangeKind | null {
  if (entry.kind === 'unmerged') return 'conflicted'
  if (entry.kind === 'untracked') return 'untracked'
  return null
}

export interface NumstatEntry {
  readonly path: string
  readonly oldPath: string | null
  readonly additions: number | null
  readonly deletions: number | null
  readonly binary: boolean
}

export function parseNumstat(stdout: string): NumstatEntry[] {
  const tokens = stdout.split('\0')
  const out: NumstatEntry[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t === '') continue
    const [add, del, path] = t.split('\t') as [string, string, string | undefined]
    const binary = add === '-' && del === '-'
    const additions = binary ? null : Number(add)
    const deletions = binary ? null : Number(del)
    if (path === undefined || path === '') {
      const oldPath = tokens[i + 1] ?? ''
      const newPath = tokens[i + 2] ?? ''
      i += 2
      out.push({ path: newPath, oldPath, additions, deletions, binary })
    } else {
      out.push({ path, oldPath: null, additions, deletions, binary })
    }
  }
  return out
}

export interface NameStatusEntry {
  readonly status: string
  readonly path: string
  readonly oldPath: string | null
  readonly score: number | null
}

export function parseNameStatus(stdout: string): NameStatusEntry[] {
  const tokens = stdout.split('\0')
  const out: NameStatusEntry[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t === '') continue
    const status = t[0]!
    if (status === 'R' || status === 'C') {
      out.push({ status, oldPath: tokens[i + 1] ?? '', path: tokens[i + 2] ?? '', score: Number(t.slice(1)) || 0 })
      i += 2
    } else {
      out.push({ status, path: tokens[i + 1] ?? '', oldPath: null, score: null })
      i += 1
    }
  }
  return out
}

export const BRANCH_FORMAT = '%(refname:short)%00%(upstream:short)%00%(committerdate:unix)%00%(HEAD)'

export interface BranchEntry {
  readonly name: string
  readonly upstream: string | null
  readonly lastCommitAt: number | null
  readonly isCurrent: boolean
}

export function parseForEachRef(stdout: string): BranchEntry[] {
  return stdout
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const [name = '', upstream = '', date = '', head = ''] = line.split('\0')
      const seconds = Number(date)
      return {
        name,
        upstream: upstream === '' ? null : upstream,
        lastCommitAt: date !== '' && Number.isFinite(seconds) ? seconds * 1000 : null,
        isCurrent: head === '*',
      }
    })
}

export function parseNulList(stdout: string): string[] {
  return stdout.split('\0').filter((s) => s.length > 0)
}
