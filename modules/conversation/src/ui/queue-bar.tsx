import { Icon } from '@poietica/ui/controls'
import { computed, Image, type JSX, Scroll, signal, Text, token, View } from 'nsh'
import { Button, Tooltip } from 'nsh-ui'
import type { OpenLightbox } from './lightbox-model'
import { type QueueRow, type QueueRowImage, queueRows, queueView, type WithdrawnMessage } from './timeline/queue-model'
import type { ThreadSession } from './timeline/thread-session'

const GRID = 768
const STEER_LABEL = '插话：插进正在跑的这一轮'
const WITHDRAW_LABEL = '撤回最后一条，正文回输入框'

export interface QueueBarProps {
  readonly session: ThreadSession
  readonly onOpenImages?: OpenLightbox
  readonly onRestore?: (restored: WithdrawnMessage) => void
}

function actionStyle(): {
  width: number
  height: number
  flexShrink: number
  borderRadius: number
  borderCurve: 'circular'
  alignItems: 'center'
  justifyContent: 'center'
} {
  return {
    width: token('cp-queue-action'),
    height: token('cp-queue-action'),
    flexShrink: 0,
    borderRadius: token('radius-full'),
    borderCurve: 'circular',
    alignItems: 'center',
    justifyContent: 'center',
  }
}

