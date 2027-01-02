import { textSelectionMenu } from '@poietica/ui/controls'
import { Image, Scroll, token, View } from 'nsh'
import { TextView, type TextViewCodeBlock } from 'nsh/base'
import { Button } from 'nsh-ui'
import type { OpenLightbox } from '../lightbox-model'
import { AnsiOutput } from './ansi-output'
import { hasAnsi } from './ansi-text'
import { toolProseStyles } from './prose-styles'
import { TOOL_OUTPUT_MAX } from './tool-frame'
import type { ToolImage } from './tool-view'

function renderWrappedToolCodeBlock(code: TextViewCodeBlock) {
  return (
    <TextView
      document={{
        blocks: [
          {
            type: 'codeBlock',
            code: code.code,
            ...(code.language === undefined ? {} : { language: code.language }),
            wrap: true,
          },
        ],
      }}
      selectable
      codeBlockLanguageLabel={false}
      codeBlockScrollbar={false}
      styles={toolProseStyles()}
    />
  )
}

export interface ToolTextPanelProps {
  readonly id: string
  readonly text: string
  readonly images?: readonly ToolImage[]
  readonly onOpenImage?: OpenLightbox
  readonly onOpenLink?: (url: string) => void
  readonly seam?: boolean
}

export function ToolTextPanel(props: ToolTextPanelProps) {
  const menu = textSelectionMenu()
  const slides = () =>
    (props.images ?? []).map((image, at) => ({
      src: `data:${image.mimeType};base64,${image.data}`,
      alt: `截图 ${String(at + 1)}`,
    }))
  const panel = (
    <Scroll testID={`tool-scroll-${props.id}`} style={{ maxHeight: TOOL_OUTPUT_MAX }}>
      <View style={{ paddingVertical: 10, paddingHorizontal: 12 }}>
        <If
          when={hasAnsi(props.text)}
          else={
            <TextView
              testID={`tool-panel-${props.id}`}
              markdown={props.text}
              selectable
              ref={menu.ref}
              contextMenu={menu.contextMenu}
              onContextMenuSelect={menu.onContextMenuSelect}
              codeBlockLanguageLabel={false}
              codeBlockScrollbar={false}
              renderCodeBlock={renderWrappedToolCodeBlock}
              onLinkPress={(event) => props.onOpenLink?.(event.url)}
              styles={toolProseStyles()}
            />
          }
        >
          <AnsiOutput testID={`tool-ansi-${props.id}`} text={props.text} />
        </If>
        {props.images === undefined || props.images.length === 0 ? null : (
          <View style={{ flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <Each of={props.images} key="index">
              {(image, index) => (
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent"
                  testID={`tool-image-${props.id}-${index()}`}
                  focusable
                  accessibilityLabel="查看截图"
                  onPress={() => props.onOpenImage?.(slides(), index())}
                  style={{ alignSelf: 'flex-start', maxWidth: '100%' }}
                >
                  <Image
                    src={`data:${image().mimeType};base64,${image().data}`}
                    accessibilityLabel="截图"
                    style={{
                      maxWidth: '100%',
                      maxHeight: TOOL_OUTPUT_MAX,
                      borderRadius: token('radius-md'),
                      borderCurve: 'continuous',
                    }}
                  />
                </Button>
              )}
            </Each>
          </View>
        )}
      </View>
    </Scroll>
  )
  if (props.seam !== true) return panel
  return (
    <View style={{ position: 'relative' }}>
      {panel}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 1,
          backgroundColor: token('cp-timeline-seam'),
          pointerEvents: 'none',
        }}
      />
    </View>
  )
}
