import { expect, test } from 'bun:test'
import {
  bytesToBase64,
  collectDraftAttachmentIds,
  type DraftAttachmentView,
  dropMissingDraftAttachments,
  fileUriToPath,
  hydrateDraftAttachmentPreviews,
  MAX_DRAFT_ATTACHMENT_BYTES,
  parseDraftAttachments,
  serializeDraftAttachments,
} from '../attachment-draft'

test('attachment bytes encode to standard base64 for every padding length', () => {
  const encode = (text: string): string => bytesToBase64(new TextEncoder().encode(text))
  expect(encode('')).toBe('')
  expect(encode('f')).toBe('Zg==')
  expect(encode('fo')).toBe('Zm8=')
  expect(encode('foo')).toBe('Zm9v')
  expect(encode('hello')).toBe('aGVsbG8=')
  /* 非 ASCII 按 UTF-8 字节编码，不是按 UTF-16 码元。 */
  expect(encode('你好')).toBe('5L2g5aW9')
  expect(encode('😀')).toBe('8J+YgA==')
})

test('attachment bytes survive chunk boundaries at 12 KB groups', () => {
  const bytes = new Uint8Array(12_289)
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 251
  const encoded = bytesToBase64(bytes)
  expect(encoded.length % 4).toBe(0)
  expect(encoded.startsWith('AAECAwQFBgcICQoLDA0ODxAREhMU')).toBe(true)
  const tail = atobBytes(encoded.slice(-8))
  expect(Array.from(tail)).toEqual(Array.from(bytes.slice(-4)))
  expect(MAX_DRAFT_ATTACHMENT_BYTES).toBe(50 * 1024 * 1024)
})

