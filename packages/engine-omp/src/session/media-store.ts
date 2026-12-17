import { BlobStore } from '@oh-my-pi/pi-coding-agent/session/blob-store'
import { imageBytesOf, type MediaRef } from '../projector/media'

export function blobMediaRef(blobsDir: string): MediaRef {
  const store = new BlobStore(blobsDir)
  const known = new WeakMap<object, { readonly data: string; readonly sha256: string }>()
  return (image) => {
    const hit = known.get(image)
    if (hit !== undefined && hit.data === image.data) return hit.sha256
    const { hash } = store.putSync(imageBytesOf(image.data))
    known.set(image, { data: image.data, sha256: hash })
    return hash
  }
}
