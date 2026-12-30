import { effect, Image, linkedSignal, Scroll, signal, Text, token, View } from 'nsh'
import { TextView, type TextViewCodeBlock, type TextViewImage, type TextViewProps } from 'nsh/base'
import { Button } from 'nsh-ui'
import { copyFeedback } from './copy-feedback'
import { Icon } from './icon'
import { textSelectionMenu } from './selection-menu'

const PROSE_SIZE = 14
const PROSE_LINE_HEIGHT = 23.1
const PROSE_FLOW = 9.8
const PROSE_FLOW_HEADING = 13.72
const PROSE_LINE_TIGHT = 1.25
const PROSE_TABLE_SIZE = 13
const CODE_BLOCK_MAX = 512
const PREVIEW_MAX_WIDTH_RATIO = 0.5
const PREVIEW_MAX_HEIGHT = 360

export interface MarkdownProseProps {
  readonly markdown: string
  readonly testID?: string
  readonly selectable?: boolean
  readonly streaming?: boolean
  readonly onImagePress?: TextViewProps['onImagePress']
  readonly onLinkPress?: TextViewProps['onLinkPress']
}

const STREAMING_OPTIONS = { streaming: true }
const STATIC_OPTIONS = { streaming: false }

export function MarkdownProse(props: MarkdownProseProps) {
  const menu = textSelectionMenu()
  return (
    <TextView
      testID={props.testID}
      markdown={props.markdown}
      selectable={props.selectable === true}
      options={props.streaming === true ? STREAMING_OPTIONS : STATIC_OPTIONS}
      renderCodeBlock={props.selectable === true ? renderOuterMenuCodeBlock : renderOwnMenuCodeBlock}
      renderImage={props.onImagePress === undefined ? undefined : renderMarkdownPreviewImage}
      onImagePress={props.onImagePress}
      onLinkPress={props.onLinkPress}
      ref={menu.ref}
      contextMenu={props.selectable === true ? menu.contextMenu : undefined}
      onContextMenuSelect={props.selectable === true ? menu.onContextMenuSelect : undefined}
      styles={markdownProseStyles()}
    />
  )
}

function renderOuterMenuCodeBlock(code: TextViewCodeBlock) {
  return <MarkdownCodeBlock code={code} menu={false} />
}

function renderOwnMenuCodeBlock(code: TextViewCodeBlock) {
  return <MarkdownCodeBlock code={code} menu />
}

function renderMarkdownPreviewImage(image: TextViewImage) {
  return <MarkdownPreviewImage image={image} />
}

function MarkdownPreviewImage(props: { readonly image: TextViewImage }) {
  const available = signal(0)
  const natural = signal<{ readonly width: number; readonly height: number } | null>(null)
  const failed = linkedSignal<boolean>(() => {
    void props.image.src
    return false
  })

  effect(() => {
    const src = props.image.src
    let active = true
    void Image.getSize(src).then(
      (size) => {
        if (!active) return
        natural.set({ width: size.width, height: size.height })
      },
      () => {
        if (active) failed.set(true)
      },
    )
    return () => {
      active = false
    }
  })

  const imageSize = (): { readonly width: number; readonly height: number } | null => {
    const size = natural()
    const width = available()
    if (size === null || size.width <= 0 || size.height <= 0 || width <= 0) return null
    const scale = Math.min(1, (width * PREVIEW_MAX_WIDTH_RATIO) / size.width, PREVIEW_MAX_HEIGHT / size.height)
    return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) }
  }

  return (
    <View
      style={{ width: '100%', alignItems: 'flex-start' }}
      onLayout={(event) => available.set(event.bounds.size.width)}
    >
      {failed() ? (
        <Text style={{ fontSize: PROSE_SIZE, lineHeight: PROSE_LINE_HEIGHT, color: token('cp-ink-subtle') }}>
          {props.image.alt ?? ''}
        </Text>
      ) : imageSize() === null ? null : (
        <Image
          src={props.image.src}
          accessibilityLabel={props.image.alt ?? '图片'}
          onError={() => failed.set(true)}
          style={{
            width: imageSize()?.width ?? 0,
            height: imageSize()?.height ?? 0,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            outlineWidth: 1,
            outlineColor: token('divider-subtle'),
            outlineOffset: -1,
            backgroundColor: token('cp-timeline-output-surface'),
          }}
        />
      )}
    </View>
  )
}

