import { Image, pixelRatio } from 'nsh'
import { BRAND_MARKS, type BrandMarkName } from './brand-marks.generated'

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
