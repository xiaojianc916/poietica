import { color, hairline, Icon, shadow } from '@poietica/design-system/nsh'
import { type JSX, Scroll, type Signal, signal, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import { documentPath, pathCrumbs, type SkillDocumentView } from './skill-document'

/*
 * 技能文档面板（照 extensions/src/ui/skill-document-pane.tsx 与 skill-document-pane.css）：
 * 右坞里画一份 SKILL.md，顶栏是路径面包屑 + Preview / Source 切换；预览是 frontmatter 事实表、
 * 告警与 Markdown 正文，源码是行号列 + 等宽原文。只属于设置里的「技能」页，随文档现开、没有标签条。
 */

export interface SkillDocumentPaneProps {
  readonly document: () => SkillDocumentView | undefined
}

type ViewMode = 'preview' | 'source'

const MODES: readonly { readonly value: ViewMode; readonly label: string }[] = [
  { value: 'preview', label: 'Preview' },
  { value: 'source', label: 'Source' },
]

const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'
const FACT_LABEL_WIDTH = 62

export function SkillDocumentPane(props: SkillDocumentPaneProps) {
  const mode = signal<ViewMode>('preview')
  const document = (): SkillDocumentView | undefined => props.document()
  const crumbs = () => pathCrumbs(documentPath(document()?.path ?? ''))
  const lastIndex = () => Math.max(0, crumbs().length - 1)

  return (
    <View
      testID="skill-document"
      style={{ flex: 1, minHeight: 0, flexDirection: 'column', backgroundColor: color('background') }}
    >
      {document() === undefined ? (
        <Text
          style={{
            paddingVertical: 18,
            paddingHorizontal: 14,
            fontSize: 11.5,
            lineHeight: 17.8,
            color: color('muted-foreground'),
          }}
        >
          还没有打开任何技能。
        </Text>
      ) : (
        <>
          <View
            style={{
              height: 34,
              flexShrink: 0,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              borderBottomWidth: hairline(),
              borderBottomColor: color('card-divider'),
            }}
          >
            <View
              accessibilityLabel="文件位置"
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                overflow: 'hidden',
              }}
            >
              <Each of={crumbs()} key={(crumb) => crumb.key}>
                {(crumb, index) => (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      flexShrink: index() === lastIndex() ? 0 : 1,
                      minWidth: index() === lastIndex() ? undefined : 0,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        lineHeight: 16.5,
                        numberOfLines: 1,
                        color: index() === lastIndex() ? color('foreground') : color('muted-foreground'),
                      }}
                    >
                      {crumb().label}
                    </Text>
                    {index() === lastIndex() ? null : (
                      <Text style={{ fontSize: 11, lineHeight: 16.5, opacity: 0.55, color: color('muted-foreground') }}>
                        ›
                      </Text>
                    )}
                  </View>
                )}
              </Each>
            </View>
            <ModeSwitch mode={mode} />
          </View>

          <Scroll style={{ flex: 1, minHeight: 0 }}>
            {mode() === 'source' ? (
              <SourceView markdown={() => document()?.markdown ?? ''} />
            ) : (
              <PreviewView document={document} />
            )}
          </Scroll>
        </>
      )}
    </View>
  )
}

function ModeSwitch(props: { readonly mode: Signal<ViewMode> }) {
  return (
    <View
      accessibilityLabel="查看方式"
      style={{
        flexShrink: 0,
        flexDirection: 'row',
        gap: 2,
        padding: 2,
        borderRadius: 7,
        backgroundColor: color('sunken'),
      }}
    >
      <Each of={MODES} key={(option) => option.value}>
        {(option) => {
          const active = () => props.mode() === option().value
          return (
            <View
              testID={`skill-document-mode-${option().value}`}
              role="button"
              accessibilityLabel={option().label}
              accessibilityState={{ pressed: active() }}
              onPress={() => props.mode.set(option().value)}
              focusVisibleStyle={{ boxShadow: `inset 0 0 0 2px ${color('ring')}` }}
              style={{
                paddingVertical: 2,
                paddingHorizontal: 8,
                borderRadius: 5,
                backgroundColor: active() ? color('background') : 'transparent',
                boxShadow: active() ? shadow('xs') : undefined,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 16.5,
                  color: active() ? color('foreground') : color('muted-foreground'),
                }}
              >
                {option().label}
              </Text>
            </View>
          )
        }}
      </Each>
    </View>
  )
}

