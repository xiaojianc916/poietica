import { AppMenu, AppMenuItem, AppMenuSeparator, color, Icon, points, raw } from '@poietica/design-system/nsh'
import { effect, signal, Text, View } from 'nsh'
import { createRichEditor, RichEditor, RichEditorPlugin, starterKit } from 'nsh/base'

/*
 * 输入卡：RichEditor + 工具条 + 上下文栏。
 * 几何来自 assistant.css / composer-frame.css：18 圆角、cp-edge 线、cp-input-lift 阴影、
 * 16/16 编辑内边距、32 控件、10 内缩、上下文栏向上咽进一个圆角。
 *
 * 按键：Enter 发送、Shift+Enter 换行。RichEditor 是原生输入，键盘事件不上浮，
 * 所以用它的 captureKeys 插件接管 Enter（见 nsh 的 RichEditorPlugin）。
 */

export interface ComposerProps {
  readonly workspaceName: string | null
  readonly placeholder?: string
  readonly running?: boolean
  readonly disabled?: boolean
  /** 会话态没有「在哪跑」那一排（surface.css：入口态才画）。 */
  readonly showContext?: boolean
  /** 这条输入属于哪条线程：换线程时把编辑器内容换成那一条的草稿。 */
  readonly threadId?: string | null
  readonly draft?: string
  /** 项目选择：给了这张表就把上下文栏换成可点的项目菜单。 */
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId?: string | null
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onAddWorkspace?: () => void
  readonly onSubmit?: (text: string) => void
  readonly onStop?: () => void
  readonly onDraftChange?: (text: string) => void
}

