import { z } from 'zod'

export const FileEntryKind = z.enum(['file', 'directory'])
export type FileEntryKind = z.infer<typeof FileEntryKind>

export const FileEntry = z.object({
  name: z.string(),
  path: z.string(),
  kind: FileEntryKind,
  ignored: z.boolean(),
})
export type FileEntry = z.infer<typeof FileEntry>

export const DirectoryListing = z.object({
  path: z.string(),
  entries: z.array(FileEntry),
  truncated: z.boolean(),
})
export type DirectoryListing = z.infer<typeof DirectoryListing>

const Stamp = {
  path: z.string(),
  size: z.number().int().nonnegative(),
  mtimeMs: z.number(),
}

export const TextEncoding = z.enum(['utf-8', 'utf-16le', 'utf-16be', 'lossy'])
export type TextEncoding = z.infer<typeof TextEncoding>

export const FileContent = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    ...Stamp,
    text: z.string(),
    encoding: TextEncoding,
    truncated: z.boolean(),
  }),
  z.object({ kind: z.literal('image'), ...Stamp, mime: z.string(), dataUrl: z.string().nullable() }),
  z.object({ kind: z.literal('binary'), ...Stamp }),
])
export type FileContent = z.infer<typeof FileContent>

export const LocatedFile = z.object({
  path: z.string(),
  absolutePath: z.string(),
  kind: FileEntryKind,
})
export type LocatedFile = z.infer<typeof LocatedFile>

export const FileSearchHit = z.object({ path: z.string() })
export type FileSearchHit = z.infer<typeof FileSearchHit>
