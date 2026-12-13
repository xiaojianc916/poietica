import { mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

const STACK = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
const YAHEI = '"Microsoft YaHei UI", sans-serif'
const CJK = '令牌画廊 · M0 几何核对'
const LATIN = 'Poietica Semibold'

const ROWS = [
  { size: 19, weight: '600', line: 26, stack: STACK, text: CJK },
  { size: 19, weight: '700', line: 26, stack: STACK, text: CJK },
  { size: 19, weight: '500', line: 26, stack: STACK, text: CJK },
  { size: 19, weight: '600', line: 26, stack: YAHEI, text: CJK },
  { size: 19, weight: '700', line: 26, stack: YAHEI, text: CJK },
  { size: 19, weight: '600', line: 26, stack: STACK, text: LATIN },
  { size: 19, weight: '700', line: 26, stack: STACK, text: LATIN },
  { size: 12, weight: '600', line: 17, stack: STACK, text: CJK },
] as const

function TextSpike() {
  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 24 }}>
      <Each of={ROWS} key={(row) => `${row.size}-${row.weight}-${row.stack}-${row.text}`}>
        {(row, index) => (
          <View testID={`text-row-${index()}`} style={{ height: row().line }}>
            <Text
              style={{
                fontFamily: row().stack,
                fontSize: row().size,
                fontWeight: row().weight,
                lineHeight: row().line,
                color: '#1d1d1d',
              }}
            >
              {row().text}
            </Text>
          </View>
        )}
      </Each>
    </View>
  )
}

function App() {
  return (
    <Window id="main" title="Text Spike" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <TextSpike />
    </Window>
  )
}

mount(App)
