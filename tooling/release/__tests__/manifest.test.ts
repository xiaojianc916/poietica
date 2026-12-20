import { describe, expect, it } from 'bun:test'
import {
  archiveName,
  downloadUrl,
  installerName,
  manifestFault,
  packageFileName,
  type UpdaterManifest,
} from '../manifest'

const APP_ID = 'com.poietica.Poietica'
const ARCHIVE = archiveName('Poietica', '0.6.1')
const PKG = packageFileName(APP_ID, 7)
const REPO = 'https://github.com/xiaojianc916/poietica'
const BASE = `${REPO}/releases/download/v0.6.1`
const INPUT = { tag: 'v0.6.1', archive: ARCHIVE, appId: APP_ID, repoBase: REPO, build: 7 }

const manifest: UpdaterManifest = {
  id: APP_ID,
  version: '0.6.1',
  platforms: {
    'windows-x86_64': {
      url: downloadUrl(REPO, 'v0.6.1', ARCHIVE),
      sha256: 'a'.repeat(64),
      size: 123,
    },
  },
  package: {
    version: '0.6.1',
    build: 7,
    url: downloadUrl(REPO, 'v0.6.1', PKG),
    sha256: 'b'.repeat(64),
    size: 456,
    minRuntime: '0.9.0',
  },
}

describe('manifestFault', () => {
  it('nsh update-manifest 写出的签名清单（含 OTA 包）通过', () => {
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
    ).toContain('windows-x86_64')
    expect(
      manifestFault(
        { ...manifest, platforms: { 'windows-x86_64': { ...manifest.platforms?.['windows-x86_64'], size: 0 } } },
        INPUT,
      ),
    ).toContain('windows-x86_64')
  })

  it('缺 package 条目或 package 的版本、构建号、URL、校验和、minRuntime 不对时拒绝', () => {
    const { package: _package, ...withoutPackage } = manifest
    expect(manifestFault(withoutPackage, INPUT)).toContain('package')
    expect(manifestFault({ ...manifest, package: { ...manifest.package, version: '0.6.2' } }, INPUT)).toContain(
      'package 版本',
    )
    expect(manifestFault({ ...manifest, package: { ...manifest.package, build: 6 } }, INPUT)).toContain(
      'package 构建号',
    )
    expect(
      manifestFault({ ...manifest, package: { ...manifest.package, url: `${BASE}/other.nshpkg` } }, INPUT),
    ).toContain('package 指向')
    expect(manifestFault({ ...manifest, package: { ...manifest.package, sha256: '' } }, INPUT)).toContain('package')
    expect(manifestFault({ ...manifest, package: { ...manifest.package, minRuntime: '' } }, INPUT)).toContain(
      'minRuntime',
    )
  })
})

describe('archiveName / installerName / packageFileName / downloadUrl', () => {
  it('Windows 更新归档名、安装器名、OTA 包名与 tag 下载地址', () => {
    expect(ARCHIVE).toBe('Poietica-0.6.1-windows-x86_64.zip')
    expect(installerName('Poietica', '0.6.1')).toBe('Poietica-0.6.1-windows-x86_64-setup.exe')
    expect(PKG).toBe('com.poietica.Poietica-7.nshpkg')
    expect(downloadUrl(REPO, 'v0.6.1', ARCHIVE)).toBe(
      'https://github.com/xiaojianc916/poietica/releases/download/v0.6.1/Poietica-0.6.1-windows-x86_64.zip',
    )
  })
})
