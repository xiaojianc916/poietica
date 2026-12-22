import { readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isUserInvokedSkillPrompt, SKILL_PROMPT_MESSAGE_TYPE } from '@oh-my-pi/pi-coding-agent/session/messages'
import { tagImageAttachmentSource } from '@oh-my-pi/pi-coding-agent/utils/image-source'
import { AppError, mapLimited, SystemErrorCode } from '@poietica/foundation'
import type { SubmitInput, TurnContextBlock } from '@poietica/runtime-protocol'

const MAX_IMAGE_BYTES = 20 * 1024 * 1024

const READ_CONCURRENCY = 4

export interface PreparedImage {
  readonly mediaType: string
  readonly base64: string
  readonly path: string
}

export interface LoadedImage {
  readonly path: string
  readonly mime: string
  readonly base64: string
}

export interface PreparedPrompt {
  readonly text: string
  readonly images: readonly PreparedImage[]
  readonly imageContents: readonly unknown[]
  readonly skillNames: readonly string[]
}

export interface SkillPromptMessage {
  readonly customType: string
  readonly content: readonly unknown[]
  readonly display: boolean
  readonly details: unknown
  readonly attribution: string
}

export const SKILL_MESSAGE_TYPE = SKILL_PROMPT_MESSAGE_TYPE

export const GOAL_CONTINUATION_TYPE = 'goal-continuation'

export function isGoalContinuationMessage(message: {
  readonly role?: unknown
  readonly customType?: unknown
}): boolean {
  return message.role === 'custom' && message.customType === GOAL_CONTINUATION_TYPE
}

export function wireTextOf(input: Pick<SubmitInput, 'text' | 'files' | 'context'>): string {
  const referenced = input.files.map((file) => `@"${file.path}" (${wireNameOf(file.name)})`).join('\n')
  const lines = referenced === '' ? [input.text] : [input.text, referenced]
  for (const block of input.context ?? []) lines.push(contextBlockOf(block))
  return lines.join('\n')
}

export const QUEUE_IMAGE_CHIP = '[Image]'

export function queueChipOf(wireText: string, imageCount: number): string {
  if (wireText !== '') return wireText
  return imageCount > 0 ? QUEUE_IMAGE_CHIP : ''
}

const CONTEXT_OPEN = /^<poietica-context source="[a-z0-9-]+">$/u
const CONTEXT_CLOSE = '</poietica-context>'

export function contextBlockOf(block: TurnContextBlock): string {
  const source = block.source.toLowerCase().replace(/[^a-z0-9-]/gu, '-') || 'context'
  return `<poietica-context source="${source}">\n${block.text.replaceAll('<', '&lt;')}\n${CONTEXT_CLOSE}`
}

function contextStartOf(lines: readonly string[]): number {
  let end = lines.length
  while (end > 2 && lines[end - 1] === CONTEXT_CLOSE) {
    let open = end - 2
    while (open >= 1 && !CONTEXT_OPEN.test(lines[open] ?? '')) open -= 1
    if (open < 1) break
    end = open
  }
  return end
}

function wireNameOf(name: string): string {
  const flat = name.replace(/\s+/gu, ' ').replaceAll('@', '＠').trim()
  return flat === '' ? 'file' : flat
}

const QUOTED_REFERENCE = /^@"([^"]+)" \((.+)\)$/u

export interface WireFile {
  readonly path: string
  readonly name: string
}

function referenceOf(line: string): WireFile | null {
  const quoted = QUOTED_REFERENCE.exec(line)
  return quoted === null ? null : { path: quoted[1]!, name: quoted[2]! }
}

export function splitWireText(wire: string): { readonly text: string; readonly files: readonly WireFile[] } {
  const all = wire.split('\n')
  const lines = all.slice(0, contextStartOf(all))
  const files: WireFile[] = []
  let end = lines.length
  while (end > 1) {
    const file = referenceOf(lines[end - 1] ?? '')
    if (file === null) break
    files.unshift(file)
    end -= 1
  }
  if (files.length === 0 && lines.length === all.length) return { text: wire, files }
  return { text: lines.slice(0, end).join('\n'), files }
}

export function isUserSkillMessage(message: {
  readonly customType?: unknown
  readonly attribution?: unknown
}): boolean {
  return isUserInvokedSkillPrompt(message as never)
}

export interface LoadImagesOptions {
  readonly readFile?: (path: string) => Promise<Buffer>
  readonly statSize?: (path: string) => number
}

