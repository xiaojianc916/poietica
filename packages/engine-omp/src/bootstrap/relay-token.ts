import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { DataLayout } from '@poietica/runtime-layout'
import { parseRelayToken } from '@poietica/runtime-protocol/browser-relay'

export const RELAY_TOKEN_FILE_ENV = 'POIETICA_RELAY_TOKEN_FILE'

export function prepareRelayToken(
  layout: Pick<DataLayout, 'relayTokenFile'>,
  env: Record<string, string | undefined> = process.env,
): void {
  ensureRelayToken(layout.relayTokenFile)
  env[RELAY_TOKEN_FILE_ENV] = layout.relayTokenFile
}

export function ensureRelayToken(file: string): string {
  const existing = readExisting(file)
  if (existing !== null) return existing
  const token = randomBytes(32).toString('hex')
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmp, token, { mode: 0o600 })
  renameSync(tmp, file)
  return token
}

function readExisting(file: string): string | null {
  try {
    return parseRelayToken(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function withRelayToken(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
  readFile: (file: string) => string = (file) => readFileSync(file, 'utf8'),
): readonly string[] {
  if (args.some((arg) => arg === '--token' || arg.startsWith('--token='))) return args
  const file = env[RELAY_TOKEN_FILE_ENV]
  if (file === undefined || file === '') return args
  let text: string
  try {
    text = readFile(file)
  } catch (cause) {
    throw new Error(`读不到 relay 口令文件 ${file}：${String(cause)}`)
  }
  const token = parseRelayToken(text)
  if (token === null) throw new Error(`relay 口令文件格式不对：${file}`)
  return [...args, '--token', token]
}
