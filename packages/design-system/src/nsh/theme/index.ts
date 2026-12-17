import { pixelRatio } from 'nsh'

export function hairline(): number {
  return 1 / pixelRatio()
}