function atobBytes(text: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const out: number[] = []
  for (let i = 0; i < text.length; i += 4) {
    const n =
      (alphabet.indexOf(text[i] ?? 'A') << 18) |
      (alphabet.indexOf(text[i + 1] ?? 'A') << 12) |
      ((text[i + 2] === '=' ? 0 : alphabet.indexOf(text[i + 2] ?? 'A')) << 6) |
      (text[i + 3] === '=' ? 0 : alphabet.indexOf(text[i + 3] ?? 'A'))
    out.push((n >> 16) & 255, (n >> 8) & 255, n & 255)
  }
  while (text.endsWith('=')) {
    out.pop()
    text = text.slice(0, -1)
  }
  return new Uint8Array(out)
}
test('dropped file URIs become local paths for Core importPaths', () => {
  expect(fileUriToPath('file:///C:/Windows/win.ini')).toBe('C:/Windows/win.ini')
  expect(fileUriToPath('file:///C:/Users/foo/%E4%B8%AD%E6%96%87/a%20b.txt')).toBe('C:/Users/foo/中文/a b.txt')
  expect(fileUriToPath('file://localhost/C:/repo/a.zip')).toBe('C:/repo/a.zip')
  expect(fileUriToPath('file://server/share/a.txt')).toBe('//server/share/a.txt')
  expect(fileUriToPath('https://example.com/a.txt')).toBeNull()
  expect(fileUriToPath('not a uri')).toBeNull()
  expect(fileUriToPath('file://')).toBeNull()
})
test('draft attachment metadata persists without local preview bytes and parses back defensively', () => {
  const drafts = new Map<string, readonly DraftAttachmentView[]>([
    [
      '@home',
      [
        {
          id: 'a1',
          name: 'photo.png',
          mime: 'image/png',
          size: 123,
          kind: 'image',
          previewUrl: null,
          previewData: 'data:image/png;base64,AAAA',
          sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        {
          id: 'a2',
          name: 'notes.pdf',
          mime: 'application/pdf',
          size: 456,
          kind: 'file',
          previewUrl: null,
          sha256: 'not-a-hash',
        },
      ],
    ],
    ['empty', []],
  ])
  const saved = serializeDraftAttachments(drafts)
  expect(Object.keys(saved)).toEqual(['@home'])
  expect(JSON.stringify(saved)).not.toContain('previewData')
  expect(saved['@home']?.map((item) => item.id)).toEqual(['a1', 'a2'])

  const restored = parseDraftAttachments(saved)
  expect(Array.from(restored.keys())).toEqual(['@home'])
  expect(restored.get('@home')).toEqual([
    {
      id: 'a1',
      name: 'photo.png',
      mime: 'image/png',
      size: 123,
      kind: 'image',
      previewUrl: null,
      sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    },
    { id: 'a2', name: 'notes.pdf', mime: 'application/pdf', size: 456, kind: 'file', previewUrl: null },
  ])
  expect(parseDraftAttachments(null).size).toBe(0)
  expect(parseDraftAttachments([1, 2]).size).toBe(0)
  expect(
    parseDraftAttachments({
      '@home': 'bad',
      t1: [
        { id: '', name: 'x' },
        { id: 'ok', name: 'a.txt', mime: 'text/plain', size: 1, kind: 'file', previewUrl: null },
      ],
    }).get('t1')?.length,
  ).toBe(1)
})
test('draft owner refs collect unique ids across home and threads and drop missing ones', () => {
  const photo: DraftAttachmentView = {
    id: 'a1',
    name: 'p.png',
    mime: 'image/png',
    size: 1,
    kind: 'image',
    previewUrl: null,
  }
  const note: DraftAttachmentView = {
    id: 'a2',
    name: 'n.txt',
    mime: 'text/plain',
    size: 2,
    kind: 'file',
    previewUrl: null,
  }
  const other: DraftAttachmentView = {
    id: 'a3',
    name: 'x.pdf',
    mime: 'application/pdf',
    size: 3,
    kind: 'file',
    previewUrl: null,
  }
  const drafts = new Map<string, readonly DraftAttachmentView[]>([
    ['@home', [photo, note]],
    ['t1', [note, other]],
    ['empty', []],
  ])
  expect(collectDraftAttachmentIds(drafts)).toEqual(['a1', 'a2', 'a3'])
  expect(collectDraftAttachmentIds(new Map())).toEqual([])
  const pruned = dropMissingDraftAttachments(
    [
      { key: '@home', attachments: [photo, note] },
      { key: 't1', attachments: [other] },
    ],
    ['a1', 'a3'],
  )
  expect(Array.from(pruned.keys())).toEqual(['@home'])
  expect(pruned.get('@home')?.map((item) => item.id)).toEqual(['a2'])
})

test('restored draft images get previewData from the sha256-backed blob reader', async () => {
  const sha = 'b'.repeat(64)
  const withSha: DraftAttachmentView = {
    id: 'a1',
    name: 'p.png',
    mime: 'image/png',
    size: 10,
    kind: 'image',
    previewUrl: null,
    sha256: sha,
  }
  const noSha: DraftAttachmentView = {
    id: 'a2',
    name: 'q.png',
    mime: 'image/png',
    size: 10,
    kind: 'image',
    previewUrl: null,
  }
  const drafts = new Map<string, readonly DraftAttachmentView[]>([['t1', [withSha, noSha]]])
  const called: string[] = []
  const hydrated = await hydrateDraftAttachmentPreviews(drafts, async (attachment) => {
    called.push(attachment.id)
    return attachment.id === 'a1' ? 'data:image/png;base64,AA==' : undefined
  })
  expect(called).toEqual(['a1'])
  expect(hydrated.get('t1')?.[0]?.previewData).toBe('data:image/png;base64,AA==')
  expect(hydrated.get('t1')?.[1]).toBe(noSha)
  expect(hydrated).not.toBe(drafts)
  /* 什么都不用补时返回原 map，不改引用（外层据此判断是否 set）。 */
  const unchanged = await hydrateDraftAttachmentPreviews(new Map([['t1', [noSha]]]), async () => undefined)
  expect(unchanged.get('t1')).toEqual([noSha])
})
