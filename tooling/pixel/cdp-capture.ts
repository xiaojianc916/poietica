/*
 * M0 像素基线：用 CDP 截 Electron 渲染进程的图。
 *
 * 用法：
 *   bun run tooling/pixel/cdp-capture.ts --port 9333 --out .artifacts/pixel/electron-home.png
 *   [--width 1280 --height 800 --dpr 1.25] [--eval "document.title"]
 */

interface Target {
  readonly id: string
  readonly type: string
  readonly title: string
  readonly url: string
  readonly webSocketDebuggerUrl: string
}

interface Args {
  port: number
  out: string
  width: number
  height: number
  dpr: number
  eval?: string
  evalOut?: string
  evalFile?: string
  skipShot: boolean
}

function parseArgs(argv: readonly string[]): Args {
  const value = (name: string, fallback?: string): string => {
    const index = argv.indexOf(`--${name}`)
    const next = index === -1 ? undefined : argv[index + 1]
    if (next !== undefined) return next
    if (fallback !== undefined) return fallback
    throw new Error(`missing --${name}`)
  }
  return {
    port: Number(value('port', '9333')),
    out: value('out'),
    width: Number(value('width', '1280')),
    height: Number(value('height', '800')),
    dpr: Number(value('dpr', '1.25')),
    eval: argv.includes('--eval') ? value('eval') : undefined,
    evalOut: argv.includes('--evalOut') ? value('evalOut') : undefined,
    evalFile: argv.includes('--evalFile') ? value('evalFile') : undefined,
    skipShot: argv.includes('--skipShot'),
  }
}

const args = parseArgs(Bun.argv.slice(2))
const targets = (await (await fetch(`http://127.0.0.1:${args.port}/json`)).json()) as Target[]
const page = targets.find((target) => target.type === 'page')
if (!page) throw new Error('no page target')

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise<void>((resolve, reject) => {
  socket.addEventListener('open', () => resolve(), { once: true })
  socket.addEventListener('error', () => reject(new Error('websocket error')), { once: true })
})

let nextId = 1
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

socket.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data)) as {
    id?: number
    result?: unknown
    error?: { message?: string }
  }
  if (message.id === undefined) return
  const waiter = pending.get(message.id)
  if (!waiter) return
  pending.delete(message.id)
  if (message.error) waiter.reject(new Error(message.error.message ?? 'cdp error'))
  else waiter.resolve(message.result)
})

function call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  const id = nextId++
  socket.send(JSON.stringify({ id, method, params }))
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
  })
}

await call('Page.enable')
await call('Runtime.enable')

/*
 * 基线窗口必须真的在屏幕上：最小化时 Chromium 的 :hover 会停在上一次指针的位置，
 * 截出来的按钮状态与 nsh 对不上。Browser 域在 Electron 里可能没有，失败就继续。
 */
try {
  const { windowId } = await call<{ windowId: number }>('Browser.getWindowForTarget', { targetId: page.id })
  await call('Browser.setWindowBounds', {
    windowId,
    bounds: { left: 0, top: 0, width: args.width, height: args.height, windowState: 'normal' },
  })
  await Bun.sleep(300)
} catch (error) {
  console.error(`window restore skipped: ${String(error)}`)
}

await call('Emulation.setDeviceMetricsOverride', {
  width: args.width,
  height: args.height,
  deviceScaleFactor: args.dpr,
  mobile: false,
})
await Bun.sleep(500)

const expression = args.evalFile ? await Bun.file(args.evalFile).text() : args.eval
if (expression) {
  const result = await call<{ result: { value?: unknown } }>('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })
  const value = result.result.value
  if (args.evalOut) await Bun.write(args.evalOut, String(value ?? ''))
  else console.log(JSON.stringify(value))
}

const shot = args.skipShot
  ? null
  : await call<{ data: string }>('Page.captureScreenshot', { format: 'png', fromSurface: true })
if (shot) {
  await Bun.write(args.out, Buffer.from(shot.data, 'base64'))
  console.log(`saved ${args.out}`)
}
socket.close()
