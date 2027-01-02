import { decodeBase64Utf8 } from '../agent/base64'
import { PICKER_RUNTIME_BASE64 } from './picker-runtime.source.generated'

let cached: string | null = null

export function pickerRuntimeSource(): string {
  cached ??= decodeBase64Utf8(PICKER_RUNTIME_BASE64)
  return cached
}
