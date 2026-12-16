import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  Button,
  ConfirmDialog,
  color,
  hairline,
  Icon,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
  SettingsSelect,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import { Clipboard, effect, Scroll, signal, Text, View } from 'nsh'

/*
 * 技能页（照 extensions/src/ui/skills-settings.tsx 与 skills-settings.css）：
 * 工具行（搜索框 + 来源筛选 + 「安装」菜单）→ 一张卡里逐行技能（30×30 字形格 + 名称/说明 + 更多菜单 + 开关）。
 * 行 58 高、两侧 6 缩进、悬停 accent；只有 `source === 'user'` 的能停用与移除（其余开关画成禁用并说明原因）。
 * 「查看 SKILL.md」在原版是右坞的一格；nsh 侧右坞按面分账尚未做，这里先用确认框式的只读预览面板（见偏差）。
 */

export interface SkillInfoView {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly source: 'builtin' | 'user' | 'project'
  readonly enabled: boolean
  readonly path: string
}

export interface SkillsCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

type SourceFilter = 'all' | 'managed' | 'project' | 'builtin'

const SOURCE_LABELS: Readonly<Record<Exclude<SourceFilter, 'all'>, string>> = {
  builtin: '内置',
  managed: '本机',
  project: '项目',
}

const SOURCE_ORDER: readonly Exclude<SourceFilter, 'all'>[] = ['builtin', 'managed', 'project']

export class SkillsSession {
  readonly skills = signal<readonly SkillInfoView[] | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly document = signal<{ readonly name: string; readonly markdown: string } | null>(null)
  readonly #core: SkillsCore
  #closed = false

