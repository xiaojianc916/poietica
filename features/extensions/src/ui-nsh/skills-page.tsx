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
  SettingsPage,
  SettingsSelect,
  Switch,
  TextField,
} from '@poietica/design-system/nsh'
import { Clipboard, effect, keymap, signal, Text, View, type ViewRef } from 'nsh'
import { type SkillDocumentView, skillDocumentOf } from './skill-document'

export type { SkillDocumentFacts, SkillDocumentView } from './skill-document'
export { SkillDocumentPane, type SkillDocumentPaneProps } from './skill-document-pane'

/*
 * 技能页（照 extensions/src/ui/skills-settings.tsx 与 skills-settings.css）：
 * 工具行（搜索框 + 来源筛选 + 「安装」菜单）→ 一张卡里逐行技能（30×30 字形格 + 名称/说明 + 更多菜单 + 开关）。
 * 行 58 高、两侧 6 缩进、悬停 accent；只有 `source === 'user'` 的能停用与移除（其余开关画成禁用并说明原因）。
 * 点一行 / 搜索框回车打开 SKILL.md，文档落在右坞按设置页分账的一格里（无标签条的裸面板）。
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
  on?(method: string, listener: (params: unknown) => void): () => void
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
  readonly document = signal<SkillDocumentView | null>(null)
  readonly #core: SkillsCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: SkillsCore) {
    this.#core = core
    if (core.on !== undefined) {
      this.#unsubscribes.push(
        core.on('skills.changed', () => {
          if (!this.#closed) void this.load()
        }),
      )
    }
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  report(error: unknown): void {
    if (!this.#closed) this.failure.set(messageOf(error))
  }

  showDocument(document: SkillDocumentView): void {
    if (!this.#closed) this.document.set(document)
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

  /** 读一份 SKILL.md，交给调用方决定是开右坞还是收起（同页同一份再点一次收起）。 */
  async loadDocument(id: string): Promise<SkillDocumentView | null> {
    try {
      const result = await this.#core.request<{ markdown: string }>('skills.read', { skillId: id })
      if (this.#closed) return null
      const found = this.skills()?.find((skill) => skill.id === id)
      return skillDocumentOf({ name: found?.name ?? id, path: found?.path ?? id }, result.markdown)
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
      return null
    }
  }
}

export interface SkillsPageProps {
  readonly session: SkillsSession
  /** 系统文件夹选择框（NativeDialog.pickFolder）：取消返回 null。 */
  readonly pickDirectory: () => Promise<string | null>
  /** 系统 zip 文件选择框（NativeDialog.pickZip）：取消返回 null。 */
  readonly pickZip: () => Promise<string | null>
  /** 右坞里的技能文档此刻是否可见（同一行再点一次收起）。 */
  readonly documentVisible?: () => boolean
  readonly onDocumentVisibleChange?: (open: boolean) => void
}

