/// <reference lib="dom" />

/* 注入页面的浏览器 agent 脚本：整个脚本必须自包含（宿主按 toString() 注入页面）。 */
export function browserPageAgent(action: string, args: Record<string, unknown>): Promise<unknown> {
  interface AgentError extends Error {
    code?: string
  }

  interface AgentState {
    refs: Map<string, Element>
    seq: number
  }

  interface Editable {
    kind: 'input' | 'textarea' | 'contenteditable'
    element: HTMLElement
  }

  interface SnapshotArgs {
    selector: string | null
    includeText: boolean
    includeElements: boolean
    includeHidden: boolean
    viewportOnly: boolean
    maxElements: number
    maxTextChars: number
  }

  const STATE_KEY = '__poieticaBrowserAgentState'
  const MAX_STRING = 50000
  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role], [onclick], [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])'
  const INTERACTIVE_LIST =
    'a[href], button, input, select, textarea, summary, [role], [onclick], [tabindex], [contenteditable]:not([contenteditable="false"])'
  const TEXT_CANDIDATES =
    'a, button, [role], input, select, textarea, summary, label, h1, h2, h3, h4, h5, h6, li, td, th, dt, dd, span, div, p'
  const INPUT_ROLES: Record<string, string> = {
    button: 'button',
    submit: 'button',
    reset: 'button',
    image: 'button',
    checkbox: 'checkbox',
    radio: 'radio',
    range: 'slider',
    number: 'spinbutton',
    search: 'searchbox',
    email: 'textbox',
    tel: 'textbox',
    url: 'textbox',
    text: 'textbox',
    password: 'textbox',
    file: 'button',
    color: 'button',
  }
  const BLOCKED_INPUT_TYPES = [
    'checkbox',
    'radio',
    'file',
    'submit',
    'button',
    'reset',
    'image',
    'range',
    'color',
    'hidden',
  ]
  const KEY_META: Record<string, { key: string; code: string; keyCode: number }> = {
    Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
    Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
    Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
    Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
    PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
    Home: { key: 'Home', code: 'Home', keyCode: 36 },
    End: { key: 'End', code: 'End', keyCode: 35 },
    Space: { key: ' ', code: 'Space', keyCode: 32 },
  }
  const ARROW_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
  const CLICK_FRACTIONS: Array<[number, number]> = [
    [0.5, 0.5],
    [0.5, 0.25],
    [0.5, 0.75],
    [0.25, 0.5],
    [0.75, 0.5],
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ]

  // 注入页面的脚本不能引用模块里的 AppError，这里用带错误码的页面 Error 传给外层统一转成结果。
  const ErrorCtor = Error
  function fail(code: string, message: string): never {
    const error = new ErrorCtor(message) as AgentError
    error.code = code
    throw error
  }

  function str(value: unknown): string {
    return typeof value === 'string' ? value : ''
  }

  function optStr(value: unknown): string | null {
    return typeof value === 'string' ? value : null
  }

  function num(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  }

  function bool(value: unknown): boolean {
    return value === true
  }

  function clean(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
  }

  function clip(value: string, max: number): string {
    return value.length > max ? value.slice(0, max - 1) + '…' : value
  }

  function stateOf(): AgentState {
    const host = window as unknown as Record<string, unknown>
    const held = host[STATE_KEY] as AgentState | undefined
    if (held !== undefined) return held
    const fresh: AgentState = { refs: new Map(), seq: 0 }
    host[STATE_KEY] = fresh
    return fresh
  }

  function deepQueryAll(root: ParentNode, selector: string): Element[] {
    let direct: NodeListOf<Element>
    try {
      direct = root.querySelectorAll(selector)
    } catch {
      fail('bad_selector', '选择器无效：' + selector)
    }
    const found: Element[] = []
    for (let i = 0; i < direct.length; i += 1) found.push(direct[i] as Element)
    const all = root.querySelectorAll('*')
    for (let i = 0; i < all.length; i += 1) {
      const shadow = all[i]?.shadowRoot ?? null
      if (shadow !== null) {
        const inner = deepQueryAll(shadow, selector)
        for (const el of inner) found.push(el)
      }
    }
    return found
  }

  function isVisible(el: Element): boolean {
    if (!el.isConnected) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
    return style.opacity !== '0'
  }

  function inViewportRect(rect: {
    left: number
    top: number
    right: number
    bottom: number
    width: number
    height: number
  }): boolean {
    if (rect.width <= 0 || rect.height <= 0) return false
    return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
  }

  function isDisabled(el: Element): boolean {
    return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true'
  }

  function explicitRoleOf(el: Element): string | null {
    const explicit = el.getAttribute('role')
    if (explicit === null) return null
    const first = clean(explicit).split(' ')[0] ?? ''
    return first === '' ? null : first
  }

  function inputRoleOf(el: Element): string {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return INPUT_ROLES[type] ?? 'textbox'
  }

  function implicitRoleOf(el: Element): string | null {
    const tag = el.localName
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : null
    if (tag === 'select') return (el as HTMLSelectElement).multiple ? 'listbox' : 'combobox'
    if (tag === 'input') return inputRoleOf(el)
    if (/^h[1-6]$/.test(tag)) return 'heading'
    const fixed: Record<string, string> = {
      button: 'button',
      summary: 'button',
      textarea: 'textbox',
      option: 'option',
      img: 'img',
    }
    return fixed[tag] ?? null
  }

  function roleOf(el: Element): string | null {
    return explicitRoleOf(el) ?? implicitRoleOf(el)
  }

  function labelledByText(el: Element): string {
    const ids = el.getAttribute('aria-labelledby')
    if (ids === null) return ''
    const parts = ids
      .split(/\s+/)
      .map((id) => clean(document.getElementById(id)?.textContent ?? ''))
      .filter((text) => text !== '')
    return parts.length === 0 ? '' : clip(parts.join(' '), 120)
  }

  function labelsTextOf(el: Element): string {
    const labels = (el as HTMLInputElement).labels
    if (labels === null || labels === undefined || labels.length === 0) return ''
    const text = Array.from(labels)
      .map((item) => item.textContent ?? '')
      .join(' ')
    return clip(clean(text), 120)
  }

  function firstAttr(el: Element, names: readonly string[]): string {
    for (const name of names) {
      const attr = el.getAttribute(name)
      if (attr !== null && clean(attr) !== '') return clip(clean(attr), 120)
    }
    return ''
  }

  function isButtonInput(el: Element): boolean {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return type === 'button' || type === 'submit' || type === 'reset'
  }

  function inputNameOf(el: Element): string {
    const fromLabels = labelsTextOf(el)
    if (fromLabels !== '') return fromLabels
    const fromAttr = firstAttr(el, ['placeholder', 'title', 'alt'])
    if (fromAttr !== '') return fromAttr
    if (el.localName === 'input' && isButtonInput(el)) {
      const value = clean((el as HTMLInputElement).value)
      if (value !== '') return clip(value, 120)
    }
    return clip(clean(el.getAttribute('name') ?? ''), 120)
  }

  function nameOf(el: Element): string {
    const aria = el.getAttribute('aria-label')
    if (aria !== null && clean(aria) !== '') return clip(clean(aria), 120)
    const labelled = labelledByText(el)
    if (labelled !== '') return labelled
    const tag = el.localName
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return inputNameOf(el)
    const text = clean((el as HTMLElement).innerText ?? el.textContent ?? '')
    if (text !== '') return clip(text, 120)
    return firstAttr(el, ['title', 'alt'])
  }

  function rawValueOf(el: Element): string {
    const tag = el.localName
    if (tag === 'input') return (el as HTMLInputElement).value
    if (tag === 'textarea') return (el as HTMLTextAreaElement).value
    if (tag === 'select') {
      return Array.from((el as HTMLSelectElement).selectedOptions)
        .map((option) => option.textContent ?? '')
        .join(', ')
    }
    if ((el as HTMLElement).isContentEditable === true) return (el as HTMLElement).innerText ?? ''
    return ''
  }

  function describe(el: Element | null): string {
    if (el === null) return '(none)'
    const tag = el.localName
    const role = roleOf(el)
    const name = nameOf(el)
    const roleText = role !== null && role !== tag && role !== 'textbox' && role !== 'link' ? ' role=' + role : ''
    return '<' + tag + roleText + '>' + (name === '' ? '' : ' "' + clip(name, 80) + '"')
  }

  function snapshotArgsOf(a: Record<string, unknown>): SnapshotArgs {
    return {
      selector: optStr(a.selector),
      includeText: bool(a.includeText),
      includeElements: bool(a.includeElements),
      includeHidden: bool(a.includeHidden),
      viewportOnly: bool(a.viewportOnly),
      maxElements: Math.max(1, Math.min(400, num(a.maxElements, 120))),
      maxTextChars: Math.max(200, Math.min(60000, num(a.maxTextChars, 8000))),
    }
  }

  function snapshotRoot(selector: string | null): ParentNode {
    if (selector === null || selector.trim() === '') return document
    const first = deepQueryAll(document, selector.trim())[0]
    if (first === undefined) fail('not_found', '页面上找不到选择器匹配的元素：' + selector)
    return first
  }

  function snapshotValueOf(el: Element): string | null {
    if (el.localName === 'input') {
      const input = el as HTMLInputElement
      const type = (input.type || 'text').toLowerCase()
      if (type === 'password' || type === 'hidden' || type === 'file') return null
      return input.value === '' ? null : clip(input.value, 120)
    }
    const value = rawValueOf(el)
    return value === '' ? null : clip(value, 120)
  }

  function snapshotHrefOf(el: Element): string | null {
    if (el.localName !== 'a') return null
    const href = clip((el as HTMLAnchorElement).href || el.getAttribute('href') || '', 300)
    return href === '' ? null : href
  }

  function snapshotItemOf(el: Element, ref: string): Record<string, unknown> {
    const input = el.localName === 'input' ? (el as HTMLInputElement) : null
    const inputType = input === null ? null : (input.type || 'text').toLowerCase()
    const placeholderAttr = el.getAttribute('placeholder')
    const placeholder = placeholderAttr === null ? null : clip(clean(placeholderAttr), 120)
    const checked = input !== null && (inputType === 'checkbox' || inputType === 'radio') ? input.checked : null
    return {
      ref,
      tag: el.localName,
      type: inputType,
      role: roleOf(el),
      name: nameOf(el),
      value: snapshotValueOf(el),
      placeholder: placeholder === '' ? null : placeholder,
      href: snapshotHrefOf(el),
      checked,
      disabled: isDisabled(el),
      inViewport: inViewportRect(el.getBoundingClientRect()),
    }
  }

  function includeInSnapshot(el: Element, args: SnapshotArgs): boolean {
    const role = roleOf(el)
    if (role === 'none' || role === 'presentation') return false
    if (!args.includeHidden && !isVisible(el)) return false
    return !(args.viewportOnly && !inViewportRect(el.getBoundingClientRect()))
  }

  function collectSnapshotElements(
    root: ParentNode,
    args: SnapshotArgs,
    state: AgentState,
  ): { elements: Record<string, unknown>[]; truncated: boolean } {
    const elements: Record<string, unknown>[] = []
    let truncated = false
    for (const el of deepQueryAll(root, INTERACTIVE)) {
      if (elements.length >= args.maxElements) {
        truncated = true
        break
      }
      if (!includeInSnapshot(el, args)) continue
      state.seq += 1
      const ref = '@e' + String(state.seq)
      state.refs.set(ref, el)
      elements.push(snapshotItemOf(el, ref))
    }
    return { elements, truncated }
  }

  function snapshotTextOf(root: ParentNode, maxChars: number): { text: string; truncated: boolean } {
    const source = root === document ? document.body : (root as Element)
    const raw = source === null ? '' : ((source as HTMLElement).innerText ?? source.textContent ?? '')
    const normalized = raw
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (normalized.length > maxChars) return { text: normalized.slice(0, maxChars), truncated: true }
    return { text: normalized, truncated: false }
  }

  function viewportInfo(): Record<string, number> {
    const doc = document.documentElement
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      scrollWidth: Math.max(doc?.scrollWidth ?? 0, document.body?.scrollWidth ?? 0),
      scrollHeight: Math.max(doc?.scrollHeight ?? 0, document.body?.scrollHeight ?? 0),
      devicePixelRatio: window.devicePixelRatio || 1,
    }
  }

  function snapshot(a: Record<string, unknown>): unknown {
    const state = stateOf()
    state.refs.clear()
    state.seq = 0
    const options = snapshotArgsOf(a)
    const root = snapshotRoot(options.selector)
    const collected = options.includeElements
      ? collectSnapshotElements(root, options, state)
      : { elements: [], truncated: false }
    const text = options.includeText ? snapshotTextOf(root, options.maxTextChars) : { text: '', truncated: false }
    return {
      ok: true,
      snapshot: {
        url: location.href,
        title: document.title,
        readyState: document.readyState,
        viewport: viewportInfo(),
        text: options.includeText ? text.text : null,
        textTruncated: text.truncated,
        elements: collected.elements,
        elementsTruncated: collected.truncated,
        frameCount: document.querySelectorAll('iframe, frame').length,
      },
    }
  }

  function normalizeRef(ref: string): string {
    const text = ref.trim()
    return text.startsWith('@') ? text : '@' + text
  }

  function isInteractiveElement(el: Element): boolean {
    try {
      return el.matches(INTERACTIVE_LIST)
    } catch {
      return false
    }
  }

  function candidateLabel(el: Element): string {
    const tag = el.localName
    if (tag === 'input' || tag === 'textarea') {
      return str((el as HTMLInputElement).value) || str(el.getAttribute('placeholder'))
    }
    return (el as HTMLElement).innerText ?? el.textContent ?? ''
  }

  function textMatchScore(el: Element, needle: string): number | null {
    if (!isVisible(el)) return null
    const text = clean(candidateLabel(el)).toLowerCase()
    if (text === '') return null
    const exact = text === needle
    if (!exact && !text.includes(needle)) return null
    return (exact ? 0 : 2) + (isInteractiveElement(el) ? 0 : 1) + text.length / 10000
  }

  function findByText(wanted: string): Element {
    const needle = clean(wanted).toLowerCase()
    if (needle === '') fail('bad_target', 'text 不能为空')
    let best: Element | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const el of deepQueryAll(document, TEXT_CANDIDATES)) {
      const score = textMatchScore(el, needle)
      if (score !== null && score < bestScore) {
        bestScore = score
        best = el
      }
    }
    if (best === null) fail('not_found', '页面上找不到文本匹配的可见元素：' + wanted)
    return best
  }

  function resolveByRef(value: Record<string, unknown>): Element | null {
    const ref = optStr(value.ref)
    if (ref === null || ref.trim() === '') return null
    const el = stateOf().refs.get(normalizeRef(ref))
    if (el === undefined || !el.isConnected) {
      fail('stale_ref', '引用 ' + ref + ' 已失效（页面已更新或导航），先用 browser_snapshot 重新获取')
    }
    return el
  }

  function resolveBySelector(value: Record<string, unknown>): Element | null {
    const selector = optStr(value.selector)
    if (selector === null || selector.trim() === '') return null
    const found = deepQueryAll(document, selector.trim())
    const el = found.find((candidate) => isVisible(candidate)) ?? found[0]
    if (el === undefined) fail('not_found', '页面上找不到选择器匹配的元素：' + selector)
    return el
  }

  function resolveTarget(target: unknown): Element {
    if (typeof target !== 'object' || target === null) {
      fail('bad_target', '缺少目标元素：请提供 ref、selector 或 text')
    }
    const value = target as Record<string, unknown>
    const byRef = resolveByRef(value)
    if (byRef !== null) return byRef
    const bySelector = resolveBySelector(value)
    if (bySelector !== null) return bySelector
    const text = optStr(value.text)
    if (text !== null && text.trim() !== '') return findByText(text.trim())
    fail('bad_target', '缺少目标元素：请提供 ref、selector 或 text')
  }

  function scrollIntoViewSafe(el: Element): void {
    try {
      el.scrollIntoView({ block: 'center', inline: 'center' })
    } catch {
      try {
        el.scrollIntoView()
      } catch {
        /* ignore */
      }
    }
  }

  function elementAt(x: number, y: number): Element | null {
    let hit = document.elementFromPoint(x, y)
    while (hit !== null && hit.shadowRoot !== null) {
      const inner = hit.shadowRoot.elementFromPoint(x, y)
      if (inner === null || inner === hit) break
      hit = inner
    }
    return hit
  }

  function hitOf(el: Element, x: number, y: number): boolean {
    const hit = elementAt(x, y)
    if (hit === null) return false
    return hit === el || el.contains(hit)
  }

  function firstHitPoint(el: Element, rect: DOMRect): { x: number; y: number } | null {
    for (const pair of CLICK_FRACTIONS) {
      const x = rect.left + rect.width * pair[0]
      const y = rect.top + rect.height * pair[1]
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue
      if (hitOf(el, x, y)) return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }
    }
    return null
  }

  function coveredFailure(el: Element, rect: DOMRect): never {
    const cover = elementAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (cover === null) fail('not_visible', '元素不在可见区域内：' + describe(el))
    fail('covered', '元素 ' + describe(el) + ' 被 ' + describe(cover) + ' 遮挡，无法点击；可先关闭遮挡层或重新获取快照')
  }

  function clickPoint(el: Element): { x: number; y: number } {
    if (isDisabled(el)) fail('disabled', '元素处于禁用状态：' + describe(el))
    scrollIntoViewSafe(el)
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) fail('not_visible', '元素不可见：' + describe(el))
    const point = firstHitPoint(el, rect)
    if (point !== null) return point
    return coveredFailure(el, rect)
  }

  function prepareClick(a: Record<string, unknown>): unknown {
    const el = resolveTarget(a.target)
    const point = clickPoint(el)
    return { ok: true, x: point.x, y: point.y, detail: describe(el) }
  }

  function dispatchMouse(target: Element, type: string, init: Record<string, unknown>): void {
    try {
      if (type.startsWith('pointer') && typeof PointerEvent === 'function') {
        target.dispatchEvent(new PointerEvent(type, init as PointerEventInit))
      } else {
        target.dispatchEvent(new MouseEvent(type, init as MouseEventInit))
      }
    } catch {
      /* ignore */
    }
  }

  function focusQuietly(el: Element): void {
    try {
      if (typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus({ preventScroll: true })
    } catch {
      /* ignore */
    }
  }

  function domClick(a: Record<string, unknown>): unknown {
    const el = resolveTarget(a.target)
    const point = clickPoint(el)
    focusQuietly(el)
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: point.x,
      clientY: point.y,
      button: 0,
      detail: 1,
    }
    dispatchMouse(el, 'pointerdown', { ...base, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true })
    dispatchMouse(el, 'mousedown', { ...base, buttons: 1 })
    dispatchMouse(el, 'pointerup', { ...base, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true })
    dispatchMouse(el, 'mouseup', { ...base, buttons: 0 })
    if (typeof (el as HTMLElement).click === 'function') (el as HTMLElement).click()
    else dispatchMouse(el, 'click', { ...base, buttons: 0 })
    return { ok: true, detail: describe(el) }
  }

  function editableOf(el: Element): Editable {
    const tag = el.localName
    if (tag === 'textarea') return { kind: 'textarea', element: el as HTMLTextAreaElement }
    if (tag === 'input') {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
      if (BLOCKED_INPUT_TYPES.includes(type)) {
        fail('not_editable', '这不是文本输入控件：' + describe(el) + '（type=' + type + '）')
      }
      return { kind: 'input', element: el as HTMLInputElement }
    }
    if ((el as HTMLElement).isContentEditable === true) {
      return { kind: 'contenteditable', element: el as HTMLElement }
    }
    fail('not_editable', '这不是可输入的元素：' + describe(el))
  }

  function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    const proto = el.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
    if (descriptor !== undefined && descriptor.set !== undefined) descriptor.set.call(el, value)
    else el.value = value
  }

  function dispatchInput(el: Element, text: string): void {
    let event: Event
    try {
      event = new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text })
    } catch {
      event = new Event('input', { bubbles: true, composed: true })
    }
    el.dispatchEvent(event)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function focusEditable(el: HTMLElement): void {
    scrollIntoViewSafe(el)
    focusQuietly(el)
  }

  function selectAll(editable: Editable): void {
    if (editable.kind === 'contenteditable') {
      const selection = window.getSelection()
      if (selection === null) return
      const range = document.createRange()
      range.selectNodeContents(editable.element)
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    try {
      ;(editable.element as HTMLInputElement).select()
    } catch {
      /* ignore */
    }
  }

  function caretToEnd(editable: Editable): void {
    if (editable.kind === 'contenteditable') {
      const selection = window.getSelection()
      if (selection === null) return
      const range = document.createRange()
      range.selectNodeContents(editable.element)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    const el = editable.element as HTMLInputElement
    try {
      el.setSelectionRange(el.value.length, el.value.length)
    } catch {
      /* ignore */
    }
  }

  function editableValueOf(editable: Editable): string {
    if (editable.kind === 'contenteditable') return editable.element.innerText ?? ''
    return rawValueOf(editable.element)
  }

  function clearEditable(editable: Editable, clear: boolean): void {
    if (!clear) {
      caretToEnd(editable)
      return
    }
    if (editable.kind !== 'contenteditable') {
      setNativeValue(editable.element as HTMLInputElement, '')
      dispatchInput(editable.element, '')
      return
    }
    selectAll(editable)
    let deleted = false
    try {
      deleted = document.execCommand('delete')
    } catch {
      deleted = false
    }
    if (!deleted) editable.element.textContent = ''
  }

  function prepareType(a: Record<string, unknown>): unknown {
    const el = resolveTarget(a.target)
    const editable = editableOf(el)
    focusEditable(editable.element)
    clearEditable(editable, bool(a.clear))
    return { ok: true, detail: describe(el), baseline: editableValueOf(editable) }
  }

  function setEditableValue(editable: Editable, value: string, typed: string): void {
    if (editable.kind === 'contenteditable') {
      editable.element.textContent = value
      dispatchInput(editable.element, typed)
      return
    }
    setNativeValue(editable.element as HTMLInputElement, value)
    dispatchInput(editable.element, typed)
  }

  function submitForm(el: Element): boolean {
    const form = (el as HTMLInputElement).form ?? el.closest('form')
    if (form === null || form === undefined) return false
    const submitter = form.querySelector(
      'button[type="submit"], input[type="submit"], button:not([type])',
    ) as HTMLElement | null
    try {
      if (submitter !== null) submitter.click()
      else if (typeof (form as HTMLFormElement).requestSubmit === 'function') (form as HTMLFormElement).requestSubmit()
      else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      return true
    } catch {
      return false
    }
  }

  function dispatchEnter(el: Element): boolean {
    const init = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
    const down = new KeyboardEvent('keydown', init)
    const proceed = el.dispatchEvent(down)
    if (proceed) {
      el.dispatchEvent(new KeyboardEvent('keypress', init))
      const submitted = submitForm(el)
      const tag = el.localName
      if (!submitted && (tag === 'button' || (tag === 'a' && el.hasAttribute('href')))) {
        ;(el as HTMLElement).click()
      }
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init))
    return proceed
  }

  function submitEditable(el: Element): boolean {
    if (submitForm(el)) return true
    dispatchEnter(el)
    return true
  }

  function finishType(a: Record<string, unknown>): unknown {
    const el = resolveTarget(a.target)
    const editable = editableOf(el)
    const text = str(a.text)
    const clear = bool(a.clear)
    const submit = bool(a.submit)
    const baseline = str(a.baseline)
    const actual = editableValueOf(editable)
    const typedOk = text === '' || actual.trim() !== baseline.trim()
    if (!typedOk) setEditableValue(editable, clear ? text : baseline + text, text)
    const value = editableValueOf(editable)
    const submitted = submit ? submitEditable(el) : false
    return {
      ok: true,
      detail: describe(el),
      value: clip(value, 2000),
      submitted,
      fallback: !typedOk,
    }
  }

  function domType(a: Record<string, unknown>): unknown {
    const el = resolveTarget(a.target)
    const editable = editableOf(el)
    const text = str(a.text)
    const clear = bool(a.clear)
    const submit = bool(a.submit)
    focusEditable(editable.element)
    const before = editableValueOf(editable)
    setEditableValue(editable, clear ? text : before + text, text)
    const value = editableValueOf(editable)
    const submitted = submit ? submitEditable(el) : false
    return { ok: true, detail: describe(el), value: clip(value, 2000), submitted }
  }

  function preparePress(a: Record<string, unknown>): unknown {
    if (a.target !== null && a.target !== undefined) {
      const el = resolveTarget(a.target)
      scrollIntoViewSafe(el)
      focusQuietly(el)
    }
    return { ok: true, detail: describe(document.activeElement) }
  }

  function isEditableActive(el: Element | null): boolean {
    if (el === null) return false
    const tag = el.localName
    if (tag === 'textarea') return true
    if (tag === 'input') {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
      return !BLOCKED_INPUT_TYPES.includes(type)
    }
    return (el as HTMLElement).isContentEditable === true
  }

  function focusables(): HTMLElement[] {
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'
    return deepQueryAll(document, selector).filter(
      (el) => isVisible(el) && (el as HTMLElement).tabIndex >= 0,
    ) as HTMLElement[]
  }

  function moveFocus(backward: boolean): void {
    const list = focusables()
    if (list.length === 0) return
    const active = document.activeElement
    const index = active === null ? -1 : list.indexOf(active as HTMLElement)
    const next =
      index === -1 ? (backward ? list.length - 1 : 0) : (index + (backward ? -1 : 1) + list.length) % list.length
    try {
      list[next]?.focus()
    } catch {
      /* ignore */
    }
  }

  function blurQuietly(el: Element): void {
    try {
      ;(el as HTMLElement).blur?.()
    } catch {
      /* ignore */
    }
  }

  function deleteSelection(): void {
    try {
      document.execCommand('delete')
    } catch {
      /* ignore */
    }
  }

  function applyScrollKey(key: string, editableActive: boolean): void {
    const page = Math.round(window.innerHeight * 0.85)
    const moves: Record<string, [number, number]> = {
      ArrowDown: [0, 80],
      ArrowUp: [0, -80],
      ArrowLeft: [-80, 0],
      ArrowRight: [80, 0],
      PageDown: [0, page],
      PageUp: [0, -page],
    }
    if (key === 'Space') {
      if (!editableActive) window.scrollBy(0, page)
      return
    }
    if (key === 'Home') {
      window.scrollTo(window.scrollX, 0)
      return
    }
    if (key === 'End') {
      const doc = document.documentElement
      window.scrollTo(window.scrollX, Math.max(doc?.scrollHeight ?? 0, document.body?.scrollHeight ?? 0))
      return
    }
    const move = moves[key]
    if (move !== undefined && !(editableActive && ARROW_KEYS.has(key))) window.scrollBy(move[0], move[1])
  }

  function applyKeyDefault(el: Element, key: string): void {
    if (key === 'Escape') {
      blurQuietly(el)
      return
    }
    if (key === 'Tab') {
      moveFocus(false)
      return
    }
    const editableActive = isEditableActive(document.activeElement)
    if (key === 'Backspace') {
      if (editableActive) deleteSelection()
      return
    }
    applyScrollKey(key, editableActive)
  }

  function domPress(a: Record<string, unknown>): unknown {
    const key = str(a.key)
    let el = document.activeElement ?? document.body ?? document.documentElement
    if (a.target !== null && a.target !== undefined) {
      el = resolveTarget(a.target)
      scrollIntoViewSafe(el)
      focusQuietly(el)
    }
    if (key === 'Enter') {
      const proceed = dispatchEnter(el)
      return { ok: true, detail: describe(el), defaulted: proceed }
    }
    const meta = KEY_META[key]
    if (meta === undefined) fail('bad_args', '不支持的按键：' + key)
    const init = {
      key: meta.key,
      code: meta.code,
      keyCode: meta.keyCode,
      which: meta.keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
    const down = new KeyboardEvent('keydown', init)
    const proceed = el.dispatchEvent(down)
    if (proceed) {
      el.dispatchEvent(new KeyboardEvent('keypress', init))
      applyKeyDefault(el, key)
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init))
    return { ok: true, detail: describe(el), defaulted: proceed }
  }

  function scrollInfo(): Record<string, number> {
    const doc = document.documentElement
    return {
      x: Math.round(window.scrollX),
      y: Math.round(window.scrollY),
      width: Math.max(doc?.scrollWidth ?? 0, document.body?.scrollWidth ?? 0),
      height: Math.max(doc?.scrollHeight ?? 0, document.body?.scrollHeight ?? 0),
    }
  }

  function scrollByDirection(direction: string, amount: number): void {
    if (direction === 'top') {
      window.scrollTo(window.scrollX, 0)
      return
    }
    if (direction === 'bottom') {
      const doc = document.documentElement
      window.scrollTo(window.scrollX, Math.max(doc?.scrollHeight ?? 0, document.body?.scrollHeight ?? 0))
      return
    }
    const vectors: Record<string, [number, number]> = {
      down: [0, amount],
      up: [0, -amount],
      right: [amount, 0],
      left: [-amount, 0],
    }
    const vector = vectors[direction]
    if (vector === undefined) fail('bad_args', '未知滚动方向：' + direction)
    window.scrollBy(vector[0], vector[1])
  }

  function doScroll(a: Record<string, unknown>): unknown {
    const direction = str(a.direction)
    const amount =
      typeof a.amount === 'number' && Number.isFinite(a.amount)
        ? Math.max(0, a.amount)
        : Math.round(window.innerHeight * 0.8)
    if (a.target !== null && a.target !== undefined) {
      const el = resolveTarget(a.target)
      scrollIntoViewSafe(el)
      return { ok: true, scroll: scrollInfo(), detail: describe(el) }
    }
    scrollByDirection(direction, amount)
    return { ok: true, scroll: scrollInfo() }
  }

  function serializeNode(node: Node): unknown {
    if (node.nodeType !== 1) return { node: node.nodeName, text: clip(clean(node.nodeValue ?? ''), 500) }
    const el = node as Element
    const html = el.outerHTML ?? ''
    return {
      node: el.localName,
      text: clip(clean(el.textContent ?? ''), 500),
      html: html.length > 4000 ? html.slice(0, 4000) + '…' : html,
    }
  }

  function serializeOtherPrimitive(value: unknown, kind: string): unknown {
    if (kind === 'function') return '[Function ' + ((value as { name?: string }).name ?? '') + ']'
    return String(value)
  }

  function serializePrimitive(value: unknown): { handled: boolean; value?: unknown } {
    if (value === null) return { handled: true, value: null }
    if (value === undefined) return { handled: true, value: null }
    switch (typeof value) {
      case 'string':
        return { handled: true, value: clip(value, MAX_STRING) }
      case 'number':
        return { handled: true, value: Number.isFinite(value) ? value : String(value) }
      case 'boolean':
        return { handled: true, value }
      case 'bigint':
      case 'symbol':
      case 'function':
        return { handled: true, value: serializeOtherPrimitive(value, typeof value) }
      default:
        return { handled: false }
    }
  }

  function serializeSpecial(object: object): unknown {
    if (typeof Node !== 'undefined' && object instanceof Node) return serializeNode(object)
    if (object instanceof Date) return Number.isNaN(object.getTime()) ? 'Invalid Date' : object.toISOString()
    if (object instanceof Error) return { error: object.name, message: object.message }
    return undefined
  }

  function serializeToJson(object: object, depth: number, seen: WeakSet<object>): unknown {
    const toJson = (object as { toJSON?: unknown }).toJSON
    if (typeof toJson !== 'function') return undefined
    try {
      return serialize((toJson as () => unknown).call(object), depth + 1, seen)
    } catch {
      return undefined
    }
  }

  function serializeArray(value: readonly unknown[], depth: number, seen: WeakSet<object>): unknown[] {
    const max = 200
    const out = value.slice(0, max).map((item) => serialize(item, depth + 1, seen))
    if (value.length > max) out.push('… ' + String(value.length - max) + ' more')
    return out
  }

  function serializeObject(object: object, depth: number, seen: WeakSet<object>): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    const record = object as Record<string, unknown>
    for (const key of Object.keys(record).slice(0, 100)) {
      let prop: unknown
      try {
        prop = record[key]
      } catch {
        prop = '[Unreadable]'
      }
      out[key] = serialize(prop, depth + 1, seen)
    }
    return out
  }

  function serializeContainer(object: object, depth: number, seen: WeakSet<object>): unknown {
    if (Array.isArray(object)) return serializeArray(object, depth, seen)
    if (object instanceof Map) return serialize(Array.from(object.entries()), depth + 1, seen)
    if (object instanceof Set) return serialize(Array.from(object.values()), depth + 1, seen)
    const json = serializeToJson(object, depth, seen)
    if (json !== undefined) return json
    return serializeObject(object, depth, seen)
  }

  function serialize(value: unknown, depth: number, seen: WeakSet<object>): unknown {
    const primitive = serializePrimitive(value)
    if (primitive.handled) return primitive.value
    if (depth > 6) return '[Max depth]'
    const object = value as object
    if (seen.has(object)) return '[Circular]'
    const special = serializeSpecial(object)
    if (special !== undefined) return special
    seen.add(object)
    try {
      return serializeContainer(object, depth, seen)
    } finally {
      seen.delete(object)
    }
  }

  async function evaluate(argsValue: Record<string, unknown>): Promise<unknown> {
    const code = str(argsValue.code)
    if (code.trim() === '') fail('bad_args', 'code 不能为空')
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
      ...parts: string[]
    ) => (...values: unknown[]) => Promise<unknown>
    let fn: (...values: unknown[]) => Promise<unknown>
    try {
      fn = new AsyncFunction('return (' + code + '\n)')
    } catch {
      fn = new AsyncFunction(code)
    }
    const result = await fn()
    return { ok: true, value: serialize(result, 0, new WeakSet<object>()) }
  }

  async function run(): Promise<unknown> {
    switch (action) {
      case 'snapshot':
        return snapshot(args)
      case 'prepareClick':
        return prepareClick(args)
      case 'domClick':
        return domClick(args)
      case 'prepareType':
        return prepareType(args)
      case 'finishType':
        return finishType(args)
      case 'domType':
        return domType(args)
      case 'preparePress':
        return preparePress(args)
      case 'domPress':
        return domPress(args)
      case 'scroll':
        return doScroll(args)
      case 'eval':
        return await evaluate(args)
      default:
        return fail('bad_action', '未知页面操作：' + action)
    }
  }

  return run().catch((error: unknown) => {
    const held = error as AgentError | null
    const message =
      held !== null && held !== undefined && typeof held.message === 'string' ? held.message : String(error)
    const code = held !== null && held !== undefined && typeof held.code === 'string' ? held.code : 'script_error'
    return { ok: false, error: message, code }
  })
}
