/*
 * M0/S2 spike：只验证外壳几何与原生能力，不是产品界面。
 * 颜色取自 Electron 运行时的 getComputedStyle，M1 会全部换成 nsh theme 令牌。
 */

export const COLORS = {
  chrome: '#f3f3f3',
  background: 'oklch(100% 0 0)',
  foreground: 'oklch(19% .01 90)',
  mutedForeground: 'oklch(47% .012 90)',
  divider: '#e0e0e0',
  sidebarAccent: '#e7e8e8',
  primary: 'oklch(55% .19 255)',
  primaryForeground: 'oklch(99% 0 0)',
  destructive: 'oklch(56% .22 28)',
  success: 'oklch(57% .16 145)',
  white: '#ffffff',
} as const

export const GEOMETRY = {
  chromeHeight: 36,
  cardGap: 8,
  cardRadius: 16,
  sidebarWidth: 280,
  toggleSize: 28,
  toggleLead: 10,
  toggleGap: 2,
  windowMinWidth: 44,
  windowCloseWidth: 48,
} as const
