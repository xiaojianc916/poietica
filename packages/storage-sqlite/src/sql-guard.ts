export function tablePrefix(moduleId: string): string {
  return moduleId.replace(/-/g, '_')
}

function normalize(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"([A-Za-z_][A-Za-z0-9_]*)"/g, '$1')
    .replace(/`([A-Za-z_][A-Za-z0-9_]*)`/g, '$1')
    .replace(/\[([A-Za-z_][A-Za-z0-9_]*)\]/g, '$1')
}

const ID = '([A-Za-z_][A-Za-z0-9_]*)'
const PATTERNS: readonly RegExp[] = [
  new RegExp(`\\bFROM\\s+${ID}`, 'gi'),
  new RegExp(`\\bJOIN\\s+${ID}`, 'gi'),
  new RegExp(`\\bINTO\\s+${ID}`, 'gi'),
  new RegExp(`\\bUPDATE\\s+(?:OR\\s+[A-Za-z]+\\s+)?${ID}`, 'gi'),
  new RegExp(
    `\\b(?:CREATE|DROP|ALTER)\\s+(?:UNIQUE\\s+|TEMP\\s+|TEMPORARY\\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\\s+(?:IF\\s+(?:NOT\\s+)?EXISTS\\s+)?${ID}`,
    'gi',
  ),
  new RegExp(`\\bON\\s+${ID}\\s*\\(`, 'gi'),
  new RegExp(`\\bREFERENCES\\s+${ID}`, 'gi'),
  new RegExp(`\\bRENAME\\s+TO\\s+${ID}`, 'gi'),
  new RegExp(`\\bWITH\\s+(?:RECURSIVE\\s+)?${ID}\\s+AS\\b`, 'gi'),
  new RegExp(`,\\s*${ID}\\s+AS\\s*\\(`, 'gi'),
]
const ALLOWED = new Set(['json_each', 'json_tree', 'conflict', 'set'])
const FORBIDDEN = /\b(ATTACH|DETACH|PRAGMA|VACUUM)\b/i

function referencedTables(sql: string): string[] {
  const text = normalize(sql)
  const out = new Set<string>()
  for (const p of PATTERNS) {
    p.lastIndex = 0
    for (let m = p.exec(text); m !== null; m = p.exec(text)) {
      const name = m[1]!.toLowerCase()
      if (!ALLOWED.has(name)) out.add(name)
    }
  }
  return [...out]
}

export function assertOwnTables(sql: string, prefix: string, moduleId: string): void {
  if (FORBIDDEN.test(normalize(sql)))
    throw new Error(`[storage] 模块 ${moduleId} 不允许执行 ATTACH/DETACH/PRAGMA/VACUUM：${sql.slice(0, 120)}`)
  const own = `${prefix.toLowerCase()}_`
  const bad = referencedTables(sql).filter((t) => !t.startsWith(own))
  if (bad.length > 0) throw new Error(`[storage] 模块 ${moduleId} 只能访问 ${own}* 表，SQL 引用了：${bad.join(', ')}`)
}
