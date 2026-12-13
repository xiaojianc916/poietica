import { color, Icon, type IconName, points, ScrollArea } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'

/*
 * 设置左侧导航（照 workbench/settings-nav.css）：返回 + 分段列表，占外壳侧栏那一格。
 * 行 32 高、8 内缩、10 圆角、sidebar-accent 选中；段与段之间 14。
 */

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
    <View testID="settings-nav" style={{ flex: 1, minHeight: 0, paddingTop: 8, backgroundColor: color('sidebar') }}>
      <View
        testID="settings-back"
        role="button"
        accessibilityLabel="返回"
        onPress={() => props.onBack()}
        hoverStyle={{ backgroundColor: color('sidebar-accent') }}
        style={{
          height: 32,
          marginHorizontal: 8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 8,
          borderRadius: points('row-radius'),
        }}
      >
        <Icon name="ArrowLeft" color={color('muted-foreground')} />
        <Text style={{ fontSize: 12, lineHeight: 14.4, color: color('muted-foreground') }}>返回</Text>
      </View>

      <ScrollArea style={{ flex: 1, minHeight: 0, marginTop: 8 }} showBar={false}>
        <View style={{ paddingHorizontal: 8 }}>
          <Each of={sections()} key={(section) => section.id}>
            {(section) => (
              <View style={{ gap: 1, marginBottom: 14 }}>
                <Each of={section().pages} key={(page) => page.id}>
                  {(page) => (
                    <View
                      testID={`settings-page-${page().id}`}
                      role="button"
                      accessibilityLabel={page().title}
                      onPress={() => props.onSelect(page().id)}
                      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
                      style={{
                        height: 32,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        paddingHorizontal: 8,
                        borderRadius: points('row-radius'),
                        backgroundColor: page().id === props.activeId ? color('sidebar-accent') : 'transparent',
                      }}
                    >
                      <Icon
                        name={page().icon}
                        color={page().id === props.activeId ? color('foreground') : color('muted-foreground')}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          lineHeight: 14.4,
                          color: page().id === props.activeId ? color('foreground') : color('muted-foreground'),
                        }}
                      >
                        {page().title}
                      </Text>
                    </View>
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
