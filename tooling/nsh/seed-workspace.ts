import path from 'node:path'

const CORE_BUN = path.resolve(import.meta.dir, '../../apps/core/dist/bun.exe')
const CORE_JS = path.resolve(import.meta.dir, '../../apps/core/dist/core.js')
const DATA_ROOT = path.join(process.env.APPDATA ?? '', 'Poietica')
const WORKSPACE = path.resolve(Bun.argv[2] ?? path.join(import.meta.dir, '../..'))

interface Frame {
  readonly method?: string
  readonly id?: unknown
  readonly params?: unknown
}

const child = Bun.spawn(
  ['cmd.exe', '/d', '/c', 'call', CORE_BUN, CORE_JS, 'serve', '--data-root', DATA_ROOT, '--log-level', 'info'],
  { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' },
)

const decoder = new TextDecoder()
let buffer = ''
let added = false
let answer: unknown

function write(value: unknown): void {
  child.stdin.write(`${JSON.stringify(value)}\n`)
  child.stdin.flush()
}

for await (const chunk of child.stdout) {
  buffer += decoder.decode(chunk as Uint8Array)
  for (let index = buffer.indexOf('\n'); index !== -1; index = buffer.indexOf('\n')) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line !== '') handle(line)
  }
  if (answer !== undefined) break
}

child.kill()

if (answer === undefined) {
  console.error('Core 没有应答 workspaces.add')
  process.exit(1)
}
console.log('工作区已就绪', answer)

function handle(line: string): void {
  const frameText = line.charCodeAt(0) === 0x1e ? line.slice(1) : line
  const separator = frameText.indexOf('\u001f')
  const envelope = JSON.parse(separator === -1 ? frameText : frameText.slice(0, separator)) as Frame
  if (envelope.method === 'secrets.lease') {
    write({ jsonrpc: '2.0', id: envelope.id, result: { entries: {} } })
    return
  }
  if (envelope.method === 'core.ready' && !added) {
    added = true
    write({ jsonrpc: '2.0', id: 1, method: 'workspaces.add', params: { path: WORKSPACE } })
    return
  }
  if (envelope.method === undefined && envelope.id !== undefined) {
    answer = separator === -1 ? envelope : JSON.parse(frameText.slice(separator + 1))
  }
}
