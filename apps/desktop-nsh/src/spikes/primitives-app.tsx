import { type JSX, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { color } from '../theme'
import { Button } from '../ui/button'
import { AppDialog } from '../ui/dialog'
import { Icon } from '../ui/icon'
import { TextField } from '../ui/input'
import { AppMenu, AppMenuItem, AppMenuSeparator } from '../ui/menu'
import { ScrollArea } from '../ui/scroll-area'
import { Hint } from '../ui/tooltip'

/*
 * M1-3 原语画廊：逐项核对设计系统的几何/状态，不是产品界面。
 * 这里只展示原语；像素对拍在 M2 用真实实例与 Electron 基线比。
 */

function Section(props: { title: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 11, fontWeight: '600', letterSpacing: 0.44, color: color('muted-foreground') }}>
        {props.title}
      </Text>
      {props.children}
    </View>
  )
}

function PrimitivesSpike() {
  const dialogOpen = signal(false)
  const menuChoice = signal('none')

  return (
    <View style={{ flex: 1, backgroundColor: color('background'), padding: 24, gap: 18 }}>
      <Section title="BUTTON VARIANTS">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Button testID="btn-default">默认</Button>
          <Button variant="destructive">危险</Button>
          <Button variant="dangerSoft">软危险</Button>
          <Button variant="outline">描边</Button>
          <Button variant="secondary">次要</Button>
          <Button variant="soft">柔和</Button>
          <Button variant="ghost">幽灵</Button>
          <Button disabled>禁用</Button>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Button size="xs">xs</Button>
          <Button size="sm">sm</Button>
          <Button size="default">default</Button>
          <Button size="lg">lg</Button>
          <Button size="icon" accessibilityLabel="设置">
            <Icon name="Settings" color={color('muted-foreground')} />
          </Button>
        </View>
      </Section>

      <Section title="INPUT">
        <View style={{ flexDirection: 'row', gap: 8, width: 640 }}>
          <View style={{ flex: 1 }}>
            <TextField testID="input-single" placeholder="单行占位符" />
          </View>
          <View style={{ flex: 1 }}>
            <TextField testID="input-multi" multiline placeholder="多行占位符" style={{ minHeight: 72 }} />
          </View>
        </View>
      </Section>

      <Section title="OVERLAYS">
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Button testID="menu-trigger" variant="outline" tooltip={<Hint text="450ms 后出现" />}>
            菜单
          </Button>
          <AppMenu trigger={<Button variant="outline">菜单触发器</Button>}>
            <AppMenuItem onSelect={() => menuChoice.set('first')}>
              <Text style={{ fontSize: 14 }}>第一项</Text>
            </AppMenuItem>
            <AppMenuItem onSelect={() => menuChoice.set('second')}>
              <Text style={{ fontSize: 14 }}>第二项</Text>
            </AppMenuItem>
            <AppMenuSeparator />
            <AppMenuItem destructive onSelect={() => menuChoice.set('delete')}>
              <Text style={{ fontSize: 14 }}>删除</Text>
            </AppMenuItem>
          </AppMenu>
          <Button testID="dialog-open" variant="secondary" onPress={() => dialogOpen.set(true)}>
            打开对话框
          </Button>
          <Text testID="menu-choice" style={{ fontSize: 12, color: color('muted-foreground') }}>
            {menuChoice()}
          </Text>
        </View>
      </Section>

      <Section title="SCROLL AREA">
        <View style={{ height: 160, borderWidth: 1, borderColor: color('divider'), borderRadius: 8 }}>
          <ScrollArea testID="scroll-area">
            <View style={{ padding: 8, gap: 6 }}>
              <Each of={Array.from({ length: 30 }, (_, index) => index)} key={(index) => String(index)}>
                {(index) => (
                  <Text style={{ fontSize: 12, color: color('foreground') }}>第 {index() + 1} 行 · scroll area</Text>
                )}
              </Each>
            </View>
          </ScrollArea>
        </View>
      </Section>

      <AppDialog
        open={dialogOpen()}
        onOpenChange={(event) => dialogOpen.set(event.open)}
        title="对话框标题"
        testID="dialog"
      >
        <Text style={{ fontSize: 14, fontWeight: '600', color: color('foreground') }}>对话框标题</Text>
        <Text style={{ fontSize: 14, color: color('muted-foreground') }}>对话框正文，用来核对遮罩与卡片几何。</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="outline" onPress={() => dialogOpen.set(false)}>
            取消
          </Button>
          <Button onPress={() => dialogOpen.set(false)}>确定</Button>
        </View>
      </AppDialog>
    </View>
  )
}

function App() {
  return (
    <Window
      id="main"
      title="Primitives Spike"
      frame="none"
      defaultSize={{ width: 1100, height: 800 }}
      restoreBounds={false}
    >
      <PrimitivesSpike />
    </Window>
  )
}

mount(App)
