import { color, Icon, points, raw } from '@poietica/design-system/nsh'
import { effect, type JSX, signal, Text, View } from 'nsh'
import { createRichEditor, RichEditor, RichEditorPlugin, starterKit } from 'nsh/base'
import {
  ComposerPalette,
  mcpGroup,
  modeGroup,
  type PaletteGroup,
  type PaletteMcpServer,
  type PaletteRow,
  type PaletteSkill,
  skillsGroup,
} from './composer-palette'
import { ContextGauge } from './context-gauge'
import type { SessionConfigControl, SessionUsageView } from './controls'
import { ModelPicker } from './model-picker'
import { PermissionPicker } from './permission-picker'
import { BranchPicker, WorkspacePicker } from './pickers'

/*
 * 输入卡：RichEditor + 工具条 + 上下文栏。
 * 几何逐条照 DOM 版的 composer-frame.css / composer-actions.css / permission-picker.css /
 * session-controls.css / composer-palette.css：
 *
 *   卡     1px cp-edge 边、cp-radius（18）圆角、cp-input-surface 面、cp-input-lift 影、overflow hidden
 *   正文   cp-font-editor（14）字、cp-pad-top（16）上、cp-pad-x（16）左右、0 下；行高 = 14 × 1.625
 *   工具条 cp-pad-mid（8）上、cp-inset（10）左右下、cp-control-gap（6）间距
 *   加号   cp-pill（26）见方圆钮、悬停 cp-input-hover
 *   胶囊   cp-pill 高、cp-pill-lead（6）/cp-pill-trail（10）左右、cp-pill-gap（6）、13 号字
 *   发送   cp-control（32）圆、cp-accent 底、按下缩 0.96
 *   上下文栏 向上咽进一个 cp-radius、cp-shelf 底、上圆角归卡、下圆角归栏
 *
 * 按键：Enter 发送、Shift+Enter 换行（RichEditorPlugin.captureKeys 只报键名、认不得修饰键，
 * 所以 Enter 与 Shift+Enter 分开绑：Enter 交给 captureKeys，Shift+Enter 由 starterKit 自带的换行处理）。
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
  /**
   * 工具条那张控件表（模型 / 档位 / 批准方式 / 计划 / 目标）。
   * **传取值函数**：组件只跑一次，值当 props 传进来会冻在首帧（Core 还没就绪时是空表）。
   */
  readonly controls?: () => readonly SessionConfigControl[]
  readonly controlsPending?: () => boolean
  readonly onSelectControl?: (controlId: string, value: string) => void
  /** 上下文用量：圆环与面板的读数（取值函数，同上）。 */
  readonly usage?: () => SessionUsageView | undefined
  /** 项目选择：给了这张表就把上下文栏换成可点的项目菜单。 */
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[]
  readonly activeWorkspaceId?: string | null
  /** 当前分支（没有就不画那枚 chip；取值函数，同上）。 */
  readonly branch?: () => string | null
  /** 本地分支表（分支弹层里那份名单；不给就只有当前这一条）。 */
  readonly branches?: () => readonly string[]
  /** 加号面板的「技能」组（取值函数，同上）。 */
  readonly skills?: () => readonly PaletteSkill[]
  /** 加号面板的「MCP」组（取值函数，同上）。 */
  readonly mcpServers?: () => readonly PaletteMcpServer[]
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onAddWorkspace?: () => void
  readonly onSelectBranch?: (branch: string) => void
  readonly onCreateBranch?: (branch: string) => void
  readonly onSubmit?: (text: string) => void
  readonly onStop?: () => void
  readonly onDraftChange?: (text: string) => void
  /**
   * 工具条里「加号之后、批准方式之前」插一格：自动化编辑器把它的三档批准方式放这里
   * （那三档的文案与弹层归 automations 功能，composer 不认识它）。
   */
  readonly leading?: JSX.Element
  /** 字段用法不画加号（原版自动化的指令栏 `attachments={false}`，没有往这一句里加东西的入口）。 */
  readonly addHidden?: boolean
  /** 字段用法没有会话，也就不画上下文余量（原版自动化的指令栏只有批准方式与模型两格）。 */
  readonly gaugeHidden?: boolean
  /** 字段用法不画发送键（自动化的指令栏，提交键是页头那颗）。 */
  readonly submitHidden?: boolean
}

