import { ImageLightbox, type LightboxImage, type LightboxRequest } from '@poietica/feature-conversation/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 图片灯箱夹具：直接驱动 ImageLightbox，核对多图翻页、缩放、键盘与关闭。 */

const RED =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGO4Y2ODFTEMpAQAzOQ/wQV7UVEAAAAASUVORK5CYII='
const BLUE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAICAIAAABVpBlvAAAAEUlEQVR4nGOwibqDhhgGgxAAfERFYaOupF4AAAAASUVORK5CYII='
const SMALL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAG0lEQVR4nGP4EBDwnxLMMGrAaBiMpoP/wyQMALN+jx97+3E1AAAAAElFTkSuQmCC'

const IMAGES: readonly LightboxImage[] = [
  { src: RED, alt: '红图' },
  { src: BLUE, alt: '蓝图' },
  { src: SMALL, alt: '小图' },
]

function ImageLightboxApp() {
  const request = signal<LightboxRequest | null>({ images: IMAGES, index: 0 })
  const changes = signal('')
  return (
    <Window
      id="main"
      title="Image lightbox"
      frame="none"
      defaultSize={{ width: 900, height: 700 }}
      restoreBounds={false}
    >
      <View style={{ flex: 1 }}>
        <Text testID="lightbox-state" style={{ fontSize: 12 }}>
          {`open=${request() === null ? 'no' : String(request()?.index ?? 0)} changes=${changes()}`}
        </Text>
        <ImageLightbox
          request={() => request()}
          onIndexChange={(index) => {
            changes.update((held) => `${held}|${String(index)}`)
            request.update((current) => (current === null ? null : { ...current, index }))
          }}
          onClose={() => request.set(null)}
        />
      </View>
    </Window>
  )
}

mount(() => ImageLightboxApp())
