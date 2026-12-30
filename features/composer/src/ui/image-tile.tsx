import { Icon } from '@poietica/design-system'
import { Image, type JSX, reduceMotion, signal, Text, token, View } from 'nsh'
import { Button, Spinner } from 'nsh-ui'

export interface ImageTileProps {
  readonly previewData?: string
  readonly name: string
  readonly label: string
  readonly testID?: string
  readonly onPress: () => void
}

function extensionLabelOf(name: string): string {
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1) : ''
  return extension === '' ? '文件' : extension.slice(0, 5).toUpperCase()
}

function tileFaceStyle() {
  return {
    width: 64,
    height: 64,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    overflow: 'hidden' as const,
    borderWidth: 1,
    borderColor: token('cp-tile-edge'),
    borderRadius: token('radius-lg'),
    borderCurve: 'continuous' as const,
    backgroundColor: token('cp-tile-face'),
  }
}

export function ImageTile(props: ImageTileProps): JSX.Element {
  const loaded = signal(false)
  const failed = signal(false)
  const showsImage = (): boolean => props.previewData !== undefined && !failed()
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={tileFaceStyle()}
    >
      {showsImage() ? (
        <Image
          src={props.previewData ?? ''}
          fadeDuration={0}
          onLoad={() => loaded.set(true)}
          onError={() => failed.set(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: loaded() ? 1 : 0,
            transitionProperty: 'opacity',
            transitionDuration: reduceMotion() ? 0 : 140,
            transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          }}
        />
      ) : (
        <View style={{ alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Icon name="FileText" color={token('cp-ink-subtle')} size={16} />
          <Text style={{ fontSize: 14, lineHeight: 14, color: token('cp-ink-subtle') }}>
            {extensionLabelOf(props.name)}
          </Text>
        </View>
      )}
      {showsImage() && !loaded() ? (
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
      ) : null}
    </Button>
  )
}
