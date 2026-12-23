import { colorScheme, type Tokens, token } from 'nsh'

type ColorKey = keyof Pick<
  Tokens,
  | 'background'
  | 'cp-timeline-body-ink'
  | 'cp-ink-muted'
  | 'cp-ink-subtle'
  | 'cp-timeline-output-surface'
  | 'card'
  | 'sunken'
  | 'cp-edge'
  | 'input-border'
  | 'cp-hover'
  | 'cp-accent'
  | 'cp-accent-foreground'
  | 'cp-timeline-link-ink'
  | 'ring'
  | 'success'
  | 'warning'
  | 'destructive'
  | 'info'
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'chart-4'
  | 'chart-5'
  | 'chart-6'
  | 'font-sans'
  | 'font-mono'
  | 'prose-size'
  | 'radius-md'
  | 'radius-lg'
  | 'radius-xl'
>

const COLORS: Readonly<Record<string, ColorKey>> = {
  '--color-background': 'background',
  '--color-text': 'cp-timeline-body-ink',
  '--color-text-muted': 'cp-ink-muted',
  '--color-text-subtle': 'cp-ink-subtle',
  '--color-surface': 'cp-timeline-output-surface',
  '--color-surface-raised': 'card',
  '--color-surface-sunken': 'sunken',
  '--color-border': 'cp-edge',
  '--color-border-strong': 'input-border',
  '--color-hover': 'cp-hover',
  '--color-accent': 'cp-accent',
  '--color-accent-text': 'cp-accent-foreground',
  '--color-link': 'cp-timeline-link-ink',
  '--color-focus': 'ring',
  '--color-success': 'success',
  '--color-warning': 'warning',
  '--color-danger': 'destructive',
  '--color-info': 'info',
  '--color-chart-1': 'chart-1',
  '--color-chart-2': 'chart-2',
  '--color-chart-3': 'chart-3',
  '--color-chart-4': 'chart-4',
  '--color-chart-5': 'chart-5',
  '--color-chart-6': 'chart-6',
  '--font-sans': 'font-sans',
  '--font-mono': 'font-mono',
  '--text-base': 'prose-size',
  '--radius-sm': 'radius-md',
  '--radius': 'radius-lg',
  '--radius-lg': 'radius-xl',
}

const SHADOWS: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>> = {
  light: {
    '--shadow-sm': '0 1px 2px rgb(0 0 0 / 8%)',
    '--shadow': '0 4px 12px rgb(0 0 0 / 12%)',
  },
  dark: {
    '--shadow-sm': '0 1px 2px rgb(0 0 0 / 24%)',
    '--shadow': '0 4px 12px rgb(0 0 0 / 32%)',
  },
}

function safeValue(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === '' || /[<>{};]/.test(trimmed)) return null
  return trimmed
}

export function themeNow(): 'dark' | 'light' {
  return colorScheme() === 'dark' ? 'dark' : 'light'
}

export function tokensCss(): string {
  const declarations: string[] = []
  for (const [name, key] of Object.entries(COLORS)) {
    const raw = token(key)
    if (typeof raw !== 'string') continue
    const value = safeValue(raw)
    if (value !== null) declarations.push(`${name}:${value}`)
  }
  for (const [name, value] of Object.entries(SHADOWS[themeNow()])) {
    declarations.push(`${name}:${value}`)
  }
  return `:root{${declarations.join(';')}}`
}
