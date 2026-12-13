;(() => {
  const previous = document.getElementById('pixel-text-overlay')
  if (previous) previous.remove()
  const root = document.getElementById('root')
  if (root) root.style.visibility = 'hidden'
  document.documentElement.style.background = '#ffffff'
  document.body.style.margin = '0'
  document.body.style.background = '#ffffff'

  const stack = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const yahei = '"Microsoft YaHei UI", sans-serif'
  const cjk = '令牌画廊 · M0 几何核对'
  const latin = 'Poietica Semibold'
  const rows = [
    [19, 600, 26, stack, cjk],
    [19, 700, 26, stack, cjk],
    [19, 500, 26, stack, cjk],
    [19, 600, 26, yahei, cjk],
    [19, 700, 26, yahei, cjk],
    [19, 600, 26, stack, latin],
    [19, 700, 26, stack, latin],
    [12, 600, 17, stack, cjk],
  ]

  const overlay = document.createElement('div')
  overlay.id = 'pixel-text-overlay'
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;background:#ffffff;padding:24px;box-sizing:border-box;'
  for (const [size, weight, line, family, text] of rows) {
    const row = document.createElement('div')
    row.style.cssText = `height:${line}px;line-height:${line}px;font-family:${family};font-size:${size}px;font-weight:${weight};color:#1d1d1d;white-space:nowrap`
    row.textContent = text
    overlay.append(row)
  }
  document.body.append(overlay)
  const rect = overlay.getBoundingClientRect()
  return JSON.stringify({ width: rect.width, height: rect.height, dpr: devicePixelRatio })
})()
