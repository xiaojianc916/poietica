import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import type { Database } from './database'

const BACKUP_PREFIX = 'poietica-'
const BACKUP_SUFFIX = '.pre-migrate.db'

export interface BackupOptions {
  readonly dir: string
  readonly label: string
  readonly keep: number
  readonly now?: () => number
}

export function backupDatabase(db: Database, opts: BackupOptions): string {
  mkdirSync(opts.dir, { recursive: true })
  const stamp = new Date((opts.now ?? Date.now)()).toISOString().replace(/[:.]/g, '-')
  const safeLabel = opts.label.replace(/[^0-9A-Za-z._-]/g, '_')
  const file = path.join(opts.dir, `${BACKUP_PREFIX}${stamp}-${safeLabel}${BACKUP_SUFFIX}`)
  db.raw.query('VACUUM INTO ?').run(file)
  pruneBackups(opts.dir, opts.keep)
  return file
}

export function discardBackup(file: string): void {
  rmSync(file, { force: true })
}

export function listBackups(dir: string): readonly string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((n) => n.startsWith(BACKUP_PREFIX) && n.endsWith(BACKUP_SUFFIX))
    .sort()
    .map((n) => path.join(dir, n))
}

function pruneBackups(dir: string, keep: number): void {
  const all = listBackups(dir)
  for (const file of all.slice(0, Math.max(0, all.length - Math.max(1, keep)))) {
    rmSync(file, { force: true })
  }
}
