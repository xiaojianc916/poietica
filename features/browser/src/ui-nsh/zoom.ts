/*
 * 浏览器缩放档位与页面应用脚本（照旧面板：档位 -3…5，显示比例 1.2^level）。
 * nsh WebViewRef 没有原生 setZoomLevel，这里经 evaluate 设置页面根元素的 CSS zoom；
 * 页面自带的根 zoom 原值只在首次应用时记下，重置回 0 时恢复。
 */

export const ZOOM_MIN = -3
export const ZOOM_MAX = 5
export const ZOOM_STEP = 1

export function clampZoom(level: number): number {
  if (!Number.isFinite(level)) return 0
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(level)))
}

export function zoomFactor(level: number): number {
  return 1.2 ** clampZoom(level)
}

export function zoomPercent(level: number): number {
  return Math.round(zoomFactor(level) * 100)
}

/** 交给 WebViewRef.evaluate 的脚本：设置/恢复根元素 zoom，返回 true 让结果始终是 JSON 布尔值。 */
export function zoomScript(level: number): string {
  const normalized = clampZoom(level)
  const factor = String(zoomFactor(normalized))
  return [
    '(function () {',
    '  const root = document.documentElement;',
    '  if (!root) return true;',
    '  if (window.__poieticaZoomOriginal === undefined) {',
    '    window.__poieticaZoomOriginal = {',
    "      value: root.style.getPropertyValue('zoom'),",
    "      priority: root.style.getPropertyPriority('zoom'),",
    '    };',
    '  }',
    '  const original = window.__poieticaZoomOriginal;',
    `  if (${String(normalized)} === 0) {`,
    "    if (original.value === '') root.style.removeProperty('zoom');",
    "    else root.style.setProperty('zoom', original.value, original.priority);",
    '  } else {',
    `    root.style.setProperty('zoom', '${factor}', 'important');`,
    '  }',
    '  return true;',
    '})()',
  ].join('\n')
}
