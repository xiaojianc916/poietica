import type { TextStyle } from 'nsh'
import { Icon as NshIcon } from 'nsh-icon'
import { ICONS, type IconName } from './icons'

/*
 * 图标：nsh-icon 的 Lucide 字形（TSX <Icon>），按名字从 nsh-icon-lucide 的常量表取。
 * 颜色由文字色继承（style.color）—— 和原 DOM 版的 lucide-react 同一套 Lucide 名字。
 * 默认 16pt，符合设计系统唯一图标档。
 */

export type { IconName }

function tintStyle(color: string): TextStyle {
  return { color }
}

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return <NshIcon icon={ICONS[props.name]} size={props.size} style={tintStyle(props.color)} />
}