export async function loadImages(
  images: readonly { readonly path: string; readonly mime: string }[],
  o: LoadImagesOptions = {},
): Promise<LoadedImage[]> {
  const statSize = o.statSize ?? ((p: string) => Number(statSync(p).size))
  const read = o.readFile ?? ((p: string) => readFile(p))
  for (const image of images) {
    if (statSize(image.path) > MAX_IMAGE_BYTES) {
      throw new AppError(SystemErrorCode.invalidParams, `图片超过 20 MB：${image.path}`)
    }
  }
  type ReadOutcome =
    { readonly ok: true; readonly image: LoadedImage } | { readonly ok: false; readonly error: unknown }
  const outcomes = await mapLimited(images, READ_CONCURRENCY, async (image): Promise<ReadOutcome> => {
    try {
      return {
        ok: true,
        image: { path: image.path, mime: image.mime, base64: (await read(image.path)).toBase64() },
      }
    } catch (error) {
      return { ok: false, error }
    }
  })
  const out: LoadedImage[] = []
  for (const outcome of outcomes) {
    if (!outcome.ok) throw outcome.error
    out.push(outcome.image)
  }
  return out
}

export function imageContentsOf(images: readonly LoadedImage[]): unknown[] {
  return images.map((image) =>
    tagImageAttachmentSource({ type: 'image', data: image.base64, mimeType: image.mime }, image.path, 'image'),
  )
}

export interface PreparePromptOptions {
  readonly readFile?: (path: string) => Buffer
  readonly statSize?: (path: string) => number
  readonly loadedImages?: readonly LoadedImage[]
}

export interface ExpandSkillOptions {
  readonly availableSkills: readonly string[]
  readonly skillMessage: (name: string, args: string) => Promise<{ message: string; details: unknown } | null>
}

export function preparePrompt(input: SubmitInput, o: PreparePromptOptions): PreparedPrompt {
  const loaded = o.loadedImages ?? readImagesSync(input.images, o)
  const images: PreparedImage[] = loaded.map((image) => ({
    mediaType: image.mime,
    base64: image.base64,
    path: image.path,
  }))
  const imageContents = imageContentsOf(loaded)
  const text = wireTextOf(input)
  const skillNames = [...input.skills]
  return { text, images, imageContents, skillNames }
}

function readImagesSync(
  images: readonly { readonly path: string; readonly mime: string }[],
  o: PreparePromptOptions,
): LoadedImage[] {
  const statSize = o.statSize ?? ((p: string) => Number(statSync(p).size))
  const read = o.readFile ?? ((p: string) => readFileSync(p))
  return images.map((image) => {
    const size = statSize(image.path)
    if (size > MAX_IMAGE_BYTES) {
      throw new AppError(SystemErrorCode.invalidParams, `图片超过 20 MB：${image.path}`)
    }
    return { path: image.path, mime: image.mime, base64: read(image.path).toBase64() }
  })
}

export async function expandSkillMessage(
  input: SubmitInput,
  imageContents: readonly unknown[],
  o: ExpandSkillOptions,
): Promise<SkillPromptMessage | null> {
  if (input.skills.length === 0) return null
  const available = new Set(o.availableSkills)
  for (const name of input.skills) {
    if (!available.has(name)) {
      throw new AppError(SystemErrorCode.notFound, `这个技能现在不在会话里：${name}`)
    }
  }
  type ExpandOutcome =
    | { readonly ok: true; readonly block: { message: string; details: unknown } | null }
    | { readonly ok: false; readonly error: unknown }
  const outcomes = await mapLimited(input.skills, READ_CONCURRENCY, async (name): Promise<ExpandOutcome> => {
    try {
      return { ok: true, block: await o.skillMessage(name, input.text) }
    } catch (error) {
      return { ok: false, error }
    }
  })
  const blocks: { message: string; details: unknown }[] = []
  for (const outcome of outcomes) {
    if (!outcome.ok) throw outcome.error
    if (outcome.block !== null) blocks.push(outcome.block)
  }
  if (blocks.length === 0) return null
  const context = (input.context ?? []).map((block) => ({ type: 'text' as const, text: contextBlockOf(block) }))
  return {
    customType: SKILL_MESSAGE_TYPE,
    content: [...blocks.map((block) => ({ type: 'text' as const, text: block.message })), ...context, ...imageContents],
    display: true,
    details: blocks[0]?.details,
    attribution: 'user',
  }
}
