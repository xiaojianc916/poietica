import { Icon } from '@poietica/design-system'
import { effect, Image, type JSX, reduceMotion, signal, Text, token, View } from 'nsh'
import { Button, Spinner } from 'nsh-ui'
import type { LightboxImage } from '../lightbox-model'
import type { ToolRowImage } from './model'

const MAX_WIDTH = 608
const MAX_HEIGHT = 360
const PLACEHOLDER_SIZE = { width: 240, height: 140 } as const
const FADE_MS = 140

interface BlockSize {
  readonly width: number
  readonly height: number
}

const EMPTY_IMAGE: ToolRowImage = {
  attachmentId: '',
  name: '图片',
  mime: 'image/png',
  src: null,
  pending: true,
}

export interface ShowImageBlockProps {
  readonly rowKey: string
  readonly image: () => ToolRowImage | undefined
  readonly onOpenImage: (images: readonly LightboxImage[], index: number) => void
}

function frameStyle(size: BlockSize) {
  return {
    width: size.width,
    height: size.height,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    overflow: 'hidden' as const,
    borderRadius: token('radius-md'),
    borderCurve: 'continuous' as const,
    outlineWidth: 1,
    outlineColor: token('divider-subtle'),
    outlineOffset: -1,
    backgroundColor: token('cp-timeline-output-surface'),
  }
}

function naturalOf(image: ToolRowImage, measured: BlockSize | null): BlockSize | null {
  if (image.width !== undefined && image.height !== undefined && image.width > 0 && image.height > 0) {
    return { width: image.width, height: image.height }
  }
  return measured
}

function boxOf(size: BlockSize | null, available: number): BlockSize | null {
  if (size === null) return null
  const limit = available > 0 ? Math.min(available, MAX_WIDTH) : MAX_WIDTH
  const scale = Math.min(1, limit / size.width, MAX_HEIGHT / size.height)
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  }
}

function altOf(image: ToolRowImage): string {
  return image.caption ?? (image.name === '' ? '图片' : image.name)
}

function unavailableOf(image: ToolRowImage, failed: boolean): boolean {
  return !image.pending && (image.src === null || failed)
}

function slideOf(image: ToolRowImage): readonly LightboxImage[] | null {
  if (image.src === null) return null
  const caption = image.caption
  return [{ src: image.src, alt: altOf(image), ...(caption === undefined ? {} : { caption }) }]
}

function ShowImageUnavailable(props: {
  readonly testKey: string
  readonly name: string
  readonly size: BlockSize
}): JSX.Element {
  return (
    <View testID={`show-image-unavailable-${props.testKey}`} style={{ ...frameStyle(props.size), gap: 4 }}>
      <Icon name="Image" color={token('cp-ink-subtle')} size={20} />
      <Text
        style={{
          fontSize: 12,
          lineHeight: 18,
          color: token('cp-ink-subtle'),
          maxWidth: Math.max(40, props.size.width - 24),
          numberOfLines: 1,
        }}
      >
        {props.name}
      </Text>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('cp-ink-subtle') }}>图片不可用</Text>
    </View>
  )
}

function ShowImageLoading(props: { readonly testKey: string; readonly size: BlockSize }): JSX.Element {
  return (
    <View testID={`show-image-loading-${props.testKey}`} style={frameStyle(props.size)}>
      <Spinner class="size-4 text-cp-ink-subtle" />
    </View>
  )
}

function ShowImageReady(props: {
  readonly testKey: string
  readonly src: string
  readonly size: BlockSize
  readonly loaded: () => boolean
  readonly alt: () => string
  readonly onLoad: () => void
  readonly onError: () => void
  readonly onOpen: () => void
}): JSX.Element {
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent"
      testID={`show-image-${props.testKey}`}
      focusable
      accessibilityLabel={`预览 ${props.alt()}`}
      onPress={props.onOpen}
      style={{ alignSelf: 'flex-start' }}
    >
      <View style={frameStyle(props.size)}>
        <Image
          src={props.src}
          fadeDuration={0}
          onLoad={props.onLoad}
          onError={props.onError}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            opacity: props.loaded() ? 1 : 0,
            transitionProperty: 'opacity',
            transitionDuration: reduceMotion() ? 0 : FADE_MS,
            transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          }}
        />
        <If when={!props.loaded()}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <Spinner class="size-4 text-cp-ink-subtle" />
          </View>
        </If>
      </View>
    </Button>
  )
}

export function ShowImageBlock(props: ShowImageBlockProps): JSX.Element {
  const testKey = (): string => props.rowKey.split(':').join('-')
  const image = (): ToolRowImage => props.image() ?? EMPTY_IMAGE
  const available = signal(0)
  const measured = signal<BlockSize | null>(null)
  const loaded = signal(false)
  const failed = signal(false)
  let lastSrc: string | null = null
  effect(() => {
    const current = image()
    const source = current.src
    if (source !== lastSrc) {
      lastSrc = source
      void Promise.resolve().then(() => {
        loaded.set(false)
        failed.set(false)
        measured.set(null)
      })
    }
    if (source === null || (current.width !== undefined && current.height !== undefined)) return
    if (measured() !== null || failed()) return
    let active = true
    void Image.getSize(source).then(
      (size) => {
        if (active) measured.set({ width: size.width, height: size.height })
      },
      () => {
        if (active) failed.set(true)
      },
    )
    return () => {
      active = false
    }
  })
  const box = (): BlockSize | null => boxOf(naturalOf(image(), measured()), available())
  const placeholder = (): BlockSize => box() ?? PLACEHOLDER_SIZE
  const open = (): void => {
    const slide = slideOf(image())
    if (slide !== null) props.onOpenImage(slide, 0)
  }
  return (
    <View
      testID={`show-image-row-${testKey()}`}
      style={{ width: '100%', alignItems: 'flex-start', gap: 4 }}
      onLayout={(event) => available.set(event.bounds.size.width)}
    >
      <If
        when={unavailableOf(image(), failed())}
        else={
          <If
            when={image().pending || box() === null}
            else={
              <ShowImageReady
                testKey={testKey()}
                src={image().src ?? ''}
                size={box() ?? PLACEHOLDER_SIZE}
                loaded={loaded}
                alt={() => altOf(image())}
                onLoad={() => loaded.set(true)}
                onError={() => failed.set(true)}
                onOpen={open}
              />
            }
          >
            {() => <ShowImageLoading testKey={testKey()} size={placeholder()} />}
          </If>
        }
      >
        {() => <ShowImageUnavailable testKey={testKey()} name={image().name} size={placeholder()} />}
      </If>
      <If when={image().caption !== undefined}>
        <Text
          testID={`show-image-caption-${testKey()}`}
          style={{
            fontSize: 13,
            lineHeight: 18,
            color: token('cp-ink-subtle'),
            maxWidth: box()?.width ?? MAX_WIDTH,
            numberOfLines: 2,
          }}
        >
          {image().caption ?? ''}
        </Text>
      </If>
    </View>
  )
}