export function Composer(props: ComposerProps) {
  const hasText = signal(false)
  const submit = () => {
    const disabled = props.disabled === true || props.workspaceName === null
    if (disabled || props.running === true) return
    const text = editor.getMarkdown().trim()
    if (text === '') return
    editor.setContent('', 'text')
    hasText.set(false)
    props.onDraftChange?.('')
    props.onSubmit?.(text)
  }
  const plugin = new RichEditorPlugin('composer-keys').captureKeys(['Enter'], () => submit())
  plugin.capturing = true
  const editor = createRichEditor({ content: props.draft ?? '', plugins: [starterKit(), plugin] })
  editor.on('update', () => {
    hasText.set(!editor.isEmpty)
    props.onDraftChange?.(editor.getMarkdown())
  })

  /*
   * 换线程时换成那一条的草稿；同一条线程里不动编辑器 —— 受控内容会在打字途中把光标推回开头。
   * 组件只跑一次，所以这里记着上一次的线程号。
   */
  let mountedThread: string | null | undefined
  effect(() => {
    const thread = props.threadId ?? null
    if (mountedThread === thread) return
    const first = mountedThread === undefined
    mountedThread = thread
    if (first) return
    editor.setContent(props.draft ?? '', 'text')
    hasText.set(!editor.isEmpty)
  })

  const active = () => hasText() && props.workspaceName !== null && props.disabled !== true
  const press = () => {
    if (props.running === true) props.onStop?.()
    else submit()
  }

  return (
    <View style={{ width: '100%' }}>
      <View
        testID="composer"
        style={{
          position: 'relative',
          zIndex: 1,
          borderWidth: 1,
          borderColor: color('cp-edge'),
          borderRadius: points('cp-radius'),
          backgroundColor: color('cp-input-surface'),
          boxShadow: raw('cp-input-lift'),
          overflow: 'hidden',
        }}
      >
        <RichEditor
          testID="composer-editor"
          editor={editor}
          placeholder={props.placeholder ?? '问我任何问题，输入 / 使用命令'}
          style={{ minHeight: 65, maxHeight: 208 }}
          styles={{
            root: { fontSize: points('cp-font-editor'), color: color('cp-ink') },
            content: {
              paddingTop: points('cp-pad-top'),
              paddingHorizontal: points('cp-pad-x'),
              paddingBottom: 0,
              lineHeight: points('cp-font-editor') * 1.625,
            },
            placeholder: { color: color('cp-placeholder'), fontSize: points('cp-font'), lineHeight: 24 },
          }}
        />

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingTop: points('cp-pad-mid'),
            paddingHorizontal: points('cp-inset'),
            paddingBottom: points('cp-inset'),
          }}
        >
          <ToolButton icon="Plus" label="添加" testID="composer-plus" />
          <View
            testID="composer-posture"
            hoverStyle={{ backgroundColor: color('control-hover') }}
            style={{
              height: 26,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 6,
              paddingRight: 10,
              borderRadius: 999,
            }}
          >
            <Icon name="ShieldCheck" color={color('muted-foreground')} />
            <Text style={{ fontSize: 13, lineHeight: 13, color: color('muted-foreground') }}>帮我批准</Text>
          </View>
          <View style={{ flex: 1 }} />
          <View
            testID="composer-submit"
            role="button"
            accessibilityLabel={props.running === true ? '停止' : '发送'}
            onPress={press}
            style={{
              width: points('cp-control'),
              height: points('cp-control'),
              borderRadius: 999,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: color('cp-accent'),
              opacity: active() || props.running === true ? 1 : 0.5,
            }}
          >
            <Icon name={props.running === true ? 'Square' : 'ArrowUp'} color={color('cp-accent-foreground')} />
          </View>
        </View>
      </View>

      {props.showContext === false ? null : (
        <View
          testID="composer-context"
          style={{
            position: 'relative',
            zIndex: 0,
            marginTop: -points('cp-radius'),
            paddingTop: points('cp-radius') + points('cp-pad-mid') / 2,
            paddingBottom: points('cp-pad-mid') / 2,
            paddingLeft: points('cp-inset') + 10,
            paddingRight: points('cp-inset'),
            minHeight: points('cp-control') + points('cp-pad-mid') + points('cp-radius'),
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-control-gap'),
            backgroundColor: color('cp-shelf'),
            borderBottomLeftRadius: points('cp-radius'),
            borderBottomRightRadius: points('cp-radius'),
          }}
        >
          {props.workspaces === undefined ? (
            <>
              <Icon name="FolderClosed" color={color('muted-foreground')} />
              <Text
                testID="composer-context-label"
                style={{ fontSize: 13, lineHeight: 19.5, color: color('muted-foreground') }}
              >
                {props.workspaceName ?? '选择项目'}
              </Text>
            </>
          ) : (
            <AppMenu
              testID="composer-workspace-menu"
              trigger={
                <View
                  role="button"
                  accessibilityLabel="选择项目"
                  hoverStyle={{ backgroundColor: color('cp-input-hover') }}
                  style={{
                    height: 26,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 6,
                    borderRadius: 6,
                  }}
                >
                  <Icon name="FolderClosed" color={color('muted-foreground')} />
                  <Text
                    testID="composer-context-label"
                    style={{ fontSize: 13, lineHeight: 19.5, color: color('muted-foreground') }}
                  >
                    {props.workspaceName ?? '选择项目'}
                  </Text>
                  <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
                </View>
              }
            >
              <Each of={props.workspaces ?? []} key={(workspace) => workspace.id}>
                {(workspace) => (
                  <AppMenuItem
                    onSelect={() => props.onSelectWorkspace?.(workspace().id)}
                    testID={`workspace-option-${workspace().id}`}
                  >
                    <Icon
                      name={workspace().id === props.activeWorkspaceId ? 'Check' : 'FolderClosed'}
                      color={color('muted-foreground')}
                      size={14}
                    />
                    <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>{workspace().name}</Text>
                  </AppMenuItem>
                )}
              </Each>
              <AppMenuSeparator />
              <AppMenuItem onSelect={() => props.onAddWorkspace?.()} testID="workspace-option-add">
                <Icon name="Plus" color={color('muted-foreground')} size={14} />
                <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>添加项目…</Text>
              </AppMenuItem>
            </AppMenu>
          )}
        </View>
      )}
    </View>
  )
}

function ToolButton(props: { icon: Parameters<typeof Icon>[0]['name']; label: string; testID: string }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{
        width: 26,
        height: 26,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={props.icon} color={color('muted-foreground')} />
    </View>
  )
}
