import { describe, expect, it } from 'bun:test'
import { archiveName, downloadUrl, manifestFault, type UpdaterManifest } from '../latest-json'

const ARCHIVE = archiveName('Poietica', '0.6.1')
const REPO = 'https://github.com/xiaojianc916/poietica'
const BASE = `${REPO}/releases/download/v0.6.1`
const INPUT = { tag: 'v0.6.1', archive: ARCHIVE, appId: 'com.poietica.Poietica', repoBase: REPO }

const manifest: UpdaterManifest = {
  id: 'com.poietica.Poietica',
  version: '0.6.1',
  platforms: {
    'windows-x86_64': {
      url: downloadUrl(REPO, 'v0.6.1', ARCHIVE),
      sha256: 'a'.repeat(64),
      size: 123,
    },
  },
}

describe('manifestFault', () => {
  it('nsh 写出的本版 latest.json 通过', () => {
    expect(manifestFault(manifest, INPUT)).toBeNull()
  })

  it('缺清单 / 版本、id、平台、URL、sha256、体积不对各自报出原因', () => {
    expect(manifestFault(undefined, INPUT)).toContain('latest.json 缺失')
    expect(manifestFault({ ...manifest, version: '0.6.2' }, INPUT)).toContain('不是 0.6.1')
    expect(manifestFault({ ...manifest, id: 'com.example.other' }, INPUT)).toContain('应用 id')
    expect(manifestFault({ ...manifest, platforms: {} }, INPUT)).toContain('windows-x86_64')
    expect(
      manifestFault(
        {
          ...manifest,
          platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], url: `${BASE}/other.zip` } },
        },
        INPUT,
      ),
    ).toContain('指向')
    expect(
      manifestFault(
        { ...manifest, platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], sha256: '' } } },
        INPUT,
      ),
    ).toContain('sha256')
    expect(
      manifestFault(
        { ...manifest, platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], size: 0 } } },
        INPUT,
      ),
    ).toContain('体积')
  })
})

describe('archiveName / downloadUrl', () => {
  it('Windows 更新归档名与 tag 下载地址', () => {
    expect(ARCHIVE).toBe('Poietica-0.6.1-windows-x86_64.zip')
    expect(downloadUrl(REPO, 'v0.6.1', ARCHIVE)).toBe(
      'https://github.com/xiaojianc916/poietica/releases/download/v0.6.1/Poietica-0.6.1-windows-x86_64.zip',
    )
  })
})
