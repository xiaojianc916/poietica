import { expect, open, test } from 'nsh/test'

/*
 * 反向代理页：账号卡、积分条、签到文案、徽标、设为首选、反代组、登录对话框。
 */

test('workbuddy page', async () => {
  const app = await open('./src/spikes/workbuddy-app.tsx')
  await app.setViewport(800, 900)
  await app.waitUntil(() => app.texts().some((text) => text.includes('主账号')), { timeout: 10000 })

  const initial = app.texts().join(' | ')
  expect(initial).toContain('Pro')
  expect(initial).toContain('套餐积分 · 680 / 1000')
  expect(initial).toContain('今日已签到 +10 · 连续 3 天')
  expect(initial).toContain('读取失败')
  expect(initial).toContain('令牌已失效')
  expect(initial).toContain('积分尚未读取，点右上角刷新。')
  expect(initial).toContain('已注册为模型服务商')
  expect(initial).toContain('http://127.0.0.1:7788/v1')

  /* 账号动作的提示气泡：悬停「首选」按钮出现同文案的 Hint。 */
  await app.hover('id:workbuddy-preferred-a1')
  await app.waitUntil(() => app.texts().some((text) => text.trim() === '首选'), { timeout: 5000 })

  await app.press('label:设为首选')
  await app.waitUntil(() => app.texts().join(' | ').includes('preferred=a2'), { timeout: 5000 })

  await app.press('id:workbuddy-add')
  await app.waitUntil(() => app.layout('id:workbuddy-login') !== null, { timeout: 5000 })
  expect(app.texts().join(' | ')).toContain('https://workbuddy.example/oauth')
  await app.press('text:复制链接')
  await app.waitUntil(() => app.texts().some((text) => text.includes('已复制')), { timeout: 5000 })
  await app.wait(2500)
  await app.waitUntil(() => app.texts().some((text) => text.includes('复制链接')), { timeout: 5000 })
  await app.press('text:取消')
  await app.waitUntil(() => app.layout('id:workbuddy-login') === null, { timeout: 5000 })

  await app.press('id:workbuddy-account-a2 >> label:移除')
  await app.waitUntil(() => app.texts().some((text) => text.includes('移除 备用 Key？')), { timeout: 5000 })
  await app.press('text:取消')
}, 60_000)
