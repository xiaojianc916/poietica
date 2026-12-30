import { Icon, type IconName } from '@poietica/design-system'
import { Text, token, View } from 'nsh'
import { Button, ScrollArea } from 'nsh-ui'

export interface SettingsNavPage {
  readonly id: string
  readonly title: string
  readonly icon: IconName
  readonly group: string
  readonly order: number
}

export interface SettingsNavGroup {
  readonly id: string
  readonly order: number
}

export interface SettingsNavigationProps {
  readonly pages: readonly SettingsNavPage[]
  readonly groups: readonly SettingsNavGroup[]
  readonly activeId: string
  readonly onSelect: (pageId: string) => void
  readonly onBack: () => void
}

export function SettingsNavigation(props: SettingsNavigationProps) {
  const sections = () => {
    const ordered = [...props.groups].sort((left, right) => left.order - right.order)
    return ordered
      .map((group) => ({
        id: group.id,
        pages: props.pages.filter((page) => page.group === group.id).sort((left, right) => left.order - right.order),
      }))
      .filter((section) => section.pages.length > 0)
  }

  return (
    <View testID="settings-nav" style={{ flex: 1, minHeight: 0, paddingTop: 8, backgroundColor: token('chrome') }}>
      <Button
        variant="ghost"
        testID="settings-back"
        accessibilityLabel="返回"
        class="mx-2 justify-start gap-2 rounded-lg px-2 py-0 font-normal corner-squircle"
        onPress={() => props.onBack()}
        hoverStyle={{ backgroundColor: token('sidebar-accent') }}
        style={{
          height: 32,
          gap: 8,
          paddingHorizontal: 8,
          borderRadius: token('row-radius'),
          borderCurve: 'continuous',
        }}
      >
        <Icon name="ArrowLeft" color={token('muted-foreground')} />
        <Text style={{ fontSize: 12, lineHeight: 14.4, color: token('muted-foreground') }}>返回</Text>
      </Button>

      <ScrollArea style={{ flex: 1, minHeight: 0, marginTop: 8 }}>
        <View style={{ paddingHorizontal: 8 }}>
          <Each of={sections()} key={(section) => section.id}>
            {(section) => (
              <View style={{ gap: 1, marginBottom: 14 }}>
                <Each of={section().pages} key={(page) => page.id}>
                  {(page) => (
                    <Button
                      variant="ghost"
                      testID={`settings-page-${page().id}`}
                      accessibilityLabel={page().title}
                      class="w-full justify-start gap-2 rounded-lg px-2 py-0 font-normal corner-squircle"
                      onPress={() => props.onSelect(page().id)}
                      hoverStyle={{ backgroundColor: token('sidebar-accent') }}
                      style={{
                        height: 32,
                        gap: 8,
                        paddingHorizontal: 8,
                        borderRadius: token('row-radius'),
                        borderCurve: 'continuous',
                        backgroundColor: page().id === props.activeId ? token('sidebar-accent') : 'transparent',
                      }}
                    >
                      <Icon
                        name={page().icon}
                        color={page().id === props.activeId ? token('foreground') : token('muted-foreground')}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          lineHeight: 14.4,
                          color: page().id === props.activeId ? token('foreground') : token('muted-foreground'),
                        }}
                      >
                        {page().title}
                      </Text>
                    </Button>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </ScrollArea>
    </View>
  )
}
