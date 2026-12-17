import { colorScheme, pixelRatio, type Tokens, token } from 'nsh'
import { TOKEN_DARK_ALL, TOKEN_LIGHT_ALL } from './tokens.generated'

export type ThemeToken = keyof Tokens
export type ShadowToken = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export function color(name: ThemeToken): string {
  return token(name) as string
}

export function css(name: ThemeToken): string {
  return token(name) as string
}

export function points(name: ThemeToken): number {
  return token(name) as number
}

export function raw(name: keyof typeof TOKEN_LIGHT_ALL): string {
  const table = colorScheme() === 'dark' ? TOKEN_DARK_ALL : TOKEN_LIGHT_ALL
  return table[name]
}

export function shadow(name: ShadowToken): string {
  const table = colorScheme() === 'dark' ? TOKEN_DARK_ALL : TOKEN_LIGHT_ALL
  return table[`shadow-${name}`]
}

export function hairline(): number {
  return 1 / pixelRatio()
}