const NO_CONTROLS: readonly SessionConfigControl[] = []

export function Composer(props: ComposerProps) {
  const hasText = signal(false)
  const paletteOpen = signal(false)
  const controls = (): readonly SessionConfigControl[] => props.controls?.() ?? NO_CONTROLS
  const pending = (): boolean => props.controlsPending?.() === true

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

  const groups = (): readonly PaletteGroup[] => {
    const list: PaletteGroup[] = [
      {
        id: 'compose',
        heading: '添加',
        rows: [{ id: 'compose:file', icon: 'Paperclip', label: '添加文件', hint: 'Ctrl+U' }],
      },
    ]
    const modes = modeGroup(controls())
    if (modes !== undefined) list.push(modes)
    const skills = skillsGroup(props.skills?.() ?? [])
    if (skills !== undefined) list.push(skills)
    const mcp = mcpGroup(props.mcpServers?.() ?? [])
    if (mcp !== undefined) list.push(mcp)
    return list
  }

  const pickRow = (row: PaletteRow) => {
    paletteOpen.set(false)
    if (row.id === 'compose:file') return
    /* 技能 / MCP 行：把名字写进草稿（原版插一枚记号；nsh 侧先以文本落草稿，记号节点留待后续切片）。 */
    if (row.id.startsWith('skill:')) {
      editor.insertContent(`${row.id.slice('skill:'.length)} `, 'text')
      hasText.set(!editor.isEmpty)
      return
    }
    if (row.id.startsWith('mcp:')) {
      editor.insertContent(`@mcp:${row.id.slice('mcp:'.length)} `, 'text')
      hasText.set(!editor.isEmpty)
      return
    }
    /* 模式组的一行：点一下就是切换它（on / off）。 */
    const control = controls().find((candidate) => candidate.id === row.id)
    if (control === undefined) return
    props.onSelectControl?.(control.id, control.current === 'on' ? 'off' : 'on')
  }

  return (
    <View style={{ width: '100%' }}>
      <View style={{ position: 'relative', zIndex: 40 }}>
        {/*
         * 开合必须由 If 绑定：ComposerPalette 是普通组件，把 `open={paletteOpen()}` 当 props 传进去
         * 只在首帧读一次（false），面板永远不出来。
         */}
        <If when={paletteOpen()}>
          {() => <ComposerPalette open groups={groups()} onPick={pickRow} onClose={() => paletteOpen.set(false)} />}
        </If>
      </View>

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
            gap: points('cp-control-gap'),
            paddingTop: points('cp-pad-mid'),
            paddingHorizontal: points('cp-inset'),
            paddingBottom: points('cp-inset'),
          }}
        >
          {props.addHidden === true ? null : (
            <ToolButton
              icon="Plus"
              label="添加内容"
              testID="composer-plus"
              active={paletteOpen()}
              onPress={() => paletteOpen.update((held) => !held)}
            />
          )}

          {props.leading}

          {/* 批准方式常显：按下发送前唯一还需人确认的事；同时是切换入口。 */}
          <PermissionPicker
            controls={controls}
            pending={pending}
            onSelect={(controlId, value) => props.onSelectControl?.(controlId, value)}
          />

          <View style={{ flex: 1 }} />

          {/* 上下文余量在模型选择器左侧：先说这条会话还装得下多少，再说这一句由谁来答。 */}
          {props.gaugeHidden === true ? null : <ContextGauge usage={() => props.usage?.()} />}

          {/* 模型选择器挨着「发」：它说的正是这一句将被谁回答。 */}
          <ModelPicker
            controls={controls}
            pending={pending}
            onSelect={(controlId, value) => props.onSelectControl?.(controlId, value)}
          />

          {props.submitHidden === true ? null : (
            <SubmitButton
              active={active() || props.running === true}
              running={props.running === true}
              onPress={press}
            />
          )}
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
            paddingLeft: points('cp-inset'),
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
          <ContextBar
            workspaceName={props.workspaceName}
            workspaces={props.workspaces}
            activeWorkspaceId={props.activeWorkspaceId ?? null}
            branch={props.branch?.() ?? null}
            branches={props.branches?.() ?? []}
            onSelectWorkspace={props.onSelectWorkspace}
            onAddWorkspace={props.onAddWorkspace}
            onSelectBranch={props.onSelectBranch}
            onCreateBranch={props.onCreateBranch}
          />
        </View>
      )}
    </View>
  )
}

