import { colorScheme, type Tokens, token } from 'nsh'
import { TOKEN_DARK_ALL, TOKEN_LIGHT_ALL } from './tokens.generated'

/*
 * 设计令牌读取：名字就是 nsh.json 里 theme 的键（与原 CSS 令牌一一对应）。
 * 颜色随外观自动切换；数字返回点值。组件不写硬编码色值。
 */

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

/* 阴影不是 nsh theme 的值类型，按外观从生成物里取（两份 CSS 令牌的唯一产地）。 */
export function shadow(name: ShadowToken): string {
  const table = colorScheme() === 'dark' ? TOKEN_DARK_ALL : TOKEN_LIGHT_ALL
  return table[`shadow-${name}`]
}
