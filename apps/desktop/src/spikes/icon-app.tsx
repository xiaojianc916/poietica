import { Image, mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import icon16 from './icon16.svg'
import icon24 from './icon24.svg'
import icon48 from './icon48.svg'
import iconTint from './iconTint.svg'
import panelLeftChromium from './panel-left-chromium.png'

const RAW =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#6b6b6b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>'
const TINT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>'

const DATA_RAW = `data:image/svg+xml,${encodeURIComponent(RAW)}`
const DATA_TINT = `data:image/svg+xml,${encodeURIComponent(TINT)}`

function widthVariant(stroke: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#6b6b6b" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function Row(props: { label: string; children: unknown }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, height: 32 }}>
      <Text style={{ width: 360, fontSize: 11, color: '#6b6b6b' }}>{props.label}</Text>
      {props.children as never}
    </View>
  )
}

function IconSpike() {
  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 24, gap: 8 }}>
      <Text style={{ fontSize: 13, color: '#606060' }}>icon rasterization spike</Text>
      <Row label="data uri + tintColor 16">
        <Image src={DATA_TINT} style={{ width: 16, height: 16, tintColor: '#6b6b6b' }} />
      </Row>
      <Row label="data uri raw 16">
        <Image src={DATA_RAW} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="asset intrinsic 16 16">
        <Image src={icon16} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="asset intrinsic 24 16">
        <Image src={icon24} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="asset intrinsic 48 16">
        <Image src={icon48} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="asset intrinsic 24 + tintColor 16">
        <Image src={iconTint} style={{ width: 16, height: 16, tintColor: '#6b6b6b' }} />
      </Row>
      <Row label="asset intrinsic 24 shown 24 (control)">
        <Image src={icon24} style={{ width: 24, height: 24 }} />
      </Row>
      <Row label="asset intrinsic 48 shown 32 (control)">
        <Image src={icon48} style={{ width: 32, height: 32 }} />
      </Row>
      <Row label="stroke 1.333 shown 16">
        <Image src={widthVariant(1.333)} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="stroke 1.5 shown 16">
        <Image src={widthVariant(1.5)} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="stroke 1.75 shown 16">
        <Image src={widthVariant(1.75)} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="stroke 2 shown 16">
        <Image src={widthVariant(2)} style={{ width: 16, height: 16 }} />
      </Row>
      <Row label="chromium canvas png 24px + tint 16">
        <Image src={panelLeftChromium} style={{ width: 16, height: 16, tintColor: '#6b6b6b' }} />
      </Row>
      <Row label="chromium canvas png 24px raw 16">
        <Image src={panelLeftChromium} style={{ width: 16, height: 16 }} />
      </Row>
    </View>
  )
}

function App() {
  return (
    <Window id="main" title="Icon Spike" frame="none" defaultSize={{ width: 900, height: 900 }} restoreBounds={false}>
      <IconSpike />
    </Window>
  )
}

mount(App)
