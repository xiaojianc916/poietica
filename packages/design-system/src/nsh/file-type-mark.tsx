import { Image, pixelRatio } from 'nsh'
import { FILE_MARKS, type FileMarkName, type FileMarkVariants } from './file-marks.generated'

/*
 * 文件类型字形：照 packages/design-system/src/mark/file-type-mark.tsx 的映射表逐条搬过来。
 *
 * 原版把 SVG 交给 Vite 当静态资源；nsh 只打包应用目录内的文件，所以 SVG 由
 * tooling/nsh/file-marks.ts 预栅格化成 PNG data URI（三档 DPR，与 Icon 同一套选择规则）。
 *
 * 只搬「认得出」的那几条：整名 → 路径规则 → 后缀（先长后短）。认不出退回 document。
 */

const FALLBACK: FileMarkName = 'document'

const BY_NAME: Readonly<Record<string, FileMarkName>> = {
  '.editorconfig': 'editorconfig',
  '.gitattributes': 'git',
  '.gitconfig': 'git',
  '.gitignore': 'git',
  '.gitkeep': 'git',
  '.gitmodules': 'git',
  '.npmignore': 'npm',
  '.npmrc': 'npm',
  '.nvmrc': 'nodejs',
  'agents.md': 'agent',
  'angular.json': 'angular',
  'biome.json': 'biome',
  'biome.jsonc': 'biome',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'bunfig.toml': 'bun',
  'cargo.lock': 'lock',
  'cargo.toml': 'rust',
  'cmakelists.txt': 'cmake',
  codeowners: 'codeowners',
  'composer.json': 'php',
  'deno.json': 'deno',
  'deno.jsonc': 'deno',
  'deno.lock': 'deno',
  dockerfile: 'docker',
  'go.mod': 'go',
  'go.sum': 'go',
  makefile: 'makefile',
  'package-lock.json': 'nodejs',
  'package.json': 'nodejs',
  pipfile: 'python',
  'pipfile.lock': 'python',
  'pnpm-lock.yaml': 'lock',
  'poetry.lock': 'lock',
  'pyproject.toml': 'python',
  'requirements.txt': 'python',
  'setup.cfg': 'python',
  'setup.py': 'python',
  'tsconfig.json': 'tsconfig',
  'yarn.lock': 'lock',
}

interface PathRule {
  readonly mark: FileMarkName
  readonly names: readonly string[]
  readonly prefixes: readonly string[]
}

const PATH_RULES: readonly PathRule[] = [
  { mark: 'tsconfig', names: ['tsconfig'], prefixes: ['tsconfig.'] },
  { mark: 'tune', names: ['.env'], prefixes: ['.env.'] },
  { mark: 'readme', names: ['readme'], prefixes: ['readme.'] },
  { mark: 'license', names: ['license', 'licence'], prefixes: ['license.', 'licence.'] },
  { mark: 'changelog', names: ['changelog', 'changes'], prefixes: ['changelog.', 'changes.'] },
  {
    mark: 'contributing',
    names: ['contributing', 'conduct', 'code_of_conduct'],
    prefixes: ['contributing.', 'conduct.', 'code_of_conduct.'],
  },
  { mark: 'architecture', names: ['architecture'], prefixes: ['architecture.'] },
  { mark: 'vite', names: ['electron.vite.config.ts', 'electron.vite.config.js'], prefixes: ['vite.config.'] },
  { mark: 'vitest', names: [], prefixes: ['vitest.config.', 'vitest.workspace.'] },
  { mark: 'eslint', names: [], prefixes: ['eslint.config.', '.eslintrc'] },
  { mark: 'prettier', names: ['.prettierignore'], prefixes: ['prettier.config.', '.prettierrc'] },
  { mark: 'tailwindcss', names: [], prefixes: ['tailwind.config.'] },
  {
    mark: 'docker',
    names: ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'],
    prefixes: [],
  },
  { mark: 'nginx', names: ['nginx.conf'], prefixes: [] },
  { mark: 'gradle', names: ['gradle.properties'], prefixes: ['build.gradle', 'settings.gradle'] },
]

