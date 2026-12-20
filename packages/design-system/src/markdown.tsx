import { Scroll, Text, token, View } from 'nsh'
import { TextView, type TextViewCodeBlock, type TextViewProps } from 'nsh/base'
import { copyFeedback } from './copy-feedback'
import { Icon } from './icon'
import { Pressable } from './pressable'

export interface MarkdownProseProps {
  readonly markdown: string
  readonly testID?: string
  readonly selectable?: boolean
  readonly streaming?: boolean
  readonly onImagePress?: TextViewProps['onImagePress']
}

export function MarkdownProse(props: MarkdownProseProps) {
  return (
    <TextView
      testID={props.testID}
      markdown={props.markdown}
      selectable={props.selectable === true}
      options={{ streaming: props.streaming === true }}
      renderCodeBlock={(code) => <MarkdownCodeBlock code={code} />}
      onImagePress={props.onImagePress}
      styles={markdownProseStyles()}
    />
  )
}

export function markdownProseStyles() {
  return {
    root: { fontSize: 14, lineHeight: 23.1, color: token('cp-timeline-body-ink') },
    paragraph: { marginTop: 9.8 },
    heading: { marginTop: 13.7, fontWeight: '600' as const },
    heading1: { fontSize: '1.231em' as const, lineHeight: 21.5 },
    heading2: { fontSize: '1.077em' as const, lineHeight: 18.8 },
    heading3: { fontSize: '1em' as const, lineHeight: 17.5 },
    strong: { fontWeight: '600' as const, color: token('cp-timeline-body-ink') },
    link: { color: token('cp-timeline-link-ink'), textDecorationLine: 'underline' as const },
    list: { marginTop: 9.8 },
    listItem: { marginTop: 0 },
    listMarker: { marginTop: 9.8, color: token('cp-timeline-quiet-text') },
    blockquote: {
      paddingLeft: 12.3,
      borderLeftWidth: 2,
      borderLeftColor: token('cp-hairline'),
      color: token('cp-timeline-quiet-text'),
    },
    code: {
      fontFamily: token('font-mono'),
      fontSize: '0.857em' as const,
      backgroundColor: token('cp-timeline-inline-code-surface'),
      borderRadius: 4,
      paddingHorizontal: 4,
    },
    codeBlock: {
      marginTop: 9.8,
      borderWidth: 1,
      borderColor: token('cp-edge'),
      borderRadius: token('radius-xl'),
      padding: 12,
      backgroundColor: token('cp-timeline-output-surface'),
    },
    codeBlockCode: {
      fontFamily: token('font-mono'),
      fontSize: 12,
      lineHeight: 19,
    },
    image: { borderRadius: token('radius-md') },
  }
}

const CODE_BLOCK_MAX = 512

function MarkdownCodeBlock(props: { readonly code: TextViewCodeBlock }) {
  const { copied, copy } = copyFeedback(1500)

  return (
    <View
      testID="code-block"
      style={{
        marginTop: 9.8,
        borderWidth: 1,
        borderColor: token('region-divider-color'),
        borderRadius: token('radius-xl'),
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
          backgroundColor: token('code-header-surface'),
          borderBottomWidth: 1,
          borderBottomColor: token('code-header-rule'),
        }}
      >
        <Text style={{ fontSize: 14, lineHeight: 24, color: token('cp-timeline-quiet-text') }}>
          {props.code.language ?? 'text'}
        </Text>
        <View style={{ flex: 1 }} />
        <Pressable
          testID="code-block-copy"
          accessibilityLabel={copied() ? '已复制' : '复制代码'}
          onPress={() => copy(props.code.code)}
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{ width: 20, height: 20, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name={copied() ? 'Check' : 'Copy'} color={token('cp-timeline-quiet-text')} size={14} />
        </Pressable>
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
    root: { fontFamily: token('font-mono'), fontSize: 13, lineHeight: 19.5 },
    codeBlock: {
      marginTop: 0,
      marginBottom: 0,
      borderWidth: 0,
      borderRadius: 0,
      padding: 0,
      backgroundColor: 'transparent',
    },
    codeBlockScroll: { padding: 0, margin: 0, backgroundColor: 'transparent' },
    codeBlockCode: { padding: 0, margin: 0, fontFamily: token('font-mono'), fontSize: 13, lineHeight: 19.5 },
  }
}
