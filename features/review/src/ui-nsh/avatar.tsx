import { color, hairline } from '@poietica/design-system/nsh'
import { Image, type JSX, signal, Text, View } from 'nsh'

/*
 * 作者头像（照 DOM 版 avatar.tsx）：GitHub 给了 avatarUrl 就画图，没给或加载失败退回首字母圆片。
 *
 * 不用 login 拼头像地址：login 也可能是团队 slug，拼出来可能是另一个人的脸；
 * 只画 GitHub 明确挂在这个 actor 上的 avatarUrl。尺寸与旧版一致：sm 16 / md 20。
 */

export interface PrAvatarProps {
  readonly login: string
  readonly url: string | null
  readonly size?: 'sm' | 'md'
  readonly testID?: string
}

const BOX: Readonly<Record<'sm' | 'md', number>> = { sm: 16, md: 20 }
const FONT: Readonly<Record<'sm' | 'md', number>> = { sm: 8, md: 10 }

export function PrAvatar(props: PrAvatarProps) {
  /* 记「哪一条 URL 加载失败」而不是布尔值：换了一张头像后还能重新试。 */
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
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: color('muted'),
        borderWidth: hairline(),
        borderColor: color('border'),
      }}
    >
      <Text
        style={{
          fontSize: FONT[props.size ?? 'sm'],
          lineHeight: FONT[props.size ?? 'sm'],
          fontWeight: '500',
          color: color('muted-foreground'),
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
        objectFit: 'cover',
        borderWidth: hairline(),
        borderColor: color('border'),
      }}
    />
  )

  return (
    <If when={liveUrl() !== null} else={fallback}>
      {image}
    </If>
  )
}
