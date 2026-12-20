import {
  type AutocompleteProviderFactory,
  type ExtensionApprovalAnswer,
  type ExtensionApprovalPrompt,
  type ExtensionAskDialogQuestion,
  type ExtensionAskDialogResult,
  type ExtensionCustomFactory,
  type ExtensionCustomOptions,
  type ExtensionFormDialogResult,
  type ExtensionTheme,
  type ExtensionUIContext,
  type ExtensionUIDialogOptions,
  type ExtensionUISelectItem,
  type ExtensionUiFactory,
  type ExtensionWidgetContent,
  type ExtensionWidgetOptions,
  getExtensionUISelectOptionLabel,
  type TerminalInputHandler,
} from '@oh-my-pi/pi-coding-agent/extensibility/extensions/types'
import { parseHtmlForm } from '@oh-my-pi/pi-coding-agent/tools/html-form/parse'
import {
  setTheme as applyTheme,
  getAvailableThemesWithPaths,
  getThemeByName,
} from '@oh-my-pi/pi-coding-agent/ui/theme/service'
import { bold, currentTheme, inverse, strikethrough, type Theme, underline } from '@oh-my-pi/pi-tui/theme/index'
import type { InteractionAnswer } from '@poietica/runtime-protocol'
import {
  type ApprovalPrompt,
  approvalDetailOf,
  approvalGrantsSession,
  approvalInteraction,
  approvalToolOf,
} from './approval'
import type { AskOptions, InteractionBroker } from './broker'
import { askQuestionsOf, askResultOf, formQuestionsOf, formResultOf, questionInteraction } from './questions'

export interface UiContextHooks {
  readonly grantTool?: (tool: string) => void
}

export function createUiContext(broker: InteractionBroker, hooks: UiContextHooks = {}): ExtensionUIContext {
  return boundMethods(new OmpUiContext(broker, hooks))
}

function boundMethods<T extends object>(target: T): T {
  const proto: object = Object.getPrototypeOf(target)
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === 'constructor') continue
    const method: unknown = Object.getOwnPropertyDescriptor(proto, name)?.value
    if (typeof method !== 'function') continue
    Object.defineProperty(target, name, { value: method.bind(target), configurable: true, writable: true })
  }
  return target
}

class OmpUiContext implements ExtensionUIContext {
  readonly timeoutStartsOnPresentation = false

  constructor(
    private readonly broker: InteractionBroker,
    private readonly hooks: UiContextHooks,
  ) {}

