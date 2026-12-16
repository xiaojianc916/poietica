import { color, FileTypeMark, hairline, Icon } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import {
  addedLabel,
  baseNameOf,
  directoryOf,
  fileCountLabel,
  removedLabel,
  type TurnChangesFile,
  type TurnChangesView,
} from './turn-changes-model'

/*
 * 一轮回复下面那条「N 个文件已更改 +A -D / 撤销」（照 `ui/timeline/view/turn-changes.tsx` + `.css`）：
 * 12 圆角、1px card-frame 卡面（实色 card 底）、头 40 高（左半开关，右半撤销），展开后列文件。
 */

const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'
const PROSE_SIZE = 14
const AUX_SIZE = 13
const CAPTION_SIZE = 11

export interface TurnChangesBarProps {
  readonly view: () => TurnChangesView
  readonly expanded: () => boolean
  readonly busy: () => boolean
  readonly onToggle: () => void
  readonly onRewind: () => void
  readonly onOpenDiff?: (path: string) => void
}

export function TurnChangesBar(props: TurnChangesBarProps) {
  const reverted = (): boolean => props.view().reverted
  const view = () => props.view()
  const statColor = (kind: 'added' | 'removed'): string =>
    reverted()
      ? color('cp-timeline-quiet-text')
      : color(kind === 'added' ? 'cp-diff-added-text' : 'cp-diff-removed-text')
  return (
    <View
      testID={`turn-changes-${view().turn}`}
      style={{
        width: '100%',
        maxWidth: '100%',
        marginTop: 16,
        overflow: 'hidden',
        borderWidth: hairline(),
        borderColor: color('card-frame'),
        borderRadius: 12,
        backgroundColor: color('card'),
      }}
    >
      <View
        testID={`turn-changes-head-${view().turn}`}
        hoverStyle={{ backgroundColor: color('cp-hover') }}
        style={{
          height: 40,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingHorizontal: 8,
        }}
      >
        <View
          testID={`turn-changes-toggle-${view().turn}`}
          role="button"
          accessibilityLabel={`${fileCountLabel(view().fileCount)}，${addedLabel(view().added)} ${removedLabel(view().removed)}`}
          accessibilityState={{ expanded: props.expanded() }}
          onPress={props.onToggle}
          style={{
            flex: 1,
            minWidth: 0,
            height: 40,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 4,
            cursor: 'pointer',
          }}
        >
          <View style={{ rotate: props.expanded() ? 0 : -90 }}>
            <Icon name="ChevronDown" size={14} color={color('cp-ink-subtle')} />
          </View>
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: PROSE_SIZE,
              lineHeight: 17.5,
              fontWeight: '500',
              numberOfLines: 1,
              color: reverted() ? color('cp-timeline-quiet-text') : color('cp-ink'),
            }}
          >
            {fileCountLabel(view().fileCount)}
          </Text>
          <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontFamily: MONO, fontSize: PROSE_SIZE, lineHeight: 17.5, color: statColor('added') }}>
              {addedLabel(view().added)}
            </Text>
            <Text style={{ fontFamily: MONO, fontSize: PROSE_SIZE, lineHeight: 17.5, color: statColor('removed') }}>
              {removedLabel(view().removed)}
            </Text>
          </View>
        </View>

        <RewindButton view={view} busy={props.busy} onPress={props.onRewind} />
      </View>

      <If when={props.expanded()}>
        <View
          style={{
            borderTopWidth: hairline(),
            borderTopColor: color('cp-hairline'),
          }}
        >
          <Each of={view().files} key={(file) => file.path}>
            {(file) => <TurnChangesFileRow file={file} turn={view().turn} onOpenDiff={props.onOpenDiff} />}
          </Each>
        </View>
      </If>
    </View>
  )
}

function RewindButton(props: {
  readonly view: () => TurnChangesView
  readonly busy: () => boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const disabled = (): boolean => props.view().reverted || props.busy()
  return (
    <View
      testID={`turn-changes-rewind-${props.view().turn}`}
      role="button"
      accessibilityLabel={
        props.view().reverted ? '这一轮的改动已撤销' : `撤销这一轮的 ${String(props.view().fileCount)} 个文件改动`
      }
      accessibilityState={{ disabled: disabled() }}
      onPress={() => {
        if (!disabled()) props.onPress()
      }}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        flexShrink: 0,
        height: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: hovering() && !disabled() ? color('cp-hover') : 'transparent',
        cursor: disabled() ? 'default' : 'pointer',
      }}
    >
      <Icon
        name="Undo2"
        size={14}
        color={disabled() ? color('cp-timeline-quiet-text') : hovering() ? color('cp-ink') : color('cp-ink-subtle')}
      />
      <Text
        style={{
          fontSize: PROSE_SIZE,
          lineHeight: 17.5,
          color: disabled() ? color('cp-timeline-quiet-text') : hovering() ? color('cp-ink') : color('cp-ink-subtle'),
        }}
      >
        {props.view().reverted ? '已撤销' : '撤销'}
      </Text>
    </View>
  )
}

function TurnChangesFileRow(props: {
  readonly file: () => TurnChangesFile
  readonly turn: number
  readonly onOpenDiff?: (path: string) => void
}) {
  const file = () => props.file()
  const openable = (): boolean => props.onOpenDiff !== undefined
  const dir = (): string => directoryOf(file().path)
  return (
    <View
      testID={`turn-changes-file-${props.turn}-${file().path}`}
      role={openable() ? 'button' : undefined}
      focusable={openable()}
      accessibilityLabel={openable() ? `在右坞打开 ${file().path} 的改动` : undefined}
      onPress={() => props.onOpenDiff?.(file().path)}
      hoverStyle={openable() ? { backgroundColor: color('cp-hover') } : undefined}
      style={{
        width: '100%',
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 6,
        paddingTop: 6,
        paddingBottom: 6,
        paddingHorizontal: 8,
        borderRadius: openable() ? 6 : 0,
        cursor: openable() ? 'pointer' : 'auto',
      }}
    >
      <View style={{ alignSelf: 'center', flexShrink: 0 }}>
        <FileTypeMark name={file().path} size={14} />
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 6, overflow: 'hidden' }}>
        <Text
          style={{
            flexShrink: 0,
            maxWidth: 280,
            fontSize: AUX_SIZE,
            lineHeight: 17,
            numberOfLines: 1,
            color: color('cp-ink'),
          }}
        >
          {baseNameOf(file().path)}
        </Text>
        {dir() === '' ? null : (
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: CAPTION_SIZE,
              lineHeight: 14,
              numberOfLines: 1,
              color: color('cp-ink-subtle'),
            }}
          >
            {dir()}
          </Text>
        )}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {file().added > 0 ? (
          <Text style={{ fontFamily: MONO, fontSize: AUX_SIZE, lineHeight: 17, color: color('cp-diff-added-text') }}>
            {addedLabel(file().added)}
          </Text>
        ) : null}
        {file().removed > 0 ? (
          <Text style={{ fontFamily: MONO, fontSize: AUX_SIZE, lineHeight: 17, color: color('cp-diff-removed-text') }}>
            {removedLabel(file().removed)}
          </Text>
        ) : null}
      </View>
    </View>
  )
}