export function SkillsPage(props: SkillsPageProps) {
  const session = props.session
  const query = signal('')
  const source = signal<SourceFilter>('all')
  const trashing = signal<SkillInfoView | null>(null)
  const focusedKey = signal<string | undefined>(undefined)
  const searchFocused = signal(false)
  const rowRefs = new Map<string, ViewRef>()

  effect(() => {
    void session.load()
  })

  const rows = () => session.skills() ?? []
  const filtered = () => filterSkills(rows(), query(), source())
  const options = () => sourceOptions(rows())

  /* 列表换了就把已消失行的引用从表里摘掉：行引用只在当前名册内存在。 */
  effect(() => {
    const alive = new Set((session.skills() ?? []).map((skill) => skill.id))
    for (const key of [...rowRefs.keys()]) {
      if (!alive.has(key)) rowRefs.delete(key)
    }
  })

  effect(() => {
    const key = focusedKey()
    if (key === undefined) return
    rowRefs.get(key)?.reveal({ vertical: 'nearest', animated: false })
  })

  /* 搜索框聚焦时的键盘走位照原版：上下在过滤结果里绕圈，回车打开当前焦点或第一行。 */
  effect(() => {
    if (!searchFocused()) return
    const step = (delta: number) => {
      const list = filtered()
      if (list.length === 0) return
      const current = list.findIndex((skill) => skill.id === focusedKey())
      const origin = Math.max(current, 0)
      const next = (origin + delta + list.length) % list.length
      focusedKey.set(list[next]?.id)
    }
    const openFocused = () => {
      const list = filtered()
      if (list.length === 0) return
      const chosen = list.find((skill) => skill.id === focusedKey()) ?? list[0]
      if (chosen !== undefined) openSkill(chosen)
    }
    const unbindDown = keymap.bind('down', () => step(1), { when: 'always', repeat: true })
    const unbindUp = keymap.bind('up', () => step(-1), { when: 'always', repeat: true })
    const unbindEnter = keymap.bind('enter', openFocused, { when: 'always' })
    return () => {
      unbindDown()
      unbindUp()
      unbindEnter()
    }
  })

  const startInstall = (kind: 'directory' | 'zip') => {
    void (async () => {
      try {
        const path = kind === 'directory' ? await props.pickDirectory() : await props.pickZip()
        if (path === null) return
        await session.install(kind, path)
      } catch (error) {
        session.report(error)
      }
    })()
  }

  const openSkill = (skill: SkillInfoView) => {
    void (async () => {
      const document = await session.loadDocument(skill.id)
      if (document === null) return
      if ((props.documentVisible?.() ?? false) && session.document()?.path === document.path) {
        props.onDocumentVisibleChange?.(false)
        return
      }
      session.showDocument(document)
      props.onDocumentVisibleChange?.(true)
    })()
  }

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
              accessibilityLabel="搜索技能"
              value={query()}
              placeholder="搜索名称、说明或路径"
              leading={<Icon name="Search" color={color('muted-foreground')} size={14} />}
              onFocus={() => searchFocused.set(true)}
              onBlur={() => {
                searchFocused.set(false)
                focusedKey.set(undefined)
              }}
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
                hoverStyle={{ backgroundColor: color('divider') }}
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
              {(skill, index) => (
                <SkillRow
                  skill={skill()}
                  divided={() => index() > 0}
                  focused={() => focusedKey() === skill().id}
                  onOpen={() => openSkill(skill())}
                  onToggle={(enabled) => void session.setEnabled(skill().id, enabled)}
                  onTrash={() => trashing.set(skill())}
                  onRef={(node) => {
                    rowRefs.set(skill().id, node)
                  }}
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
    </SettingsContent>
  )
}

function SkillRow(props: {
  readonly skill: SkillInfoView
  readonly divided: () => boolean
  readonly focused: () => boolean
  readonly onOpen: () => void
  readonly onToggle: (enabled: boolean) => void
  readonly onTrash: () => void
  readonly onRef?: (node: ViewRef) => void
}) {
  const writable = props.skill.source === 'user'
  const hovered = signal(false)
  const focusedWithin = signal(false)
  const moreHovered = signal(false)
  const copied = signal(false)
  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  effect(() => () => {
    if (copiedTimer !== undefined) clearTimeout(copiedTimer)
  })

  const copyPath = () => {
    void Clipboard.writeText(props.skill.path).then(
      () => {
        copied.set(true)
        if (copiedTimer !== undefined) clearTimeout(copiedTimer)
        copiedTimer = setTimeout(() => copied.set(false), 2000)
      },
      () => undefined,
    )
  }

  const revealMore = (): boolean => hovered() || focusedWithin()

  return (
    <View
      ref={props.onRef}
      testID={`skill-${props.skill.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focusedWithin.set(true)}
      onFocusOut={() => focusedWithin.set(false)}
      hoverStyle={{ backgroundColor: color('accent') }}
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
        backgroundColor: props.focused() ? color('accent') : 'transparent',
      }}
    >
      {props.divided() ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 20,
            right: 20,
            height: hairline(),
            backgroundColor: color('settings-divider'),
            pointerEvents: 'none',
          }}
        />
      ) : null}

      <View
        role="button"
        accessibilityLabel={props.skill.name}
        onPress={props.onOpen}
        focusVisibleStyle={{ boxShadow: `inset 0 0 0 2px ${color('ring')}` }}
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 8 }}
      >
        <View
          style={{
            width: 30,
            height: 30,
            flexShrink: 0,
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
            onMouseEnter={() => moreHovered.set(true)}
            onMouseLeave={() => moreHovered.set(false)}
            hoverStyle={{ backgroundColor: color('divider') }}
            style={{
              width: 22,
              height: 22,
              flexShrink: 0,
              borderRadius: 6,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: revealMore() ? 1 : 0,
            }}
          >
            <Icon
              name="MoreHorizontal"
              color={moreHovered() ? color('foreground') : color('muted-foreground')}
              size={15}
            />
          </View>
        }
      >
        <AppMenuItem closeOnSelect={false} onSelect={copyPath}>
          <Icon name={copied() ? 'Check' : 'Copy'} color={color('muted-foreground')} size={14} />
          <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>
            {copied() ? '已复制' : '复制路径'}
          </Text>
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

function sourceOf(skill: SkillInfoView): Exclude<SourceFilter, 'all'> {
  if (skill.source === 'builtin' || skill.source === 'project') return skill.source
  return 'managed'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
