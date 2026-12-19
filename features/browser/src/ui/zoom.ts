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
