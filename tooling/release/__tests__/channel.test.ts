import { describe, expect, it } from 'bun:test'
import type { Manifest } from '../verify-channel'
import { channelFault } from '../verify-channel'

const TAG = 'v0.6.1'
const URL_061 = 'https://github.com/xiaojianc916/poietica/releases/download/v0.6.1/Poietica-0.6.1-windows-x86_64.zip'

const manifest: Manifest = {
  id: 'com.poietica.Poietica',
  version: '0.6.1',
  platforms: {
    'windows-x86_64': { url: URL_061, sha256: 'a'.repeat(64), size: 123 },
  },
}

/* nsh/updater 的 latest.json 要求应用 id、版本与 Windows 归档条目齐全且指向该 tag 的 zip。 */
describe('channelFault', () => {
  it('接受 nsh update-manifest 写出的本版清单', () => {
    expect(channelFault(manifest, TAG)).toBeNull()
  })

  it('版本不一致时报出期望版本', () => {
    expect(channelFault({ ...manifest, version: '0.6.0' }, TAG)).toContain('expected 0.6.1')
  })

  it('应用 id 不一致时拒绝', () => {
    expect(channelFault({ ...manifest, id: 'com.example.other' }, TAG)).toContain('com.poietica.Poietica')
  })

  it('缺少平台条目、地址或校验和时拒绝', () => {
    expect(channelFault({ ...manifest, platforms: {} }, TAG)).toContain('windows-x86_64')
    expect(
      channelFault(
        { ...manifest, platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], sha256: '' } } },
        TAG,
      ),
    ).toContain('complete windows-x86_64')
    expect(
      channelFault(
        { ...manifest, platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], size: 0 } } },
        TAG,
      ),
    ).toContain('complete windows-x86_64')
  })

  it('归档地址不指向这个 tag 或不是 zip 时拒绝', () => {
    expect(
      channelFault(
        {
          ...manifest,
          platforms: {
            'windows-x86_64': {
              ...manifest.platforms?.['windows-x86_64'],
              url: URL_061.replace('/v0.6.1/', '/v0.6.0/'),
            },
          },
        },
        TAG,
      ),
    ).toContain('does not point at v0.6.1')
    expect(
      channelFault(
        {
          ...manifest,
          platforms: {
            'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], url: `${URL_061.replace('.zip', '.dmg')}` },
          },
        },
        TAG,
      ),
    ).toContain('not a Windows zip')
  })
})
