import { describe, expect, test } from 'bun:test'
import { normalizeUrl } from '../address'

describe('地址栏 URL 补全', () => {
  test('空输入不导航', () => {
    expect(normalizeUrl('   ')).toBe('')
  })

  test('带协议的地址原样保留', () => {
    expect(normalizeUrl('https://www.bilibili.com/')).toBe('https://www.bilibili.com/')
    expect(normalizeUrl('http://example.com/a?b=1')).toBe('http://example.com/a?b=1')
    expect(normalizeUrl('about:blank')).toBe('about:blank')
  })

  test('公网域名补 https', () => {
    expect(normalizeUrl('www.bilibili.com')).toBe('https://www.bilibili.com')
    expect(normalizeUrl('nas.tailnet.ts.net')).toBe('https://nas.tailnet.ts.net')
    expect(normalizeUrl('example.com:443')).toBe('https://example.com:443')
  })

  test('本机、内网地址与带非 443 端口的地址补 http', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000')
    expect(normalizeUrl('localhost')).toBe('http://localhost')
    expect(normalizeUrl('127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
    expect(normalizeUrl('192.168.1.5')).toBe('http://192.168.1.5')
    expect(normalizeUrl('[::1]:5173')).toBe('http://[::1]:5173')
    expect(normalizeUrl('nas:5000')).toBe('http://nas:5000')
    expect(normalizeUrl('printer.local')).toBe('http://printer.local')
    expect(normalizeUrl('app.localhost')).toBe('http://app.localhost')
  })
})
