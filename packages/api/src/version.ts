export const PROTOCOL_VERSION = 111

export interface CoreHandshake {
  readonly coreVersion: string
  readonly protocolVersion: number
}

export interface CoreHandshakeVerdict {
  readonly compatible: boolean
  readonly label: string
}

// Desktop 的 TSX 可以经 OTA 单独更新，Core 只能随完整安装包更新；两者协议必须完全一致才能建立业务会话。
export function coreHandshakeVerdict(info: CoreHandshake, expected: number = PROTOCOL_VERSION): CoreHandshakeVerdict {
  const compatible = info.protocolVersion === expected
  const core = info.coreVersion === '' ? '未知版本' : info.coreVersion
  return {
    compatible,
    label: compatible
      ? `${core} / protocol ${info.protocolVersion}`
      : `${core} / protocol ${info.protocolVersion}（需要 ${expected}）`,
  }
}
