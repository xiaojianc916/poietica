import path from 'node:path'

export function pathKey(p: string): string {
  let r = path.resolve(p)
  if (r.length > 3 && (r.endsWith('\\') || r.endsWith('/'))) r = r.slice(0, -1)
  return r.toLowerCase()
}
