import { hairline } from '@poietica/design-system'
import { Image, type JSX, signal, Text, token, View } from 'nsh'

export interface PrAvatarProps {
  readonly login: string
  readonly url: string | null
  readonly size?: 'sm' | 'md'
  readonly testID?: string
}

const BOX: Readonly<Record<'sm' | 'md', number>> = { sm: 16, md: 20 }
const FONT: Readonly<Record<'sm' | 'md', number>> = { sm: 8, md: 10 }

export function PrAvatar(props: PrAvatarProps) {
  const broken = signal<string | null>(null)
  const box = (): number => BOX[props.size ?? 'sm']
  const url = (): string | null => {
    const value = props.url
    return value === null || value === '' ? null : value
  }
  const liveUrl = (): string | null => {
    const current = url()
    return current !== null && broken() !== current ? current : null
  }
  const initials = (): string => props.login.trim().slice(0, 1).toUpperCase() || '?'
  const imageID = (): string | undefined => (props.testID === undefined ? undefined : `${props.testID}-image`)
  const fallbackID = (): string | undefined => (props.testID === undefined ? undefined : `${props.testID}-fallback`)

  const fallback = (
    <View
      testID={fallbackID()}
      style={{
        width: box(),
        height: box(),
        flexShrink: 0,
        borderRadius: box() / 2,
        borderCurve: 'circular',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: token('muted'),
        borderWidth: hairline(),
        borderColor: token('divider'),
      }}
    >
      <Text
        style={{
          fontSize: FONT[props.size ?? 'sm'],
          lineHeight: FONT[props.size ?? 'sm'],
          fontWeight: '500',
          color: token('muted-foreground'),
        }}
      >
        {initials()}
      </Text>
    </View>
  )

  const image = (): JSX.Element => (
    <Image
      testID={imageID()}
      src={liveUrl() ?? ''}
      onError={() => {
        const failed = url()
        if (failed !== null) broken.set(failed)
      }}
      style={{
        width: box(),
        height: box(),
        flexShrink: 0,
        borderRadius: box() / 2,
        borderCurve: 'circular',
        objectFit: 'cover',
        borderWidth: hairline(),
        borderColor: token('divider'),
      }}
    />
  )

  return (
    <If when={liveUrl() !== null} else={fallback}>
      {image}
    </If>
  )
}
