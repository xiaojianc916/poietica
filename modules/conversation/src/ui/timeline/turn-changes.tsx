import { FileTypeMark, hairline, Icon } from '@poietica/ui/controls'
import { signal, Text, token, View } from 'nsh'
import { Button } from 'nsh-ui'
import {
  addedLabel,
  baseNameOf,
  directoryOf,
  fileCountLabel,
  removedLabel,
  type TurnChangesFile,
  type TurnChangesView,
} from './turn-changes-model'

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
    reverted() ? token('cp-ink-subtle') : token(kind === 'added' ? 'cp-diff-added-text' : 'cp-diff-removed-text')
  return (
    <View
      testID={`turn-changes-${view().turn}`}
      style={{
        width: '100%',
        maxWidth: '100%',
        marginTop: 16,
        overflow: 'hidden',
        borderWidth: hairline(),
        borderColor: token('card-frame'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('card'),
      }}
    >
      <View
        testID={`turn-changes-head-${view().turn}`}
        hoverStyle={{ backgroundColor: token('cp-hover') }}
        style={{
          height: 40,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingHorizontal: 8,
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
        }}
      >
        <Button
          variant="ghost"
          testID={`turn-changes-toggle-${view().turn}`}
          expandable
          expanded={props.expanded()}
          accessibilityLabel={`${fileCountLabel(view().fileCount)}，${addedLabel(view().added)} ${removedLabel(view().removed)}`}
          class="min-w-0 flex-1 justify-start gap-1.5 rounded-md px-0 py-0 font-normal corner-squircle"
          hoverStyle={{ backgroundColor: 'transparent' }}
          onPress={props.onToggle}
          style={{
            height: 40,
            gap: 6,
            paddingHorizontal: 0,
          }}
        >
          <View style={{ rotate: props.expanded() ? 0 : -90 }}>
            <Icon name="ChevronDown" size={14} color={token('cp-ink-subtle')} />
          </View>
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              fontSize: PROSE_SIZE,
              lineHeight: 17.5,
              fontWeight: '500',
              numberOfLines: 1,
              color: reverted() ? token('cp-ink-subtle') : token('foreground'),
            }}
          >
            {fileCountLabel(view().fileCount)}
          </Text>
          <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text
              style={{
                fontFamily: token('font-mono'),
                fontSize: PROSE_SIZE,
                lineHeight: 17.5,
                color: statColor('added'),
              }}
            >
              {addedLabel(view().added)}
            </Text>
            <Text
              style={{
                fontFamily: token('font-mono'),
                fontSize: PROSE_SIZE,
                lineHeight: 17.5,
                color: statColor('removed'),
              }}
            >
              {removedLabel(view().removed)}
            </Text>
          </View>
        </Button>

        <RewindButton view={view} busy={props.busy} onPress={props.onRewind} />
      </View>

      <If when={props.expanded()}>
        <View
          style={{
            borderTopWidth: hairline(),
            borderTopColor: token('divider-subtle'),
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
    <Button
      variant="ghost"
      testID={`turn-changes-rewind-${props.view().turn}`}
      accessibilityLabel={
        props.view().reverted ? '这一轮的改动已撤销' : `撤销这一轮的 ${String(props.view().fileCount)} 个文件改动`
      }
      disabled={disabled()}
      class="h-7 shrink-0 justify-start gap-1.5 rounded-lg px-2 py-0 font-normal corner-squircle"
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={disabled() ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        height: 28,
        gap: 6,
        paddingHorizontal: 8,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: hovering() && !disabled() ? token('cp-hover') : 'transparent',
      }}
    >
      <Icon
        name="Undo2"
        size={14}
        color={disabled() ? token('cp-ink-subtle') : hovering() ? token('foreground') : token('cp-ink-subtle')}
      />
      <Text
        style={{
          fontSize: PROSE_SIZE,
          lineHeight: 17.5,
          color: disabled() ? token('cp-ink-subtle') : hovering() ? token('foreground') : token('cp-ink-subtle'),
        }}
      >
        {props.view().reverted ? '已撤销' : '撤销'}
      </Text>
    </Button>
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
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={`turn-changes-file-${props.turn}-${file().path}`}
      disabled={!openable()}
      accessibilityLabel={openable() ? `在右坞打开 ${file().path} 的改动` : undefined}
      onPress={() => props.onOpenDiff?.(file().path)}
      hoverStyle={openable() ? { backgroundColor: token('cp-hover') } : undefined}
      style={{
        width: '100%',
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 6,
        paddingTop: 6,
        paddingBottom: 6,
        paddingHorizontal: 8,
        borderRadius: openable() ? token('radius-lg') : 0,
        borderCurve: 'continuous',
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
            color: token('foreground'),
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
              color: token('cp-ink-subtle'),
            }}
          >
            {dir()}
          </Text>
        )}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {file().added > 0 ? (
          <Text
            style={{
              fontFamily: token('font-mono'),
              fontSize: AUX_SIZE,
              lineHeight: 17,
              color: token('cp-diff-added-text'),
            }}
          >
            {addedLabel(file().added)}
          </Text>
        ) : null}
        {file().removed > 0 ? (
          <Text
            style={{
              fontFamily: token('font-mono'),
              fontSize: AUX_SIZE,
              lineHeight: 17,
              color: token('cp-diff-removed-text'),
            }}
          >
            {removedLabel(file().removed)}
          </Text>
        ) : null}
      </View>
    </Button>
  )
}
