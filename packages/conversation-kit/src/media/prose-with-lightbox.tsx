import { Prose, type ProseImagePreview, type ProseProps } from '@poietica/design-system/prose'
import { useCallback, useState } from 'react'
import { ImageLightbox, type PreviewableImage } from './image-lightbox'

/* 对话正文的图片缩略图类：尺寸在 design-system 的 prose.css 里写一次，这里只负责把它挂上去。 */
const PREVIEW_CLASS = 'timeline-prose--image-preview'
const NO_IMAGES: readonly PreviewableImage[] = []

type PreviewState = {
  readonly images: readonly PreviewableImage[]
  readonly index: number
}

export type ProseWithLightboxProps = Omit<ProseProps, 'onImagePreview'>

/**
 * 会话正文 + 图片灯箱：正文里的 Markdown 图（show_image 的产出）点开就是全屏预览，
 * 一次打开同一段正文里的全部图，方向键在组内切换 —— 与附件缩略图走同一个 ImageLightbox。
 */
export function ProseWithLightbox({ className, ...props }: ProseWithLightboxProps) {
  const [preview, setPreview] = useState<PreviewState | null>(null)

  const open = useCallback<ProseImagePreview>((images, index) => {
    setPreview({ images, index })
  }, [])

  const change = useCallback((index: number | null) => {
    setPreview((current) => (current === null || index === null ? null : { ...current, index }))
  }, [])

  return (
    <>
      <Prose
        {...props}
        className={className === undefined ? PREVIEW_CLASS : `${PREVIEW_CLASS} ${className}`}
        onImagePreview={open}
      />
      <ImageLightbox images={preview?.images ?? NO_IMAGES} index={preview?.index ?? null} onIndexChange={change} />
    </>
  )
}
