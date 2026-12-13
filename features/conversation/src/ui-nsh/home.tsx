import { Button, color } from '@poietica/design-system/nsh'
import { Composer } from '@poietica/feature-composer/ui-nsh'
import { Animated, colorScheme, createAnimatedValue, Easing, effect, Image, Text, View } from 'nsh'
import { MASCOT_DARK, MASCOT_LIGHT } from './assets/mascot.generated'

/*
 * 入口页：顶部服务商提示、居中吉祥物、输入卡。
 * 纵向结构照 assistant-surface：header 40 / entry(flex1, justify-end) / dock / ballast(flex1)，
 * 输入卡因此在主区里垂直居中。
 */

const GRID = 768
const GUTTER = 24

export interface HomeProps {
  readonly providerConfigured: readonly boolean[]
  readonly workspaceName: string | null
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId: string | null
  readonly onSelectWorkspace: (workspaceId: string) => void
  readonly onAddWorkspace: () => void
  readonly onOpenSettings: () => void
  readonly onSend: (text: string) => void
}

export function Home(props: HomeProps) {
  const needsSetup = () => props.providerConfigured.every((configured) => !configured)

  return (
    <View testID="home" style={{ flex: 1, minHeight: 0, backgroundColor: color('cp-ground') }}>
      <View style={{ height: 40, flexShrink: 0, backgroundColor: color('cp-ground') }} />
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <View
          style={{
            flex: 1,
            minHeight: 0,
            paddingTop: GUTTER,
            paddingBottom: 39,
            paddingHorizontal: GUTTER,
            alignItems: 'center',
          }}
        >
          <View testID="entry-notices" style={{ width: '100%', maxWidth: GRID, marginBottom: 'auto' }}>
            {needsSetup() ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                <Text testID="setup-hint" style={{ fontSize: 13, lineHeight: 19.5, color: color('muted-foreground') }}>
                  还没有配置任何模型服务商
                </Text>
                <Button variant="secondary" size="xs" testID="setup-button" onPress={() => props.onOpenSettings()}>
                  去设置
                </Button>
              </View>
            ) : null}
          </View>
          <Mascot />
        </View>

        <View style={{ flexShrink: 0, paddingTop: 8, paddingBottom: GUTTER, paddingHorizontal: GUTTER }}>
          <View style={{ width: '100%', maxWidth: GRID, alignSelf: 'center' }}>
            <Composer
              workspaceName={props.workspaceName}
              workspaces={props.workspaces}
              activeWorkspaceId={props.activeWorkspaceId}
              onSelectWorkspace={props.onSelectWorkspace}
              onAddWorkspace={props.onAddWorkspace}
              onSubmit={props.onSend}
            />
          </View>
        </View>

        <View style={{ flex: 1, minHeight: 0 }} />
      </View>
    </View>
  )
}

function Mascot() {
  /* 静态帧取自 Electron 运行时（含渐变与睁眼），上下浮动在 nsh 侧重做：幅度 4pt、4.8s 一往返。 */
  const bob = createAnimatedValue(0)
  effect(() => {
    const float = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: -4, duration: 2400, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(bob, { toValue: 0, duration: 2400, easing: Easing.inOut(Easing.ease) }),
      ]),
    )
    float.start()
    return () => float.stop()
  })
  return (
    <View testID="mascot" style={{ width: 144, height: 144, transform: [{ translateY: bob }] }}>
      <Image src={colorScheme() === 'dark' ? MASCOT_DARK : MASCOT_LIGHT} style={{ width: 144, height: 144 }} />
    </View>
  )
}