function PreviewView(props: { readonly document: () => SkillDocumentView | undefined }) {
  const facts = () => props.document()?.facts
  const autoInvocable = () => facts()?.type !== 'flow' && facts()?.disableModelInvocation !== true
  const issues = () => facts()?.issues ?? []

  return (
    <View style={{ paddingTop: 12, paddingHorizontal: 14, paddingBottom: 28 }}>
      <FactRow label="名称">
        <Text style={factValueStyle()}>{facts()?.name ?? ''}</Text>
      </FactRow>
      <FactRow label="说明">
        <Text style={factValueStyle()}>{facts()?.description ?? '没有提供说明。'}</Text>
      </FactRow>
      <FactRow label="调用">
        <Text style={{ fontFamily: MONO, fontSize: 11, lineHeight: 17.25, color: color('foreground') }}>
          {`/skill:${facts()?.name ?? ''}`}
        </Text>
      </FactRow>
      <FactRow label="方式">
        <Text style={factValueStyle()}>{autoInvocable() ? '可手动调用，也可由模型调用' : '仅手动调用'}</Text>
      </FactRow>
      {facts()?.type === undefined ? null : (
        <FactRow label="类型">
          <Text style={{ fontFamily: MONO, fontSize: 11, lineHeight: 17.25, color: color('foreground') }}>
            {facts()?.type ?? ''}
          </Text>
        </FactRow>
      )}
      {facts()?.whenToUse === undefined ? null : (
        <FactRow label="适用场景">
          <Text style={factValueStyle()}>{facts()?.whenToUse ?? ''}</Text>
        </FactRow>
      )}

      {issues().length === 0 ? null : (
        <View
          role="alert"
          style={{
            flexDirection: 'row',
            gap: 7,
            marginTop: 12,
            paddingVertical: 9,
            paddingHorizontal: 10,
            borderRadius: 8,
            backgroundColor: `color-mix(in oklab, ${color('destructive')} 8%, transparent)`,
          }}
        >
          <Icon name="AlertTriangle" color={color('destructive')} size={14} />
          <Text style={{ flex: 1, fontSize: 11, lineHeight: 15.95, color: color('destructive') }}>
            {issues().join('；')}
          </Text>
        </View>
      )}

      {(facts()?.body ?? '') === '' ? null : (
        <View style={{ marginTop: 14 }}>
          <TextView testID="skill-document-prose" markdown={facts()?.body ?? ''} selectable styles={proseStyles()} />
        </View>
      )}
    </View>
  )
}

function FactRow(props: { readonly label: string; readonly children: JSX.Element }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        paddingVertical: 7,
        borderBottomWidth: hairline(),
        borderBottomColor: color('card-divider'),
      }}
    >
      <Text
        style={{
          width: FACT_LABEL_WIDTH,
          flexShrink: 0,
          fontSize: 11.5,
          lineHeight: 17.25,
          color: color('muted-foreground'),
        }}
      >
        {props.label}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }}>{props.children}</View>
    </View>
  )
}

function factValueStyle() {
  return { fontSize: 11.5, lineHeight: 17.25, color: color('foreground') }
}

function proseStyles() {
  const base = 14
  const headingLine = base * 1.25
  return {
    root: { fontSize: base, lineHeight: base * 1.65, color: color('foreground') },
    paragraph: { marginTop: base * 0.7, marginBottom: 0 },
    heading: { marginTop: base * 0.7 * 1.4, marginBottom: 0, fontWeight: '600' as const, lineHeight: headingLine },
    heading1: { fontSize: base * 1.231, lineHeight: base * 1.231 * 1.25 },
    heading2: { fontSize: base * 1.077, lineHeight: base * 1.077 * 1.25 },
    heading3: { fontSize: base, lineHeight: headingLine },
    heading4: { fontSize: base, lineHeight: headingLine },
    heading5: { fontSize: base, lineHeight: headingLine },
    heading6: { fontSize: base, lineHeight: headingLine },
    code: { backgroundColor: 'transparent' },
    codeBlock: { backgroundColor: color('sunken') },
  }
}

function SourceView(props: { readonly markdown: () => string }) {
  if (props.markdown() === '') {
    return (
      <Text
        style={{
          paddingVertical: 18,
          paddingHorizontal: 14,
          fontSize: 11.5,
          lineHeight: 17.825,
          color: color('muted-foreground'),
        }}
      >
        这份 SKILL.md 是空的。
      </Text>
    )
  }
  const lineCount = () => props.markdown().split(/\r?\n/).length
  const numbers = () => Array.from({ length: lineCount() }, (_, line) => line + 1).join('\n')

  return (
    <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 10 }}>
      <View
        style={{
          width: 40.25,
          flexShrink: 0,
          paddingLeft: 8,
          paddingRight: 4,
          backgroundColor: color('background'),
        }}
      >
        <Text
          testID="skill-document-gutter"
          style={{
            fontFamily: MONO,
            fontSize: 11.5,
            lineHeight: 18.975,
            textAlign: 'right',
            opacity: 0.6,
            color: color('muted-foreground'),
          }}
        >
          {numbers()}
        </Text>
      </View>
      <Scroll horizontal scrollbar={false} style={{ flex: 1, minWidth: 0 }}>
        <Text
          testID="skill-document-source"
          style={{
            fontFamily: MONO,
            fontSize: 11.5,
            lineHeight: 18.975,
            color: color('foreground'),
          }}
        >
          {props.markdown()}
        </Text>
      </Scroll>
    </View>
  )
}
