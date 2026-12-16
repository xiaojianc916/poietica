import { describe, expect, test } from 'bun:test'
import {
  deliverPickedElement,
  type PickDeliveryHost,
  type PickedElementView,
  pickedReportBytes,
  pickedReportName,
} from '../pick-delivery'

/*
 * 拾取结果 → 草稿的 NSH 版本：报告入库、评论追加正文、send 清正文并发送；失败只提示一次。
 */

const picked = (over: Partial<PickedElementView> = {}): PickedElementView => ({
  url: 'https://example.com/',
  submission: 'attach',
  elementType: 'button',
  comment: '改颜色',
  report: '# 所选元素',
  ...over,
})

interface Log {
  reports: { name: string; mime: string; bytes: Uint8Array }[]
  drafts: string[]
  sends: string[]
  errors: { message: string; cause?: unknown }[]
}

function harness(over: Partial<PickDeliveryHost> = {}): { host: PickDeliveryHost; log: Log } {
  const log: Log = { reports: [], drafts: [], sends: [], errors: [] }
  let draft = ''
  const host: PickDeliveryHost = {
    async addReport(name, mime, bytes) {
      log.reports.push({ name, mime, bytes })
    },
    currentDraft: () => draft,
    setDraft(text) {
      draft = text
      log.drafts.push(text)
    },
    async send(text) {
      log.sends.push(text)
    },
    reportError(message, cause) {
      log.errors.push({ message, cause })
    },
    ...over,
  }
  return { host, log }
}

describe('拾取报告名与字节', () => {
  test('名字跟着元素类型走并剔除非法字符，空类型回落 element', () => {
    expect(pickedReportName('button')).toBe('button.md')
    expect(pickedReportName('a/b:c')).toBe('a-b-c.md')
    expect(pickedReportName('  ')).toBe('element.md')
  })

  test('报告按 UTF-8 编码', () => {
    expect(new TextDecoder().decode(pickedReportBytes('# 标题\n中文'))).toBe('# 标题\n中文')
  })
})

describe('交付顺序', () => {
  test('attach：报告先入库，评论追加到已有草稿，不发送', async () => {
    const { host, log } = harness()
    host.setDraft('原草稿')
    await deliverPickedElement(picked(), host)
    expect(log.reports).toHaveLength(1)
    expect(log.reports[0]?.name).toBe('button.md')
    expect(log.reports[0]?.mime).toBe('text/markdown')
    expect(log.reports[0]?.bytes).toEqual(pickedReportBytes('# 所选元素'))
    expect(log.drafts).toEqual(['原草稿', '原草稿\n改颜色'])
    expect(log.sends).toEqual([])
    expect(log.errors).toEqual([])
  })

  test('send：空评论只入库，随后清空正文并把同一份正文发出去', async () => {
    const { host, log } = harness()
    host.setDraft('先写一句')
    await deliverPickedElement(picked({ submission: 'send', comment: '补一句' }), host)
    expect(log.drafts).toEqual(['先写一句', '先写一句\n补一句', ''])
    expect(log.sends).toEqual(['先写一句\n补一句'])
  })

  test('入库失败：不再改草稿也不发送，提示一次带原因', async () => {
    const { host, log } = harness({
      async addReport() {
        throw new Error('磁盘满了')
      },
    })
    await deliverPickedElement(picked({ submission: 'send' }), host)
    expect(log.drafts).toEqual([])
    expect(log.sends).toEqual([])
    expect(log.errors).toHaveLength(1)
    expect(log.errors[0]?.message).toBe('元素报告未能交付')
  })
})
