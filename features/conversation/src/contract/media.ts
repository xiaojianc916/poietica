export const MEDIA_ASSET_HOST = 'media'

export function mediaAssetUrl(sha256: string, mediaType: string): string {
  return `poietica-asset://${MEDIA_ASSET_HOST}/${sha256}?mime=${encodeURIComponent(mediaType)}`
}
