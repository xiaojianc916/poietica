import { color } from '@poietica/design-system/nsh'

export const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

/** 抽屉里的 Markdown：比回答小一档，围栏不画框（tool-prose-overrides 的同一条规则）。 */
export function toolProseStyles() {
  return {
    root: { fontSize: 13, lineHeight: 19.5, color: color('cp-timeline-body-ink') },
    paragraph: { marginTop: 0 },
    heading: { marginTop: 0, fontWeight: '600' as const },
    code: {
      fontFamily: MONO,
      fontSize: '0.857em' as const,
      backgroundColor: color('cp-hover'),
      borderRadius: 4,
      paddingHorizontal: 4,
    },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      backgroundColor: 'transparent',
    },
    codeBlockScroll: { padding: 0, margin: 0, backgroundColor: 'transparent' },
    codeBlockCode: { padding: 0, margin: 0, fontFamily: MONO, fontSize: 13, lineHeight: 19.5 },
  }
}
