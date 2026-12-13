import { mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * M0/S4 字体 spike：定位中文字形重叠。
 * 逐行对比默认字体栈、Microsoft YaHei、Segoe UI 前缀与 400/500/600 三档。
 */

const SAMPLE = '令牌画廊 · M0 几何核对'
const SIZES = [10, 11, 12, 14, 16, 19] as const
const STACKS = [
  ['default', undefined],
  ['Segoe+YaHei', 'Segoe UI, "Microsoft YaHei UI", sans-serif'],
  ['YaHei UI', '"Microsoft YaHei UI", sans-serif'],
  ['YaHei', '"Microsoft YaHei", sans-serif'],
] as const

function FontSpike() {
  return (
    <View testID="font-root" style={{ flex: 1, backgroundColor: '#ffffff', padding: 24, gap: 10 }}>
      <Text style={{ fontSize: 13, color: '#606060' }}>S4 font fallback · {SAMPLE}</Text>
      <Each of={STACKS} key={(item) => item[0]}>
        {(item) => (
          <View style={{ gap: 4, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#ededed' }}>
            <Text style={{ fontSize: 10, color: '#999999' }}>{item()[0]}</Text>
            <Each of={SIZES} key={(size) => String(size)}>
              {(size) => (
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
                  <Text style={{ width: 40, fontSize: 10, color: '#999999' }}>{size()}px</Text>
                  <Text
                    testID={`font-${item()[0]}-${size()}`}
                    style={{ fontSize: size(), fontFamily: item()[1], color: '#1d1d1d' }}
                  >
                    {SAMPLE}
                  </Text>
                  <Text
                    testID={`font-${item()[0]}-${size()}-600zh`}
                    style={{ fontSize: size(), fontFamily: item()[1], fontWeight: '600', color: '#1d1d1d' }}
                  >
                    {SAMPLE}
                  </Text>
                  <Text style={{ fontSize: size(), fontFamily: item()[1], fontWeight: '500', color: '#1d1d1d' }}>
                    {SAMPLE}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
      <View testID="weight-mapping" style={{ gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#dedede' }}>
        <Text style={{ fontSize: 11, color: '#606060' }}>weight mapping · 19px · 中文 / Latin</Text>
        <View style={{ flexDirection: 'row', gap: 24, alignItems: 'baseline' }}>
          <Text style={{ fontSize: 19, fontWeight: '600', color: '#1d1d1d' }}>{SAMPLE}</Text>
          <Text style={{ fontSize: 19, fontWeight: 'bold', color: '#1d1d1d' }}>{SAMPLE}</Text>
          <Text style={{ fontSize: 19, fontWeight: '600', color: '#1d1d1d' }}>Poietica Semibold</Text>
          <Text style={{ fontSize: 19, fontWeight: 'bold', color: '#1d1d1d' }}>Poietica Bold</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 24, alignItems: 'baseline' }}>
          <Text style={{ fontSize: 19, fontWeight: '600', fontFamily: '"Microsoft YaHei UI"', color: '#1d1d1d' }}>
            {SAMPLE}
          </Text>
          <Text style={{ fontSize: 19, fontWeight: 'bold', fontFamily: '"Microsoft YaHei UI"', color: '#1d1d1d' }}>
            {SAMPLE}
          </Text>
          <Text style={{ fontSize: 19, fontWeight: '600', fontFamily: '"Microsoft YaHei UI"', color: '#1d1d1d' }}>
            Poietica Semibold
          </Text>
          <Text style={{ fontSize: 19, fontWeight: 'bold', fontFamily: '"Microsoft YaHei UI"', color: '#1d1d1d' }}>
            Poietica Bold
          </Text>
        </View>
      </View>
    </View>
  )
}

function App() {
  return (
    <Window
      id="main"
      title="Poietica Font Spike"
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      restoreBounds={false}
    >
      <FontSpike />
    </Window>
  )
}

mount(App)
