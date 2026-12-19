import path from 'node:path'

const CANONICAL_OMP_ROOTS = /^@oh-my-pi\/(?:pi-ai|pi-coding-agent|pi-tui)$/

let installed = false
let resolving = false

// Bun 1.5 起运行时 Bun.plugin 的 onResolve 会拦截裸包名；omp 19.1.1 的 legacy shim 会把
// @oh-my-pi/pi-tui 等根入口重定向到 shim 自身，形成自引用导出失败。这里在它之前登记原生解析。
function installOmpCanonicalResolvePlugin(): void {
  if (installed) return
  installed = true
  Bun.plugin({
    name: 'poietica:omp-canonical-resolve',
    setup(build) {
      build.onResolve({ filter: CANONICAL_OMP_ROOTS }, (args) => {
        if (resolving) return undefined
        resolving = true
        try {
          const from = args.importer.length === 0 ? process.cwd() : path.dirname(args.importer)
          return { path: Bun.resolveSync(args.path, from) }
        } catch {
          return undefined
        } finally {
          resolving = false
        }
      })
    },
  })
}

installOmpCanonicalResolvePlugin()
