import { z } from 'zod'

export const FAVICON_ASSET_HOST = 'browser-favicon'
export const FAVICON_URL = new RegExp(`^poietica-asset://${FAVICON_ASSET_HOST}/[a-f0-9]{64}$`)

export const BrowserTab = z.object({
  id: z.number().int().positive(),
  url: z.string().nullable(),
  title: z.string(),
  loading: z.boolean(),
  favicon: z.string().regex(FAVICON_URL).nullable(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  zoom: z.number(),
})
export const BrowserState = z.object({
  revision: z.number().int(),
  tabs: z.array(BrowserTab),
  activeTabId: z.number().int().nullable(),
  pickingTabId: z.number().int().nullable(),
  recentlyClosed: z.array(z.object({ url: z.string(), title: z.string() })).max(10),
  driven: z.boolean(),
})
export type BrowserTab = z.infer<typeof BrowserTab>
export type BrowserState = z.infer<typeof BrowserState>

export const PickedElement = z.object({
  tabId: z.number().int(),
  url: z.string(),
  submission: z.enum(['attach', 'send']),
  elementType: z.string().max(64),
  comment: z.string().max(2000),
  report: z.string().max(64_000),
})
export type PickedElement = z.infer<typeof PickedElement>

export const BLANK_PAGE = 'about:blank'
export const PICKER_WORLD = 999
export const PICKER_CALLBACK_HOST = 'pick.poietica.invalid'
