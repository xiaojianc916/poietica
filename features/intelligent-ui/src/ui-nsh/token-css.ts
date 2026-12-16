import { raw, shadow } from '@poietica/design-system/nsh'
import { colorScheme } from 'nsh'

/*
 * 智能界面用的 CSS 变量：名字与 contract 的 INTELLIGENT_UI_TOKEN_NAMES 同源（bridge.ts 的 TOKEN_SOURCES），
 * 值从 nsh 设计令牌当前主题求值。widget 写 var(--color-accent) 等名字；换主题时重算一次。
 */

type RawKey = Parameters<typeof raw>[0]

const COLORS: Readonly<Record<string, RawKey>> = {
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
  '--font-sans': 'font-sans',
  '--font-mono': 'font-mono',
  '--text-base': 'prose-size',
  '--radius-sm': 'radius-md',
  '--radius': 'radius-lg',
  '--radius-lg': 'radius-xl',
}

const SHADOWS: Readonly<Record<string, Parameters<typeof shadow>[0]>> = {
  '--shadow-sm': 'sm',
  '--shadow': 'md',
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
    const value = safeValue(raw(key))
    if (value !== null) declarations.push(`${name}:${value}`)
  }
  for (const [name, key] of Object.entries(SHADOWS)) {
    const value = safeValue(shadow(key))
    if (value !== null) declarations.push(`${name}:${value}`)
  }
  return `:root{${declarations.join(';')}}`
}