export function markdownProseStyles() {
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
      color: token('cp-ink-subtle'),
    },
    heading5: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      color: token('cp-ink-subtle'),
    },
    heading6: {
      fontSize: '1em' as const,
      lineHeight: PROSE_SIZE * PROSE_LINE_TIGHT,
      color: token('cp-ink-subtle'),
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
    listMarker: { color: token('cp-ink-subtle') },
    blockquote: {
      marginTop: 0,
      marginBottom: 0,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: PROSE_SIZE * 0.875,
      paddingRight: 0,
      borderLeftWidth: 2,
      borderLeftColor: token('divider-subtle'),
      color: token('cp-ink-subtle'),
      fontStyle: 'normal' as const,
      gap: PROSE_FLOW,
    },
    rule: {
      marginTop: PROSE_FLOW_HEADING - PROSE_FLOW,
      marginBottom: 0,
      height: 1,
      borderWidth: 0,
      backgroundColor: token('divider-subtle'),
    },
    code: {
      fontFamily: token('font-mono'),
      fontSize: '0.875em' as const,
      backgroundColor: token('cp-timeline-inline-code-surface'),
      borderRadius: token('radius-sm'),
      borderCurve: 'continuous' as const,
      paddingHorizontal: 4,
      paddingVertical: 1,
    },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: token('radius-xl'),
      borderCurve: 'continuous' as const,
      padding: 0,
      backgroundColor: token('code-block-surface'),
    },
    codeBlockCode: {
      fontFamily: token('font-mono'),
      fontSize: PROSE_TABLE_SIZE,
      lineHeight: PROSE_TABLE_SIZE * 1.5,
    },
    table: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: token('radius-md'),
      borderCurve: 'continuous' as const,
      backgroundColor: 'transparent',
      fontSize: PROSE_TABLE_SIZE,
      lineHeight: PROSE_TABLE_SIZE * 1.65,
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
      borderTopColor: token('divider-subtle'),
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
      fontSize: PROSE_TABLE_SIZE,
      textAlign: 'start' as const,
    },
    tableHeaderCell: {
      paddingTop: (36 - PROSE_TABLE_SIZE * 1.65) / 2,
      paddingBottom: (36 - PROSE_TABLE_SIZE * 1.65) / 2,
      paddingLeft: 12,
      paddingRight: 12,
      borderWidth: 0,
      fontSize: PROSE_TABLE_SIZE,
      fontWeight: '600' as const,
      textAlign: 'start' as const,
    },
    image: {
      borderRadius: token('radius-md'),
      borderCurve: 'continuous' as const,
    },
  }
}

function MarkdownCodeBlock(props: { readonly code: TextViewCodeBlock; readonly menu: boolean }) {
  const { copied, copy } = copyFeedback(1500)
  const menu = textSelectionMenu()

  return (
    <View
      testID="code-block"
      style={{
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous' as const,
        backgroundColor: token('code-block-surface'),
        overflow: 'hidden',
      }}
    >
      <View
        testID="code-block-header"
        style={{
          height: 24,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 12,
          paddingRight: 8,
          backgroundColor: 'transparent',
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 24, color: token('cp-ink-subtle') }}>{props.code.language ?? ''}</Text>
        <View style={{ flex: 1 }} />
        <Button
          testID="code-block-copy"
          variant="ghost"
          size="xs"
          iconOnly
          accessibilityLabel={copied() ? '已复制' : '复制代码'}
          onPress={() => copy(props.code.code)}
          class="size-5 p-0"
        >
          <Icon name={copied() ? 'Check' : 'Copy'} color={token('cp-ink-subtle')} size={14} />
        </Button>
      </View>
      <Scroll style={{ maxHeight: CODE_BLOCK_MAX }}>
        <View style={{ padding: 12 }}>
          <TextView
            document={{
              blocks: [
                {
                  type: 'codeBlock',
                  code: props.code.code,
                  ...(props.code.language === undefined ? {} : { language: props.code.language }),
                },
              ],
            }}
            selectable
            ref={menu.ref}
            contextMenu={props.menu ? menu.contextMenu : undefined}
            onContextMenuSelect={props.menu ? menu.onContextMenuSelect : undefined}
            codeBlockLanguageLabel={false}
            codeBlockScrollbar={false}
            styles={codeOnlyStyles()}
          />
        </View>
      </Scroll>
    </View>
  )
}

function codeOnlyStyles() {
  return {
    root: { fontFamily: token('font-mono'), fontSize: PROSE_TABLE_SIZE, lineHeight: PROSE_TABLE_SIZE * 1.5 },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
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
      fontSize: PROSE_TABLE_SIZE,
      lineHeight: PROSE_TABLE_SIZE * 1.5,
    },
  }
}