  constructor(core: SkillsCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async load(): Promise<void> {
    try {
      const result = await this.#core.request<{ skills: readonly SkillInfoView[] }>('skills.list', {})
      if (!this.#closed) {
        this.skills.set(result.skills)
        this.failure.set(null)
      }
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('skills.setEnabled', { skillId: id, enabled })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async install(kind: 'directory' | 'zip', path: string): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('skills.install', { source: { kind, path } })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async remove(id: string): Promise<void> {
    this.busy.set(true)
    try {
      await this.#core.request('skills.remove', { skillId: id })
      await this.load()
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async open(id: string): Promise<void> {
    try {
      const result = await this.#core.request<{ markdown: string }>('skills.read', { skillId: id })
      const found = this.skills()?.find((skill) => skill.id === id)
      if (!this.#closed) this.document.set({ name: found?.name ?? id, markdown: result.markdown })
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    }
  }
}

export interface SkillsPageProps {
  readonly session: SkillsSession
  /** 安装技能要选路径：nsh 的 Picker 只能选文件（zip），目录由宿主对话框给（M5）。 */
  readonly pickZip: () => Promise<string | null>
  /** 目录选择（NativeDialog.pickFolder）：不给时保留粘贴绝对路径面板的降级。 */
  readonly pickDirectory?: () => Promise<string | null>
  /** 命令表「从文件夹/zip 安装技能」的请求：打开相应路径面板（NSH 的对话框降级沿用页面自己的入口）。 */
  readonly installRequest?: () => { readonly id: number; readonly kind: 'directory' | 'zip' } | null
  readonly onInstallRequestConsumed?: (id: number) => void
}

export function SkillsPage(props: SkillsPageProps) {
  const session = props.session
  const query = signal('')
  const source = signal<SourceFilter>('all')
  const trashing = signal<SkillInfoView | null>(null)
  const installKind = signal<'directory' | 'zip' | null>(null)
  const installPath = signal('')

  effect(() => {
    void session.load()
  })

  const rows = () => session.skills() ?? []
  const filtered = () => filterSkills(rows(), query(), source())
  const options = () => sourceOptions(rows())

  const startInstall = (kind: 'directory' | 'zip') => {
    installKind.set(kind)
    installPath.set('')
    if (kind === 'zip') {
      void props.pickZip().then((path) => {
        if (path !== null) installPath.set(path)
      })
    }
    if (kind === 'directory' && props.pickDirectory !== undefined) {
      void props.pickDirectory().then((path) => {
        if (path !== null) installPath.set(path)
      })
    }
  }

  const submitInstall = () => {
    const path = installPath().trim()
    const kind = installKind()
    if (path === '' || kind === null) return
    installKind.set(null)
    void session.install(kind, path)
  }

  /* 命令表请求：每次只认新 id，打开路径面板后立刻消费；从菜单点安装仍走同一条 startInstall。 */
  let handledInstallRequest = 0
  effect(() => {
    const request = props.installRequest?.() ?? null
    if (request === null || request.id === handledInstallRequest) return
    handledInstallRequest = request.id
    startInstall(request.kind)
    props.onInstallRequestConsumed?.(request.id)
  })

  return (
    <SettingsContent testID="settings-skills" title="技能">
      <SettingsPage>
        {session.failure() === null ? null : (
          <ErrorBar text={session.failure() ?? ''} onRetry={() => void session.load()} />
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="skills-search"
              value={query()}
              placeholder="搜索名称、说明或路径"
              onChange={(value) => query.set(value)}
            />
          </View>
          <SettingsSelect
            testID="skills-source"
            value={source()}
            options={options()}
            accessibilityLabel="技能来源"
            onChange={(value) => source.set(value as SourceFilter)}
          />
          <AppMenu
            testID="skills-install"
            align="end"
            trigger={
              <View
                role="button"
                accessibilityLabel="安装技能"
                hoverStyle={{ backgroundColor: color('control-hover') }}
                style={{
                  height: 26,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: color('divider'),
                }}
              >
                <Icon name="Plus" color={color('foreground')} size={13} />
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>安装</Text>
              </View>
            }
          >
            <AppMenuItem onSelect={() => startInstall('directory')} testID="skills-install-directory">
              <Icon name="FolderOpen" color={color('muted-foreground')} size={14} />
              <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>从文件夹安装</Text>
            </AppMenuItem>
            <AppMenuItem onSelect={() => startInstall('zip')} testID="skills-install-zip">
              <Icon name="FileArchive" color={color('muted-foreground')} size={14} />
              <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>从 zip 安装</Text>
            </AppMenuItem>
          </AppMenu>
        </View>

        {installKind() === null ? null : (
          <InstallPanel
            kind={installKind() ?? 'directory'}
            path={installPath()}
            busy={session.busy()}
            onPath={(value) => installPath.set(value)}
            onSubmit={submitInstall}
            onCancel={() => installKind.set(null)}
          />
        )}

        {session.skills() === null ? (
          <CardMessage text="正在扫描技能…" />
        ) : filtered().length === 0 ? (
          <CardMessage text="没有匹配的技能。" />
        ) : (
          <View
            style={{
              paddingVertical: 6,
              borderWidth: hairline(),
              borderColor: color('settings-frame'),
              borderRadius: 12,
              backgroundColor: color('card'),
              overflow: 'hidden',
            }}
          >
            <Each of={filtered()} key={(skill) => skill.id}>
              {(skill) => (
                <SkillRow
                  skill={skill()}
                  onOpen={() => void session.open(skill().id)}
                  onToggle={(enabled) => void session.setEnabled(skill().id, enabled)}
                  onTrash={() => trashing.set(skill())}
                />
              )}
            </Each>
          </View>
        )}
      </SettingsPage>

      <ConfirmDialog
        open={trashing() !== null}
        testID="skill-remove-dialog"
        title={trashing() === null ? '' : `移除 ${trashing()?.name ?? ''}？`}
        description={
          trashing() === null ? '' : `会把 ${trashing()?.name ?? ''} 的整个目录移到系统回收站，可以从系统回收站恢复。`
        }
        confirmLabel="移到回收站"
        destructive
        onClose={() => trashing.set(null)}
        onConfirm={() => {
          const skill = trashing()
          trashing.set(null)
          if (skill !== null) void session.remove(skill.id)
        }}
      />

      {session.document() === null ? null : (
        <SkillDocumentOverlay
          document={session.document() ?? { name: '', markdown: '' }}
          onClose={() => session.document.set(null)}
          onCopy={() => {
            const held = session.document()
            if (held !== null) void Clipboard.writeText(held.markdown).catch(() => undefined)
          }}
        />
      )}
    </SettingsContent>
  )
}

function SkillRow(props: {
  readonly skill: SkillInfoView
  readonly onOpen: () => void
  readonly onToggle: (enabled: boolean) => void
  readonly onTrash: () => void
}) {
  const writable = props.skill.source === 'user'
  return (
    <View
      testID={`skill-${props.skill.id}`}
      style={{
        position: 'relative',
        minHeight: 58,
        marginHorizontal: 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 7,
        paddingHorizontal: 10,
        borderRadius: 9,
      }}
    >
      <View
        role="button"
        accessibilityLabel={props.skill.name}
        onPress={props.onOpen}
        hoverStyle={{ backgroundColor: color('accent') }}
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 8 }}
      >
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 8,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: color('divider'),
          }}
        >
          <Icon name="PackageOpen" color={color('muted-foreground')} size={14} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 16.9,
              fontWeight: '550',
              numberOfLines: 1,
              color: color('foreground'),
            }}
          >
            {props.skill.name}
          </Text>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16.8,
              numberOfLines: 1,
              color: color('muted-foreground'),
            }}
          >
            {props.skill.description === '' ? props.skill.path : props.skill.description}
          </Text>
        </View>
      </View>

      <AppMenu
        align="end"
        trigger={
          <View
            role="button"
            accessibilityLabel={`${props.skill.name} 的更多操作`}
            hoverStyle={{ backgroundColor: color('divider') }}
            style={{ width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="MoreHorizontal" color={color('muted-foreground')} size={15} />
          </View>
        }
      >
        <AppMenuItem
          onSelect={() => {
            void Clipboard.writeText(props.skill.path).catch(() => undefined)
          }}
        >
          <Icon name="Copy" color={color('muted-foreground')} size={14} />
          <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>复制路径</Text>
        </AppMenuItem>
        {writable ? (
          <>
            <AppMenuSeparator />
            <AppMenuItem destructive onSelect={props.onTrash}>
              <Icon name="Trash2" color={color('destructive')} size={14} />
              <Text style={{ fontSize: 13, lineHeight: 18, color: color('destructive') }}>移到回收站</Text>
            </AppMenuItem>
          </>
        ) : null}
      </AppMenu>

      <Switch
        testID={`skill-enabled-${props.skill.id}`}
        size="sm"
        value={props.skill.enabled}
        disabled={!writable}
        accessibilityLabel={`${props.skill.enabled ? '停用' : '启用'} ${props.skill.name}`}
        onChange={props.onToggle}
      />
    </View>
  )
}

/* SKILL.md 的只读预览：原版住在右坞（按设置页分账的一格）；nsh 侧先用铺满卡片的浮层，等右坞分账再做（见 refactor-log）。 */
function SkillDocumentOverlay(props: {
  readonly document: { readonly name: string; readonly markdown: string } | null
  readonly onClose: () => void
  readonly onCopy: () => void
}) {
  if (props.document === null) return null
  const lines = props.document.markdown.split('\n')
  return (
    <View
      testID="skill-document"
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: color('background'),
        flexDirection: 'column',
      }}
    >
      <View
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          borderBottomWidth: hairline(),
          borderBottomColor: color('settings-divider'),
        }}
      >
        <Text
          style={{
            flex: 1,
            fontSize: 13,
            lineHeight: 17.5,
            fontWeight: '550',
            numberOfLines: 1,
            color: color('foreground'),
          }}
        >
          {props.document.name}
        </Text>
        <Button variant="soft" size="xs" onPress={props.onCopy}>
          <Icon name="Copy" color={color('foreground')} size={13} />
          <Text>复制</Text>
        </Button>
        <Button variant="ghost" size="xs" onPress={props.onClose}>
          <Text>关闭</Text>
        </Button>
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ padding: 14, gap: 2 }}>
          <Each of={lines} key="index">
            {(line) => (
              <Text style={{ fontFamily: MONO, fontSize: 12, lineHeight: 18, color: color('foreground') }}>
                {line() === '' ? ' ' : line()}
              </Text>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  )
}

