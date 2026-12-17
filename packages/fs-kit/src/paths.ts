import path from 'node:path'

const norm = (p: string): string => path.resolve(p).toLowerCase()

export function isInside(parent: string, child: string, o: { orEqual?: boolean } = {}): boolean {
  const rel = path.relative(norm(parent), norm(child))
  if (rel === '') return o.orEqual === true
  const escapes = rel === '..' || rel.startsWith(`..${path.sep}`)
  return !escapes && !path.isAbsolute(rel)
}
