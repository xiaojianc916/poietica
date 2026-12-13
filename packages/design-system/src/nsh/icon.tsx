import { Image, pixelRatio } from 'nsh'
import { ICONS, type IconName, type IconVariants } from './icons'

/*
 * 图标：Chromium 预栅格化的 Lucide 资产（16pt 基准 + @1.5x/@2x 变体，data URI 内嵌）。
 * 颜色由 tintColor 跟随文字色；默认 16pt，符合设计系统唯一图标档。
 *
 * 变体按 pixelRatio 选：16 / 24 / 32 像素图各按目标点数渲染，避免被放大发虚。
 */

export type { IconName }

function sourceOf(variants: IconVariants): string {
  const ratio = pixelRatio()
  if (ratio >= 1.75) return variants.x2
  if (ratio >= 1.25) return variants.x15
  return variants.base
}

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return (
    <Image
      src={sourceOf(ICONS[props.name])}
      style={{ width: props.size ?? 16, height: props.size ?? 16, tintColor: props.color }}
    />
  )
}
