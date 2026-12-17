export type MediaRef = (image: { readonly data: string }) => string

export function imageBytesOf(data: string): Buffer {
  return Buffer.from(data, 'base64')
}

export function sha256Hex(bytes: Uint8Array): string {
  return Bun.SHA256.hash(bytes, 'hex')
}

export const hashMediaRef: MediaRef = (image) => sha256Hex(imageBytesOf(image.data))
