import { color, Icon, points } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'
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
  CHIP_KIND_MCP,
  CHIP_KIND_SKILL,
  chipAttrs,
  hasPromptChip,
  PROMPT_CHIP_NODE,
  type PromptChipKind,
} from './prompt-chip-model'

export { type ComposerDraftRead, readComposerDraft } from './prompt-chip-model'

/*
 * 输入卡正文里的技能 / MCP 记号（照 DOM 版 `prompt-chip.tsx` + `prompt-chip.css`）：
 * 一个富文本内联原子节点（字形 + 标签 + 蓝色底字），不是文本替身：
 * 技能只进提交载荷的 skills 字段、正文里不留字；MCP 记号在正文与提交载荷里保留 `@mcp:<id>`。
 * 节点视图画图标与标签，悬停亮底色；草稿读取从文档树抽出纯文本与技能名单。
 */

const MOTION_MS = 140
const MOTION_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const CHIP_HEIGHT = points('cp-font-editor') * 1.625
const LABEL_MAX_WIDTH = 240 - 8 - 14 - 3

/** 往光标处插一枚记号，并在其后留一个空格（原版 `$caret().insertNodes([chip, text(' ')])`）。 */
export function insertPromptChip(editor: RichEditorSession, kind: PromptChipKind, id: string, name: string): boolean {
  if (hasPromptChip(editor.getJSON(), kind, id)) return false
  const chip: RichNodeJSON = { type: PROMPT_CHIP_NODE, attrs: chipAttrs(kind, id, name) }
  const space: RichNodeJSON = { type: 'text', text: ' ' }
  return editor.insertContent([chip, space], 'json')
}

function PromptChipView(props: RichNodeViewProps) {
  const kind = (): PromptChipKind => (props.node.attrs.kind === CHIP_KIND_MCP ? CHIP_KIND_MCP : CHIP_KIND_SKILL)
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
      hoverStyle={{ backgroundColor: color('cp-chip-hover') }}
      style={{
        height: CHIP_HEIGHT,
        maxWidth: 240,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        paddingLeft: 4,
        paddingRight: 4,
        borderRadius: points('radius-md'),
        transitionProperty: 'background-color',
        transitionDuration: MOTION_MS,
        transitionTimingFunction: MOTION_EASE,
      }}
    >
      <Icon name={kind() === CHIP_KIND_MCP ? 'Layers' : 'Zap'} color={color('cp-chip-ink')} size={14} />
      <Text
        style={{
          maxWidth: LABEL_MAX_WIDTH,
          fontSize: points('cp-font-editor'),
          lineHeight: CHIP_HEIGHT,
          numberOfLines: 1,
          color: color('cp-chip-ink'),
        }}
      >
        {label()}
      </Text>
    </View>
  )
}

/** 自定义节点扩展：Schema 与视图一起交给 `createRichEditor({ extensions })`。 */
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

/** 输入卡编辑器的扩展表：StarterKit 给出与 starter schema 同形的节点/键位，外加记号节点视图。 */
export function composerExtensions(): (RichExtension | RichExtensionClass)[] {
  return [StarterKit, promptChipExtension()]
}
