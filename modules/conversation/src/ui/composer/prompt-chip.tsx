import { Icon } from '@poietica/ui/controls'
import { reduceMotion, Text, token, View } from 'nsh'
import {
  defineExtension,
  type RichEditorSession,
  type RichExtension,
  type RichExtensionClass,
  type RichNodeJSON,
  type RichNodeViewProps,
  StarterKit,
} from 'nsh/base'
import {
  CHIP_KIND_FILE,
  CHIP_KIND_MCP,
  CHIP_KIND_SKILL,
  chipAttrs,
  hasPromptChip,
  PROMPT_CHIP_NODE,
  type PromptChipKind,
} from './prompt-chip-model'

export { type ComposerDraftRead, hasMcpMention, promptDocOf, readComposerDraft } from './prompt-chip-model'

const MOTION_MS = 140
const MOTION_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const chipHeight = (): number => token('cp-font-label') * 1.625
const LABEL_MAX_WIDTH = 240 - 8 - 14 - 3

export function insertPromptChip(editor: RichEditorSession, kind: PromptChipKind, id: string, name: string): boolean {
  if (hasPromptChip(editor.getJSON(), kind, id)) return false
  const chip: RichNodeJSON = { type: PROMPT_CHIP_NODE, attrs: chipAttrs(kind, id, name) }
  const space: RichNodeJSON = { type: 'text', text: ' ' }
  return editor.insertContent([chip, space], 'json')
}

function chipKindOfProps(props: RichNodeViewProps): PromptChipKind {
  const kind = props.node.attrs.kind
  if (kind === CHIP_KIND_MCP || kind === CHIP_KIND_FILE) return kind
  return CHIP_KIND_SKILL
}

function chipIconOf(kind: PromptChipKind): 'Plug' | 'FileText' | 'Zap' {
  if (kind === CHIP_KIND_MCP) return 'Plug'
  if (kind === CHIP_KIND_FILE) return 'FileText'
  return 'Zap'
}

function PromptChipView(props: RichNodeViewProps) {
  const kind = (): PromptChipKind => chipKindOfProps(props)
  const name = (): string => {
    const value = props.node.attrs.name
    return typeof value === 'string' ? value : ''
  }
  const label = (): string => name()
  const testID = (): string => `composer-${kind()}-chip-${name()}`
  return (
    <View
      testID={testID()}
      accessibilityLabel={label()}
      hoverStyle={{ backgroundColor: token('cp-chip-hover') }}
      style={{
        height: chipHeight(),
        maxWidth: 240,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingLeft: 4,
        paddingRight: 4,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        transitionProperty: 'background-color',
        transitionDuration: reduceMotion() ? 0 : MOTION_MS,
        transitionTimingFunction: MOTION_EASE,
      }}
    >
      <Icon name={chipIconOf(kind())} color={token('cp-chip-ink')} size={14} />
      <Text
        style={{
          maxWidth: LABEL_MAX_WIDTH,
          fontSize: token('cp-font-label'),
          lineHeight: chipHeight(),
          numberOfLines: 1,
          color: token('cp-chip-ink'),
        }}
      >
        {label()}
      </Text>
    </View>
  )
}

export function promptChipExtension(): RichExtension {
  return defineExtension({
    name: PROMPT_CHIP_NODE,
    node: {
      inline: true,
      group: 'inline',
      atom: true,
      selectable: false,
      attrs: {
        kind: { default: CHIP_KIND_SKILL },
        id: { default: '' },
        name: { default: '' },
        text: { default: '' },
      },
      renderText: '{text}',
    },
    addNodeView: () => PromptChipView,
  })
}

export function composerExtensions(): (RichExtension | RichExtensionClass)[] {
  return [StarterKit, promptChipExtension()]
}
