export function normalizeUrl(raw: string): string {
  const text = raw.trim()
  if (text === '') return ''
  if (text.includes('://') || text.toLowerCase().startsWith('about:')) return text
  return `${usesHttp(text) ? 'http' : 'https'}://${text}`
}

function usesHttp(text: string): boolean {
  let host: string
  let port: string
  try {
    const parsed = new URL(`http://${text}`)
    host = parsed.hostname.toLowerCase().replace(/\.$/u, '')
    port = parsed.port
  } catch {
    return false
  }
  if (host === '') return false
  if (port !== '' && port !== '443') return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/u.test(host) || host.includes(':')) return true
  return !host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost')
}
