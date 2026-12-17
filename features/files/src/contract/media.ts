const IMAGE_MIME: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
}

export function imageMimeOf(name: string): string | null {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? null : (IMAGE_MIME[base.slice(dot + 1).toLowerCase()] ?? null)
}

export function workspaceFileUrl(workspaceId: string, path: string, mtimeMs: number): string {
  const segments = [workspaceId, ...path.split('/')].map((segment) => encodeURIComponent(segment))
  return `poietica-asset://workspace-file/${segments.join('/')}?v=${String(Math.trunc(mtimeMs))}`
}
