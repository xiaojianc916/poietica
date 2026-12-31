import { describe, expect, test } from 'bun:test'
import { coreHandshakeVerdict, PROTOCOL_VERSION } from '../version'

describe('T-PROTO-HANDSHAKE', () => {
  test('协议一致才放行，标签给出双方版本', () => {
    expect(coreHandshakeVerdict({ coreVersion: '0.7.5', protocolVersion: PROTOCOL_VERSION })).toEqual({
      compatible: true,
      label: `0.7.5 / protocol ${PROTOCOL_VERSION}`,
    })
  })

  test('新 TSX 配旧 Core 或旧 TSX 配新 Core 都判为不兼容，并在标签里写明期望版本', () => {
    const older = coreHandshakeVerdict({ coreVersion: '0.7.4', protocolVersion: PROTOCOL_VERSION - 1 })
    expect(older.compatible).toBe(false)
    expect(older.label).toContain(`需要 ${PROTOCOL_VERSION}`)
    expect(coreHandshakeVerdict({ coreVersion: '0.8.0', protocolVersion: PROTOCOL_VERSION + 1 }).compatible).toBe(false)
  })

  test('缺少版本号的旧 Core 不会被当成兼容', () => {
    expect(coreHandshakeVerdict({ coreVersion: '', protocolVersion: Number.NaN }).compatible).toBe(false)
  })
})