function CardMessage(props: { readonly text: string }) {
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 40,
        paddingHorizontal: 14,
        borderWidth: hairline(),
        borderColor: color('settings-frame'),
        borderRadius: 12,
        backgroundColor: color('card'),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: color('muted-foreground') }}>
        {props.text}
      </Text>
    </View>
  )
}

function ErrorBar(props: { readonly text: string; readonly onRetry: () => void }) {
  return (
    <View
      role="alert"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: color('destructive'),
        borderRadius: 10,
      }}
    >
      <Icon name="CircleAlert" color={color('destructive')} size={14} />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 17.4, color: color('foreground') }}>
        {`技能操作失败：${props.text}`}
      </Text>
      <Button variant="ghost" size="xs" onPress={props.onRetry}>
        <Text>重试</Text>
      </Button>
    </View>
  )
}

function filterSkills(rows: readonly SkillInfoView[], query: string, source: SourceFilter): readonly SkillInfoView[] {
  const needle = query.trim().toLowerCase()
  return rows.filter((skill) => {
    if (source !== 'all' && sourceOf(skill) !== source) return false
    if (needle === '') return true
    return [skill.name, skill.description, skill.path, skill.source].join(' ').toLowerCase().includes(needle)
  })
}

function sourceOptions(rows: readonly SkillInfoView[]) {
  const counts = new Map<Exclude<SourceFilter, 'all'>, number>()
  for (const skill of rows) {
    const kind = sourceOf(skill)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [
    { value: 'all', label: `全部 · ${String(rows.length)}` },
    ...SOURCE_ORDER.filter((kind) => counts.has(kind)).map((kind) => ({
      value: kind,
      label: `${SOURCE_LABELS[kind]} · ${String(counts.get(kind) ?? 0)}`,
    })),
  ]
}

function InstallPanel(props: {
  readonly kind: 'directory' | 'zip'
  readonly path: string
  readonly busy: boolean
  readonly onPath: (value: string) => void
  readonly onSubmit: () => void
  readonly onCancel: () => void
}) {
  return (
    <SettingsGroup title={`从${props.kind === 'zip' ? ' zip ' : '文件夹'}安装`}>
      <View style={{ padding: 14, gap: 8 }}>
        <TextField
          testID="skills-install-path"
          value={props.path}
          placeholder={props.kind === 'zip' ? '技能包 .zip 的绝对路径' : '技能文件夹的绝对路径'}
          onChange={props.onPath}
          onSubmit={props.onSubmit}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            variant="default"
            size="xs"
            disabled={props.path.trim() === '' || props.busy}
            onPress={props.onSubmit}
          >
            <Text>安装</Text>
          </Button>
          <Button variant="ghost" size="xs" onPress={props.onCancel}>
            <Text>取消</Text>
          </Button>
        </View>
      </View>
    </SettingsGroup>
  )
}

function sourceOf(skill: SkillInfoView): Exclude<SourceFilter, 'all'> {
  if (skill.source === 'builtin' || skill.source === 'project') return skill.source
  return 'managed'
}

const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
