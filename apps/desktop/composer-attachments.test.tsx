import { expect, open, test } from 'nsh/test'

test('composer attachment tray adds, removes and sends an attachment-only message', async () => {
  const app = await open('./src/spikes/composer-attachments-app.tsx')
  await app.setViewport(820, 800)
  await app.waitUntil(() => app.layout('id:composer-editor') !== null, { timeout: 10000 })
  expect(app.layout('id:composer-attachments')).toBeNull()

  await app.press('id:composer-attach-add')
  await app.waitUntil(() => app.layout('id:composer-attachment-att-pdf') !== null, { timeout: 5000 })
  expect(app.layout('id:composer-attachment-att-png')).not.toBeNull()
  expect(app.texts()).toContain('notes.pdf')
  expect(app.texts()).toContain('chart.png')
  await app.press('id:composer-attachment-preview-att-png')
  await app.waitUntil(() => app.layout('id:composer-image-preview') !== null, { timeout: 5000 })
  await app.press('id:composer-image-preview-close')
  await app.waitUntil(() => app.layout('id:composer-image-preview') === null, { timeout: 5000 })
  expect(app.layout('id:composer-attachment-att-png')).not.toBeNull()
  await app.press('id:composer-attachment-remove-att-png')
  await app.waitUntil(() => app.layout('id:composer-attachment-att-png') === null, { timeout: 5000 })
  expect(app.layout('id:composer-attachment-att-pdf')).not.toBeNull()
  await app.press('id:composer-submit')
  await app.waitUntil(() => app.texts().includes('已发送::1'), { timeout: 5000 })
  expect(app.layout('id:composer-attachments')).toBeNull()

  await app.paste('id:composer-editor', { files: ['C:/Windows/win.ini'] })
  await app.waitUntil(() => app.layout('id:composer-attachment-paste-file-0') !== null, { timeout: 5000 })
  expect(app.texts().some((text) => text.toLowerCase().includes('win.ini'))).toBe(true)

  await app.dropFiles('id:composer', ['file:///C:/Windows/system.ini'])
  await app.waitUntil(() => app.layout('id:composer-attachment-drop-0') !== null, { timeout: 5000 })
  expect(app.texts()).toContain('system.ini')
}, 60_000)