  async select(
    title: string,
    options: ExtensionUISelectItem[],
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<string | undefined> {
    const labels = options.map((option) => getExtensionUISelectOptionLabel(option))
    return await this.broker.ask({ kind: 'select', title, options: labels }, selectValueOf, askOptions(dialogOptions))
  }

  async approve(
    prompt: ExtensionApprovalPrompt,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionApprovalAnswer> {
    const tool = approvalToolOf(prompt.full)
    if (tool === null) return 'deny'
    const parsed: ApprovalPrompt = { tool, detail: approvalDetailOf(prompt.full) }
    const sessionScope = prompt.session !== undefined && prompt.session !== null
    const answer = await this.broker.ask(
      approvalInteraction(parsed, { allowSessionScope: sessionScope }),
      (held) => {
        if (approvalGrantsSession(held)) this.hooks.grantTool?.(parsed.tool)
        return held
      },
      askOptions(dialogOptions),
    )
    if (answer.kind !== 'approval' || answer.decision !== 'approve') return 'deny'
    return answer.scope === 'session' && sessionScope ? 'session' : 'once'
  }

  async confirm(title: string, message: string, dialogOptions?: ExtensionUIDialogOptions): Promise<boolean> {
    return await this.broker.ask({ kind: 'confirm', title, message }, confirmValueOf, askOptions(dialogOptions))
  }

  async input(
    title: string,
    placeholder?: string,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<string | undefined> {
    return await this.broker.ask(
      { kind: 'input', title, placeholder: placeholder ?? null, multiline: false },
      inputValueOf,
      askOptions(dialogOptions),
    )
  }

  async editor(
    title: string,
    prefill?: string,
    dialogOptions?: ExtensionUIDialogOptions,
    _editorOptions?: { promptStyle?: boolean },
  ): Promise<string | undefined> {
    return await this.broker.ask(
      { kind: 'input', title, placeholder: prefill ?? null, multiline: true },
      inputValueOf,
      askOptions(dialogOptions),
    )
  }

  async askDialog(
    questions: ExtensionAskDialogQuestion[],
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionAskDialogResult | undefined> {
    const asked = askQuestionsOf(questions)

    if (asked.length === 0) return undefined

    const answer = await this.broker.ask(questionInteraction(asked), askOptions(dialogOptions))
    if (answer.kind !== 'question') return undefined
    return askResultOf(asked, { answers: answer.answers })
  }

  async formDialog(
    html: string,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionFormDialogResult | undefined> {
    const form = parseHtmlForm(html)
    const asked = formQuestionsOf(form)

    if (asked.length === 0) return undefined

    const answer = await this.broker.ask(questionInteraction(asked), askOptions(dialogOptions))
    if (answer.kind !== 'question') return undefined
    const data = formResultOf(form, { answers: answer.answers })
    if (data === undefined) return undefined
    return { data }
  }

  notify(_message: string, _type?: 'info' | 'warning' | 'error'): void {}

  onTerminalInput(_handler: TerminalInputHandler): () => void {
    return () => {}
  }

  setStatus(_key: string, _text: string | undefined): void {}

  setWorkingMessage(_message?: string): void {}

  rerenderMessage(_timestamp: number): void {}

  refreshTranscript(_ids: readonly string[]): void {}

  getLinkClicksAvailable(): boolean {
    return false
  }

  setWidget(_key: string, _content: ExtensionWidgetContent, _options?: ExtensionWidgetOptions): void {}

  setFooter(_factory: ExtensionUiFactory | undefined): void {}

  setHeader(_factory: ExtensionUiFactory | undefined): void {}

  setTitle(_title: string): void {}

  async custom<T>(_factory: ExtensionCustomFactory<T>, _options?: ExtensionCustomOptions): Promise<T> {
    return undefined as T
  }

  setEditorText(_text: string): void {}

  pasteToEditor(_text: string): void {}

  getEditorText(): string {
    return ''
  }

  addAutocompleteProvider(_factory: AutocompleteProviderFactory): void {}

  get theme(): ExtensionTheme {
    return extensionThemeOf(currentTheme())
  }

  async getAllThemes(): Promise<{ name: string; path: string | undefined }[]> {
    return await getAvailableThemesWithPaths()
  }

  async getTheme(name: string): Promise<ExtensionTheme | undefined> {
    const theme = await getThemeByName(name)
    return theme === undefined ? undefined : extensionThemeOf(theme)
  }

  async setTheme(theme: string | Theme): Promise<{ success: boolean; error?: string }> {
    if (typeof theme !== 'string') return { success: false, error: 'Direct theme object not supported' }
    return await applyTheme(theme)
  }

  getToolsExpanded(): boolean {
    return false
  }

  setToolsExpanded(_expanded: boolean): void {}
}

function selectValueOf(answer: InteractionAnswer): string | undefined {
  return answer.kind === 'select' ? (answer.value ?? undefined) : undefined
}

function confirmValueOf(answer: InteractionAnswer): boolean {
  return answer.kind === 'confirm' && answer.value
}

function inputValueOf(answer: InteractionAnswer): string | undefined {
  return answer.kind === 'input' ? (answer.value ?? undefined) : undefined
}

function askOptions(dialogOptions?: ExtensionUIDialogOptions): AskOptions {
  return {
    ...(dialogOptions?.timeout === undefined ? {} : { timeoutMs: dialogOptions.timeout }),
    ...(dialogOptions?.signal === undefined ? {} : { signal: dialogOptions.signal }),
  }
}

const THEME_HELPERS: ReadonlyMap<PropertyKey, (text: string) => string> = new Map([
  ['bold', bold],
  ['underline', underline],
  ['strikethrough', strikethrough],
  ['inverse', inverse],
])

function extensionThemeOf(theme: Theme): ExtensionTheme {
  const italic = (text: string): string => theme.style('em', text)
  return new Proxy(theme, {
    get(target, prop) {
      if (prop === 'italic') return italic
      const helper = THEME_HELPERS.get(prop)
      if (helper !== undefined) return helper
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
    has: (target, prop) => prop === 'italic' || THEME_HELPERS.has(prop) || Reflect.has(target, prop),
  }) as ExtensionTheme
}
