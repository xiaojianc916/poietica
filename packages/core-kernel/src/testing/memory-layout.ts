import path from 'node:path'
import { type DataLayout, dataLayout } from '@poietica/runtime-layout'

export function memoryLayout(root: string): DataLayout {
  return dataLayout(path.resolve(root))
}
