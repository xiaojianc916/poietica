import { describe, expect, test } from 'bun:test'
import type { QueueAttachmentView, QueueItemView, QueueRow } from '../queue-model'
import { nextLayer, queueCaption, queueRows, queueView, withdrawnOf } from '../queue-model'

const image: QueueAttachmentView = {
  id: 'a1',
  name: 'shot.png',
  mime: 'image/png',
  size: 10,
  kind: 'image',
  previewUrl: 'poietica-asset://attachment/sha?mime=image%2Fpng',
  previewData: 'blob:shot',
}

const file: QueueAttachmentView = {
  id: 'a2',
  name: 'report.pdf',
  mime: 'application/pdf',
  size: 20,
  kind: 'file',
  previewUrl: null,
}

function item(
  id: string,
  text: string,
  deliverAs: 'steer' | 'followUp',
  attachments: readonly QueueAttachmentView[] = [],
): QueueItemView {
  return { id, text, deliverAs, createdAt: 1, attachments }
}

describe('排队条视图模型', () => {
  test('插话排在排队之前并连续编号，最后一条标 last', () => {
    const rows = queueRows([item('f1', '等这轮完', 'followUp'), item('s1', '插一句', 'steer', [image])])
    expect(rows.map((row) => [row.id, row.tier, row.deliverAs, row.ordinal, row.last])).toEqual([
      ['s1', '插话', 'steer', 1, false],
      ['f1', '排队', 'followUp', 2, true],
    ])
    expect(rows[0]?.images).toEqual([{ id: 'a1', name: 'shot.png', previewData: 'blob:shot' }])
  })

  test('只带附件时正文位给弱化摘要，文件只列文件名', () => {
    expect(queueCaption('', [image, file])).toBe('1\u00A0张图片、1\u00A0个文件')
    expect(queueCaption('   ', [image, image])).toBe('2\u00A0张图片')
    expect(queueCaption('说一句', [image])).toBeNull()
    const rows = queueRows([item('f1', '', 'followUp', [image, file])])
    expect(rows[0]?.caption).toBe('1\u00A0张图片、1\u00A0个文件')
    expect(rows[0]?.files).toEqual(['report.pdf'])
  })

  test('换层只在插话与排队之间切换，再点一次收回缺省', () => {
    expect(nextLayer('followUp', 'steer')).toBe('steer')
    expect(nextLayer('steer', 'steer')).toBe('followUp')
    expect(nextLayer(undefined, 'steer')).toBeNull()
  })

  test('搬动期间快照里暂时没有那一条时仍按原行显示，回到快照后不重复', () => {
    const rows = queueRows([item('f1', '搬动中', 'followUp')])
    const moving: QueueRow = rows[0]!
    expect(queueView([], moving).map((row) => [row.id, row.ordinal, row.last])).toEqual([['f1', 1, true]])
    expect(queueView([{ ...moving, id: 's1', deliverAs: 'steer' }], moving)).toHaveLength(1)
  })

  test('撤回交回正文与附件原样', () => {
    const source = item('f1', '带图的排队', 'followUp', [image, file])
    expect(withdrawnOf(source)).toEqual({ text: '带图的排队', attachments: [image, file] })
  })
})
