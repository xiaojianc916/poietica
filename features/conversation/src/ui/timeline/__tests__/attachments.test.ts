import { describe, expect, test } from 'bun:test'
import { attachmentViewsOf, withAttachmentViews } from '../attachments'
import { applyEvent, mergeOlderState, stateFromPage } from '../events'
import type { AttachmentJSON, PageJSON, UserRow } from '../model'

const IMAGE_SHA = 'a'.repeat(64)
const OLD_SHA = 'b'.repeat(64)

function attachment(attachmentId: string, overrides: Partial<AttachmentJSON> = {}): AttachmentJSON {
  return {
    attachmentId,
    mediaType: 'image/png',
    source: { kind: 'blob', sha256: IMAGE_SHA },
    ...overrides,
  }
}

function pageWith(attachments: readonly AttachmentJSON[], attachmentIds: readonly string[]): PageJSON {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '看看这张图',
        attachmentIds,
        steps: [],
      },
    ],
    attachments,
  }
}

describe('对话图片附件恢复', () => {
  test('页面附件元数据随快照进入时间线状态', () => {
    const image = attachment('live#0')
    const state = stateFromPage(pageWith([image], ['live#0']))
    expect(state.attachments.get('live#0')).toEqual(image)
  })

  test('用户消息行保留引擎附件 id，供重开会话后重新解析', () => {
    const state = stateFromPage(pageWith([attachment('live#0')], ['live#0']))
    const user = state.rows[0] as UserRow
    expect(user.kind).toBe('user')
    expect(user.attachmentIds).toEqual(['live#0'])
  })

  test('按附件 id 与内容 sha256 解析出可显示的图片与文件', () => {
    const image = attachment('live#0')
    const file: AttachmentJSON = {
      attachmentId: 'live#f0',
      mediaType: 'application/octet-stream',
      name: 'notes.txt',
    }
    const state = stateFromPage(pageWith([image, file], ['live#0', 'live#f0', 'missing']))
    const user = state.rows[0] as UserRow
    const views = attachmentViewsOf(user.attachmentIds, state.attachments, (sha256) =>
      sha256 === IMAGE_SHA ? 'blob:image-preview' : undefined,
    )
    expect(views).toEqual([
      { id: 'live#0', name: '', kind: 'image', previewData: 'blob:image-preview' },
      { id: 'live#f0', name: 'notes.txt', kind: 'file' },
    ])
    const attached = withAttachmentViews(user, views)
    expect(attached.images).toEqual([{ name: '', previewData: 'blob:image-preview' }])
    expect(attached.files).toEqual([{ name: 'notes.txt', meta: '' }])
  })

  test('合并更早一页时保留两侧的附件元数据', () => {
    const current = stateFromPage(pageWith([attachment('live#0')], ['live#0']))
    const older = stateFromPage(
      pageWith([attachment('old#0', { source: { kind: 'blob', sha256: OLD_SHA } })], ['old#0']),
    )
    const merged = mergeOlderState(current, older)
    expect(merged.attachments.get('live#0')).toEqual(attachment('live#0'))
    expect(merged.attachments.get('old#0')).toEqual(attachment('old#0', { source: { kind: 'blob', sha256: OLD_SHA } }))
  })

  test('实时 attachment.added 事件补齐附件元数据', () => {
    const state = applyEvent(stateFromPage(pageWith([], [])), {
      type: 'attachment.added',
      durability: 'committed',
      attachment: attachment('live#0'),
    })
    expect(state.attachments.get('live#0')).toEqual(attachment('live#0'))
  })
})