export function QueueBar(props: QueueBarProps) {
  const collapsed = signal(false)
  const moving = signal<QueueRow | undefined>(undefined)
  const rows = computed(() => queueView(queueRows(props.session.queue()), moving()))
  const pending = (): boolean => moving() !== undefined
  const first = (): QueueRow | undefined => rows()[0]
  const last = (): QueueRow | undefined => rows().find((row) => row.last)
  const many = (): boolean => rows().length > 1
  const expanded = (): boolean => !collapsed()
  const toggle = (): void => collapsed.update((value) => !value)

  const interject = (): void => {
    const current = first()
    if (pending() || current === undefined || current.deliverAs === 'steer') return
    moving.set(current)
    void props.session
      .move(current.id, 'steer')
      .catch(() => undefined)
      .finally(() => {
        moving.set(undefined)
      })
  }

  const withdraw = (): void => {
    const current = last()
    if (current === undefined || pending()) return
    void props.session
      .withdraw(current.id)
      .then((restored) => {
        if (restored !== null) props.onRestore?.(restored)
      })
      .catch(() => undefined)
  }

  const openImages = (row: QueueRow): void => {
    const images = row.images.flatMap((image) =>
      image.previewData === undefined ? [] : [{ src: image.previewData, alt: image.name }],
    )
    if (images.length === 0) return
    props.onOpenImages?.(images, 0)
  }

  return (
    <If when={rows().length > 0}>
      {() => (
        <View
          testID="queue-bar"
          style={{
            width: '100%',
            maxWidth: GRID - 32,
            alignSelf: 'center',
            marginBottom: -3,
          }}
        >
          <View
            class="shadow-popup-elevation dark:shadow-popup-elevation-dark"
            style={{
              position: 'relative',
              width: '100%',
              paddingTop: 2,
              paddingBottom: 2,
              overflow: 'hidden',
              borderTopLeftRadius: token('radius-xl'),
              borderTopRightRadius: token('radius-xl'),
              borderCurve: 'continuous',
              backgroundColor: token('cp-dock-glass'),
              backdropFilter: 'blur(40px) saturate(150%)',
            }}
          >
            <If when={many()}>
              <View
                testID="queue-header"
                style={{
                  width: '100%',
                  height: token('cp-queue-row'),
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingTop: 4,
                  paddingBottom: 4,
                  paddingLeft: 12,
                  paddingRight: 5,
                }}
              >
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal"
                  testID="queue-summary"
                  accessibilityLabel={`${String(rows().length)}\u00A0条排队消息`}
                  expandable
                  expanded={expanded()}
                  hoverStyle={{ backgroundColor: 'transparent' }}
                  onPress={toggle}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: '100%',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <View style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="ListTodo" size={16} color={token('muted-foreground')} />
                  </View>
                  <Text
                    style={{
                      flex: 1,
                      fontSize: token('cp-queue-font'),
                      fontWeight: '500',
                      lineHeight: 24,
                      numberOfLines: 1,
                      color: token('foreground'),
                    }}
                  >
                    {String(rows().length)}
                    {'\u00A0'}条排队消息
                  </Text>
                </Button>
                <QueueActions
                  steer={first}
                  withdraw={last}
                  pending={pending}
                  onInterject={interject}
                  onWithdraw={withdraw}
                />
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal"
                  testID="queue-toggle"
                  accessibilityLabel={expanded() ? '收起排队消息' : '展开排队消息'}
                  expandable
                  expanded={expanded()}
                  onPress={toggle}
                  hoverStyle={{ backgroundColor: 'transparent' }}
                  style={actionStyle()}
                >
                  <Icon name={expanded() ? 'ChevronDown' : 'ChevronUp'} size={14} color={token('muted-foreground')} />
                </Button>
              </View>
            </If>

            <If when={rows().length === 1 || expanded()}>
              <Scroll scrollbar={false} style={{ width: '100%', maxHeight: token('cp-queue-list-max') }}>
                <Each of={rows()} key={(row) => row.id}>
                  {(row) => (
                    <View
                      testID={`queue-row-${row().id}`}
                      style={{
                        width: '100%',
                        minHeight: token('cp-queue-row'),
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingTop: 4,
                        paddingBottom: 4,
                        paddingLeft: 12,
                        paddingRight: 5,
                        borderRadius: token('radius-lg'),
                        borderCurve: 'continuous',
                      }}
                    >
                      <View
                        tooltip={
                          <Tooltip>{many() ? `${row().tier} · 第 ${String(row().ordinal)} 条` : row().tier}</Tooltip>
                        }
                        style={{
                          width: 16,
                          height: 16,
                          flexShrink: 0,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <If when={many()} else={<Icon name="ListTodo" size={16} color={token('muted-foreground')} />}>
                          <Text
                            style={{
                              fontSize: token('cp-queue-font'),
                              lineHeight: 20,
                              fontVariant: 'tabular-nums',
                              color: token('muted-foreground'),
                            }}
                          >
                            {String(row().ordinal)}
                          </Text>
                        </If>
                      </View>

                      <If when={row().images.length > 0}>
                        <QueueThumbnail images={() => row().images} onOpen={() => openImages(row())} />
                      </If>

                      <If when={row().files.length > 0}>
                        <QueueFileFlag files={() => row().files} />
                      </If>

                      <View
                        style={{ flex: 1, minWidth: 0 }}
                        tooltip={row().caption === null ? <Tooltip>{row().text}</Tooltip> : undefined}
                      >
                        <Text
                          style={{
                            fontSize: token('cp-queue-font'),
                            lineHeight: 20,
                            numberOfLines: 1,
                            color: row().caption === null ? token('foreground') : token('muted-foreground'),
                          }}
                        >
                          {row().caption ?? row().text}
                        </Text>
                      </View>

                      <If when={!many() && row().last}>
                        <QueueActions
                          steer={() => row()}
                          withdraw={() => row()}
                          pending={pending}
                          onInterject={interject}
                          onWithdraw={withdraw}
                        />
                      </If>
                    </View>
                  )}
                </Each>
              </Scroll>
            </If>
          </View>
        </View>
      )}
    </If>
  )
}

function QueueActions(props: {
  readonly steer: () => QueueRow | undefined
  readonly withdraw: () => QueueRow | undefined
  readonly pending: () => boolean
  readonly onInterject: () => void
  readonly onWithdraw: () => void
}): JSX.Element {
  const active = (): boolean => props.steer()?.deliverAs === 'steer'
  return (
    <>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="queue-steer"
        accessibilityLabel={STEER_LABEL}
        accessibilityState={{ pressed: active(), disabled: props.pending() }}
        disabled={props.pending()}
        tooltip={<Tooltip>{STEER_LABEL}</Tooltip>}
        hoverStyle={{ backgroundColor: 'transparent' }}
        disabledStyle={{ opacity: 0.45 }}
        onPress={props.onInterject}
        style={actionStyle()}
      >
        <If when={active()} else={<Icon name="Zap" size={14} color={token('muted-foreground')} />}>
          <Icon name="Zap" size={14} color={token('foreground')} />
        </If>
      </Button>
      <Button
        variant="ghost"
        class="h-auto justify-start p-0 font-normal"
        testID="queue-withdraw"
        accessibilityLabel={WITHDRAW_LABEL}
        accessibilityState={{ disabled: props.pending() }}
        disabled={props.pending()}
        tooltip={<Tooltip>{WITHDRAW_LABEL}</Tooltip>}
        hoverStyle={{ backgroundColor: 'transparent' }}
        disabledStyle={{ opacity: 0.45 }}
        onPress={props.onWithdraw}
        style={actionStyle()}
      >
        <Icon name="Trash" size={14} color={token('muted-foreground')} />
      </Button>
    </>
  )
}

function QueueThumbnail(props: {
  readonly images: () => readonly QueueRowImage[]
  readonly onOpen: () => void
}): JSX.Element {
  const failed = signal(false)
  const first = (): QueueRowImage => props.images()[0] ?? { id: '', name: '' }
  const more = (): number => props.images().length - 1
  const label = (): string => {
    const count = props.images().length
    return count > 1 ? `预览 ${String(count)} 张图片` : `预览 ${first().name}`
  }
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      accessibilityLabel={label()}
      tooltip={<Tooltip>{label()}</Tooltip>}
      hoverStyle={{ backgroundColor: 'transparent' }}
      onPress={props.onOpen}
      style={{
        position: 'relative',
        width: token('cp-queue-thumb') * 1.5,
        height: token('cp-queue-thumb'),
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: token('cp-queue-edge'),
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-queue-hover'),
      }}
    >
      <If
        when={first().previewData !== undefined && !failed()}
        else={<Icon name="Image" size={14} color={token('muted-foreground')} />}
      >
        <Image
          src={first().previewData ?? ''}
          fadeDuration={0}
          onError={() => failed.set(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      </If>
      <If when={more() > 0}>
        <View
          style={{
            position: 'absolute',
            bottom: 1,
            right: 1,
            paddingHorizontal: 3,
            borderRadius: token('radius-sm'),
            borderCurve: 'continuous',
            backgroundColor: token('cp-queue-thumb-veil'),
          }}
        >
          <Text
            style={{ fontSize: 10, lineHeight: 12, fontVariant: 'tabular-nums', color: token('cp-queue-thumb-ink') }}
          >
            +{String(more())}
          </Text>
        </View>
      </If>
    </Button>
  )
}

function QueueFileFlag(props: { readonly files: () => readonly string[] }): JSX.Element {
  const first = (): string => props.files()[0] ?? ''
  const more = (): number => props.files().length - 1
  return (
    <View
      tooltip={<Tooltip>{props.files().join('\n')}</Tooltip>}
      style={{
        maxWidth: '40%',
        height: token('cp-queue-thumb'),
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        borderWidth: 1,
        borderColor: token('cp-queue-edge'),
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('cp-queue-hover'),
      }}
    >
      <Icon name="BookOpenText" size={12} color={token('muted-foreground')} />
      <Text
        style={{
          minWidth: 0,
          flexShrink: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          color: token('muted-foreground'),
        }}
      >
        {first()}
      </Text>
      <If when={more() > 0}>
        <Text
          style={{
            flexShrink: 0,
            fontSize: 12,
            lineHeight: 16,
            fontVariant: 'tabular-nums',
            color: token('muted-foreground'),
          }}
        >
          +{String(more())}
        </Text>
      </If>
    </View>
  )
}
