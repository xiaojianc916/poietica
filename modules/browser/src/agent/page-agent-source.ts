import { decodeBase64Utf8 } from './base64'
import { BROWSER_PAGE_AGENT_BASE64 } from './page-agent.source.generated'

let cached: string | null = null

export function browserPageAgentSource(): string {
  cached ??= decodeBase64Utf8(BROWSER_PAGE_AGENT_BASE64)
  return cached
}
