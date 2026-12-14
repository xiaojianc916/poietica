import { Image, pixelRatio } from 'nsh'
import { BRAND_MARKS, type BrandMarkName } from './brand-marks.generated'

/*
 * 商标标记（GitHub 那枚）：与 `Icon` 同一套栅格化资产，区别只在语义 —— 图标是描边字形、可替换，
 * 标记是商标持有者的实心图形、不可重绘（DOM 版 `mark/local-glyphs.tsx` 用 `Mark` 后缀分这两类，
 * 这里沿用同一个后缀）。
 *
 * 形状的唯一产地仍是 `mark/local-glyphs.tsx`：本文件的位图由 `tooling/nsh/brand-marks.ts` 从那里
 * 读出来再栅格化，不存在第二份手写的 path。
 *
 * 用 16 视口那一版而不是 simple-icons 的 24 视口版：16px 这一档是 GitHub 专门绘制的，内边距与拐点
 * 按这个尺寸调过；24 视口版铺满画布，放进 16px 盒子里会比旁边的描边字形明显重一档。
 */

export type { BrandMarkName }

function sourceOf(variants: (typeof BRAND_MARKS)[BrandMarkName]): string {
  const ratio = pixelRatio()
  if (ratio >= 1.75) return variants.x2
  if (ratio >= 1.25) return variants.x15
  return variants.base
}

export function BrandMark(props: { name: BrandMarkName; color: string; size?: number }) {
  return (
    <Image
      src={sourceOf(BRAND_MARKS[props.name])}
      style={{ width: props.size ?? 16, height: props.size ?? 16, tintColor: props.color }}
    />
  )
}
