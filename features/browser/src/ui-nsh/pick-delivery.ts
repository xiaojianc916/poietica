import type { PickedElementView } from './picker-message'

export type { PickedElementView } from './picker-message'

/*
 * 拾取结果 → 草稿（照旧 Electron 的 `ui/pick-delivery.ts`）：
 * 报告作为 Markdown 附件入库、评论拼进正文、submission=send 才发出去。
 * 宿主适配（当前线程 / 入口页、附件库、发送）由调用方注入，这里只管顺序。
 */

export interface PickDeliveryHost {
  addReport(name: string, mime: string, bytes: Uint8Array): Promise<void>
  currentDraft(): string
  setDraft(text: string): void
  send(text: string): Promise<void>
  reportError(message: string, cause?: unknown): void
}

export function pickedReportName(elementType: string): string {
  const cleaned = elementType.trim().replace(/[\\/:*?"<>|]/gu, '-')
  return `${cleaned === '' ? 'element' : cleaned}.md`
}

export function pickedReportBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export async function deliverPickedElement(picked: PickedElementView, host: PickDeliveryHost): Promise<void> {
  try {
    await host.addReport(pickedReportName(picked.elementType), 'text/markdown', pickedReportBytes(picked.report))
    if (picked.comment !== '') {
      const current = host.currentDraft()
      host.setDraft(current === '' ? picked.comment : `${current}\n${picked.comment}`)
    }
    if (picked.submission === 'send') {
      const text = host.currentDraft()
      host.setDraft('')
      await host.send(text)
    }
  } catch (cause) {
    host.reportError('元素报告未能交付', cause)
  }
}