/* 后缀：先长后短（test.ts.snap 先命中 test.ts.snap，再退回 snap、ts）。 */
const BY_SUFFIX: Readonly<Record<string, FileMarkName>> = {
  'test.ts': 'test-ts',
  'test.cts': 'test-ts',
  'test.mts': 'test-ts',
  'spec.ts': 'test-ts',
  'spec.cts': 'test-ts',
  'spec.mts': 'test-ts',
  'test.tsx': 'test-jsx',
  'spec.tsx': 'test-jsx',
  'test.js': 'test-js',
  'test.cjs': 'test-js',
  'test.mjs': 'test-js',
  'spec.js': 'test-js',
  'spec.cjs': 'test-js',
  'spec.mjs': 'test-js',
  'test.ts.snap': 'test-ts',
  'ts.snap': 'test-ts',
  'test.tsx.snap': 'test-jsx',
  'tsx.snap': 'test-jsx',
  'test.js.snap': 'test-js',
  'js.snap': 'test-js',
  'd.ts': 'typescript-def',
  'd.cts': 'typescript-def',
  'd.mts': 'typescript-def',
  astro: 'astro',
  avif: 'image',
  bash: 'console',
  bat: 'console',
  bmp: 'image',
  bz2: 'zip',
  c: 'c',
  cc: 'cpp',
  cer: 'certificate',
  cfg: 'settings',
  cjs: 'javascript',
  cmd: 'console',
  cmake: 'cmake',
  conf: 'settings',
  config: 'settings',
  cpp: 'cpp',
  crt: 'certificate',
  cs: 'csharp',
  csproj: 'csharp',
  css: 'css',
  csv: 'table',
  cts: 'typescript',
  cxx: 'cpp',
  dart: 'dart',
  db: 'database',
  diff: 'diff',
  dll: 'dll',
  doc: 'word',
  docx: 'word',
  ejs: 'html',
  eml: 'email',
  env: 'tune',
  erb: 'ruby',
  exe: 'exe',
  fish: 'console',
  flac: 'audio',
  gif: 'image',
  gpg: 'key',
  gql: 'graphql',
  gradle: 'gradle',
  graphql: 'graphql',
  grit: 'command',
  gz: 'zip',
  h: 'c',
  hpp: 'cpp',
  htm: 'html',
  html: 'html',
  hxx: 'cpp',
  ico: 'image',
  ini: 'settings',
  java: 'java',
  jpeg: 'image',
  jpg: 'image',
  js: 'javascript',
  json: 'json',
  json5: 'json',
  jsonc: 'json',
  jsonl: 'json',
  jsx: 'react',
  key: 'key',
  kt: 'kotlin',
  kts: 'kotlin',
  less: 'less',
  lib: 'lib',
  lock: 'lock',
  log: 'log',
  lua: 'lua',
  m4a: 'audio',
  markdown: 'markdown',
  md: 'markdown',
  mdx: 'markdown',
  mjs: 'javascript',
  mk: 'makefile',
  mkv: 'video',
  mov: 'video',
  mp3: 'audio',
  mp4: 'video',
  mts: 'typescript',
  ndjson: 'json',
  nsh: 'command',
  nu: 'console',
  ogg: 'audio',
  otf: 'font',
  patch: 'diff',
  pcss: 'postcss',
  pdf: 'pdf',
  pem: 'key',
  pfx: 'certificate',
  php: 'php',
  png: 'image',
  ppt: 'powerpoint',
  pptx: 'powerpoint',
  prefs: 'settings',
  properties: 'settings',
  proto: 'proto',
  ps1: 'powershell',
  ps1xml: 'powershell',
  psc1: 'powershell',
  psd1: 'powershell',
  psm1: 'powershell',
  py: 'python',
  pyi: 'python',
  pyw: 'python',
  rar: 'zip',
  rb: 'ruby',
  rst: 'markdown',
  rs: 'rust',
  sass: 'sass',
  scss: 'sass',
  sh: 'console',
  sln: 'csharp',
  snap: 'test-js',
  sql: 'database',
  sqlite: 'database',
  sqlite3: 'database',
  styl: 'stylus',
  svelte: 'svelte',
  svg: 'svg',
  swift: 'swift',
  tar: 'zip',
  tf: 'terraform',
  tfvars: 'terraform',
  tif: 'image',
  tiff: 'image',
  toml: 'toml',
  ts: 'typescript',
  tsv: 'table',
  tsx: 'react_ts',
  ttf: 'font',
  txt: 'document',
  vue: 'vue',
  wasm: 'webassembly',
  wav: 'audio',
  webm: 'video',
  webmanifest: 'json',
  webp: 'image',
  woff: 'font',
  woff2: 'font',
  xls: 'table',
  xlsx: 'table',
  xml: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zip: 'zip',
  zsh: 'console',
}

function idOfPath(lower: string, base: string): FileMarkName | undefined {
  if (lower.includes('.github/workflows/') && /\.ya?ml$/u.test(base)) {
    return 'github-actions-workflow'
  }
  return PATH_RULES.find((rule) => rule.names.includes(base) || rule.prefixes.some((prefix) => base.startsWith(prefix)))
    ?.mark
}

/** 一个文件名或路径配哪一枚字形；认不出来就是通用文档。 */
export function fileMarkOf(name: string): FileMarkName {
  const lower = name.toLowerCase().replace(/\\/gu, '/')
  const base = lower.split('/').at(-1) ?? lower

  const named = BY_NAME[base]
  if (named !== undefined) return named

  const byPath = idOfPath(lower, base)
  if (byPath !== undefined) return byPath

  const parts = base.split('.')
  for (let at = 1; at < parts.length; at += 1) {
    const suffix = parts.slice(at).join('.')
    const mark = BY_SUFFIX[suffix]
    if (mark !== undefined) return mark
  }

  return FALLBACK
}

function sourceOf(variants: FileMarkVariants): string {
  const ratio = pixelRatio()
  if (ratio >= 1.75) return variants.x2
  if (ratio >= 1.25) return variants.x15
  return variants.base
}

/** 16pt 见方的类型字形（与 Icon 同一档；尺寸由调用方的容器给）。 */
export function FileTypeMark(props: { readonly name: string; readonly size?: number }) {
  return (
    <Image
      src={sourceOf(FILE_MARKS[fileMarkOf(props.name)])}
      style={{ width: props.size ?? 16, height: props.size ?? 16 }}
    />
  )
}
