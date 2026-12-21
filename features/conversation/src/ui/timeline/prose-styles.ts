import { token } from 'nsh'

const PROSE_SIZE = 13
const PROSE_LINE_HEIGHT = PROSE_SIZE * 1.65
const PROSE_FLOW = PROSE_SIZE * 0.7
const PROSE_FLOW_HEADING = PROSE_FLOW * 1.4
const PROSE_LINE_TIGHT = 1.25

export function toolProseStyles() {
  return {
    root: {
      fontSize: PROSE_SIZE,
      lineHeight: PROSE_LINE_HEIGHT,
      letterSpacing: 0,
      color: token('cp-timeline-body-ink'),
      gap: PROSE_FLOW,
    },
    paragraph: { marginTop: 0, marginBottom: 0 },
    heading: {
      marginTop: PROSE_FLOW_HEADING - PROSE_FLOW,
      marginBottom: 0,
      fontWeight: '600' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      letterSpacing: 0,
    },
    heading1: {
      fontSize: '1.231em' as const,
      lineHeight: PROSE_SIZE * 1.231 * PROSE_LINE_TIGHT,
    },
    heading2: {
      fontSize: '1.077em' as const,
      lineHeight: PROSE_SIZE * 1.077 * PROSE_LINE_TIGHT,
    },
    heading3: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
    },
    heading4: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      color: token('cp-timeline-quiet-text'),
    },
    heading5: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      color: token('cp-timeline-quiet-text'),
    },
    heading6: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      color: token('cp-timeline-quiet-text'),
    },
    strong: { fontWeight: '600' as const },
    link: {
      color: token('cp-timeline-link-ink'),
      fontWeight: 500,
      textDecorationLine: 'underline' as const,
      textDecorationStyle: 'dashed' as const,
      textDecorationColor: token('cp-timeline-link-ink'),
      textDecorationThickness: 'from-font' as const,
      textUnderlineOffset: PROSE_SIZE * 0.15,
    },
    list: {
      marginTop: 0,
      marginBottom: 0,
      gap: PROSE_SIZE * 0.25,
    },
    listItem: {},
    listMarker: { color: token('cp-timeline-quiet-text') },
    blockquote: {
      marginTop: 0,
      marginBottom: 0,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: PROSE_SIZE * 0.875,
      paddingRight: 0,
      borderLeftWidth: 2,
      borderLeftColor: token('cp-hairline'),
      color: token('cp-timeline-quiet-text'),
      fontStyle: 'normal' as const,
      gap: PROSE_FLOW,
    },
    rule: {
      marginTop: PROSE_FLOW_HEADING - PROSE_FLOW,
      marginBottom: 0,
      height: 1,
      borderWidth: 0,
      backgroundColor: token('cp-hairline'),
    },
    code: {
      fontFamily: token('font-mono'),
      fontSize: '0.875em' as const,
      backgroundColor: token('cp-hover'),
      borderRadius: token('radius-sm'),
      borderCurve: 'continuous' as const,
      paddingHorizontal: 4,
      paddingVertical: 1,
    },
    codeBlock: {
      margin: 0,
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      backgroundColor: 'transparent',
    },
    codeBlockScroll: { padding: 0, margin: 0, backgroundColor: 'transparent' },
    codeBlockCode: {
      padding: 0,
      margin: 0,
      fontFamily: token('font-mono'),
      fontSize: PROSE_SIZE,
      lineHeight: PROSE_SIZE * 1.5,
    },
    table: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: token('radius-md'),
      borderCurve: 'continuous' as const,
      backgroundColor: 'transparent',
      fontSize: PROSE_SIZE,
      lineHeight: PROSE_LINE_HEIGHT,
    },
    tableScroll: {
      borderWidth: 0,
      borderRadius: token('radius-md'),
      borderCurve: 'continuous' as const,
      backgroundColor: 'transparent',
    },
    tableGrid: {
      borderWidth: 0,
      backgroundColor: 'transparent',
    },
    tableHead: {
      borderTopWidth: 0,
      backgroundColor: 'transparent',
    },
    tableRow: {
      borderTopWidth: 1,
      borderTopColor: token('cp-hairline'),
      borderLeftWidth: 0,
      borderRightWidth: 0,
      borderBottomWidth: 0,
      backgroundColor: 'transparent',
    },
    tableCell: {
      paddingTop: 8,
      paddingBottom: 8,
      paddingLeft: 12,
      paddingRight: 12,
      borderWidth: 0,
      fontSize: PROSE_SIZE,
      textAlign: 'start' as const,
    },
    tableHeaderCell: {
      paddingTop: (36 - PROSE_LINE_HEIGHT) / 2,
      paddingBottom: (36 - PROSE_LINE_HEIGHT) / 2,
      paddingLeft: 12,
      paddingRight: 12,
      borderWidth: 0,
      fontSize: PROSE_SIZE,
      fontWeight: '600' as const,
      textAlign: 'start' as const,
    },
    image: { borderRadius: token('radius-md'), borderCurve: 'continuous' as const },
  }
}
