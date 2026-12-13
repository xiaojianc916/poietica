import { Image } from 'nsh'
import { ICONS, type IconName } from '../icons'

/*
 * 图标：Chromium 预栅格化的 Lucide 资产（16pt 基准 + @1.5x/@2x 变体）。
 * 颜色由 tintColor 跟随文字色；默认 16pt，符合设计系统唯一图标档。
 */

export type { IconName }

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return (
    <Image
      src={ICONS[props.name]}
      style={{ width: props.size ?? 16, height: props.size ?? 16, tintColor: props.color }}
    />
  )
}