/* ── 发送键：四态只在这一处判定（停止 / 继续 / 发送 / 停止中）。 ─────────────────────────────── */

function SubmitButton(props: { readonly active: boolean; readonly running: boolean; readonly onPress: () => void }) {
  return (
    <View
      testID="composer-submit"
      role="button"
      accessibilityLabel={props.running ? '停止' : '发送'}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-accent-hover') }}
      style={{
        width: points('cp-control'),
        height: points('cp-control'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.active ? color('cp-accent') : color('cp-accent-idle'),
        opacity: props.active ? 1 : 0.5,
      }}
    >
      <Icon name={props.running ? 'Square' : 'ArrowUp'} color={color('cp-accent-foreground')} />
    </View>
  )
}

/* ── 工具条圆钮（加号）：cp-pill 见方、悬停 cp-input-hover。 ───────────────────────────────── */

function ToolButton(props: {
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly label: string
  readonly testID: string
  readonly active: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-input-hover') }}
      style={{
        width: points('cp-pill'),
        height: points('cp-pill'),
        flexShrink: 0,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.active ? color('cp-input-hover') : 'transparent',
      }}
    >
      <Icon name={props.icon} color={props.active ? color('cp-ink') : color('cp-ink-muted')} />
    </View>
  )
}

/* ── 上下文栏：项目胶囊 + 分支 chip（与 DOM 版 composer-context 同一编排）。 ─────────────────── */

function ContextBar(props: {
  readonly workspaceName: string | null
  readonly workspaces: readonly { readonly id: string; readonly name: string }[] | undefined
  readonly activeWorkspaceId: string | null
  readonly branch: string | null
  readonly branches: readonly string[]
  readonly onSelectWorkspace: ((workspaceId: string) => void) | undefined
  readonly onAddWorkspace: (() => void) | undefined
  readonly onSelectBranch: ((branch: string) => void) | undefined
  readonly onCreateBranch: ((branch: string) => void) | undefined
}) {
  return (
    <>
      {props.workspaces === undefined ? (
        <>
          <Icon name="FolderClosed" color={color('cp-ink-muted')} />
          <Text
            testID="composer-context-label"
            style={{ fontSize: 13, lineHeight: 19.5, color: color('cp-ink-muted') }}
          >
            {props.workspaceName ?? '选择项目'}
          </Text>
        </>
      ) : (
        <WorkspacePicker
          currentId={props.activeWorkspaceId}
          choices={props.workspaces}
          onChoose={(workspaceId) => props.onSelectWorkspace?.(workspaceId)}
          onBrowse={() => props.onAddWorkspace?.()}
        />
      )}

      {/* 分支不是 git 仓库时整个不存在（上游不交 props 就不渲染）。 */}
      {props.branch === null ? null : (
        <BranchPicker
          branch={props.branch}
          branches={props.branches}
          onSwitch={(branch) => props.onSelectBranch?.(branch)}
          onCreate={(branch) => props.onCreateBranch?.(branch)}
        />
      )}
    </>
  )
}
