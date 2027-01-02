import { Icon, TextField } from '@poietica/ui/controls'
import { batch, effect, type KeyEvent, keymap, reduceMotion, Scroll, signal, Text, token, View, windowSize } from 'nsh'
import { Button } from 'nsh-ui'
import type { ThreadSession } from './timeline/thread-session'

const BASE_FONT = 14
const INPUT_LINE = BASE_FONT * 1.625
const INPUT_MAX_LINES = 5
const INPUT_MAX_HEIGHT = INPUT_LINE * INPUT_MAX_LINES
const CARD_MAX_HEIGHT = 672
const CARD_VIEWPORT_RATIO = 0.72
const EMPTY_DRAFT: AnswerDraft = { selectedValues: [], customAnswer: '' }
const CARD_KEYS = ['up', 'down', 'left', 'right', 'tab', 'shift+tab', 'enter', 'space', 'escape'] as const

interface QuestionOptionJSON {
  readonly id: string
  readonly label: string
  readonly description?: string
}

interface QuestionJSON {
  readonly id: string
  readonly prompt: string
  readonly context?: string
  readonly header?: string
  readonly multiple: boolean
  readonly options: readonly QuestionOptionJSON[]
}

interface AnswerDraft {
  readonly selectedValues: readonly string[]
  readonly customAnswer: string
}

interface InputHandle {
  focus(): void
  blur(): void
}

export function QuestionDialog(props: { readonly session: ThreadSession; readonly request: unknown }) {
  const questions = questionList(props.request)
  const questionIndex = signal(0)
  const activeOptionIndex = signal(-1)
  const drafts = signal<Readonly<Record<string, AnswerDraft>>>(initialDrafts(questions))
  const customHeights = signal<Readonly<Record<string, number>>>({})
  const inputFocused = signal(false)
  const composing = signal(false)
  const cardFocused = signal(false)
  let card: { focus(): void } | null = null
  let input: InputHandle | null = null

  const currentQuestion = (): QuestionJSON | undefined => questions[questionIndex()]
  const currentOptions = (): readonly QuestionOptionJSON[] => currentQuestion()?.options ?? []
  const currentDraft = (): AnswerDraft => {
    const question = currentQuestion()
    return question === undefined ? EMPTY_DRAFT : (drafts()[question.id] ?? EMPTY_DRAFT)
  }
  const selectedOf = (optionId: string): boolean => currentDraft().selectedValues.includes(optionId)
  const customAnswer = (): string => currentDraft().customAnswer
  const customSelected = (): boolean => customAnswer().trim() !== ''
  const total = Math.max(questions.length, 1)
  const pageLabel = (): string => `${String(Math.min(questionIndex() + 1, total))} / ${String(total)}`
  const titleHeader = (): string | undefined => currentQuestion()?.header
  const titleQuestion = (): string => currentQuestion()?.prompt ?? '需要确认'
  const contextText = (): string => currentQuestion()?.context?.trim() ?? ''
  const primaryLabel = (): string =>
    questions.length === 0 || questionIndex() >= questions.length - 1 ? '提交' : '继续'
  const canPreviousPage = (): boolean => questions.length > 0 && questionIndex() > 0
  const canNextPage = (): boolean => questions.length > 0 && questionIndex() < questions.length - 1
  const customHeight = (): number => {
    const question = currentQuestion()
    if (question === undefined) return INPUT_LINE
    return customHeights()[question.id] ?? INPUT_LINE
  }
  const customBackground = (): string => {
    if (customSelected()) return token('dock-hover')
    const question = currentQuestion()
    return question !== undefined && activeOptionIndex() === question.options.length ? token('cp-hover') : 'transparent'
  }
  const focusCustomInput = (): void => {
    const question = currentQuestion()
    if (question === undefined) return
    input?.focus()
    if (activeOptionIndex() !== question.options.length) activeOptionIndex.set(question.options.length)
  }

  const updateDraft = (question: QuestionJSON, updater: (draft: AnswerDraft) => AnswerDraft): void => {
    drafts.update((all) => ({ ...all, [question.id]: updater(all[question.id] ?? EMPTY_DRAFT) }))
  }

  const changeCustomAnswer = (event: { value: string }): void => {
    const question = currentQuestion()
    if (question === undefined) return
    updateDraft(question, (draft) => ({
      selectedValues: question.multiple ? draft.selectedValues : [],
      customAnswer: event.value,
    }))
  }

  const resizeCustomInput = (height: number): void => {
    const question = currentQuestion()
    if (question === undefined) return
    const clamped = Math.min(INPUT_MAX_HEIGHT, Math.max(INPUT_LINE, height))
    customHeights.update((all) => ({ ...all, [question.id]: clamped }))
  }

  const buildAnswers = (
    state: Readonly<Record<string, AnswerDraft>>,
  ): Record<string, { readonly selected: readonly string[]; readonly custom: string | null }> => {
    const answers: Record<string, { readonly selected: readonly string[]; readonly custom: string | null }> = {}
    for (const question of questions) {
      const draft = state[question.id] ?? EMPTY_DRAFT
      const text = draft.customAnswer.trim()
      answers[question.id] = { selected: draft.selectedValues, custom: text === '' ? null : text }
    }
    return answers
  }

  const submitWithDrafts = (state: Readonly<Record<string, AnswerDraft>>): void => {
    void props.session.respond({ kind: 'question', answers: buildAnswers(state) })
  }

  const submit = (): void => {
    submitWithDrafts(drafts())
  }

  const dismiss = (): void => {
    void props.session.respond({ kind: 'dismiss' })
  }

  const preferredActiveOptionIndex = (question: QuestionJSON, state: Readonly<Record<string, AnswerDraft>>): number => {
    const draft = state[question.id]
    const selected = draft?.selectedValues[0]
    if (selected !== undefined) {
      const index = question.options.findIndex((option) => option.id === selected)
      if (index >= 0) return index
    }
    if ((draft?.customAnswer ?? '').trim() !== '') return question.options.length
    return -1
  }

  const advanceFromQuestion = (state: Readonly<Record<string, AnswerDraft>>): void => {
    if (questions.length === 0) return
    if (questionIndex() >= questions.length - 1) {
      submitWithDrafts(state)
      return
    }
    const nextIndex = questionIndex() + 1
    const nextQuestion = questions[nextIndex]
    if (nextQuestion === undefined) return
    batch(() => {
      questionIndex.set(nextIndex)
      activeOptionIndex.set(preferredActiveOptionIndex(nextQuestion, state))
    })
  }

  const selectOption = (question: QuestionJSON, optionId: string): void => {
    const current = drafts()[question.id] ?? EMPTY_DRAFT
    const next: AnswerDraft = question.multiple
      ? {
          ...current,
          selectedValues: current.selectedValues.includes(optionId)
            ? current.selectedValues.filter((id) => id !== optionId)
            : [...current.selectedValues, optionId],
        }
      : { selectedValues: [optionId], customAnswer: '' }
    const nextDrafts = { ...drafts(), [question.id]: next }
    drafts.set(nextDrafts)
    if (!question.multiple) advanceFromQuestion(nextDrafts)
  }

  const pressOption = (optionId: string, index: number): void => {
    const question = currentQuestion()
    if (question === undefined) return
    activeOptionIndex.set(index)
    selectOption(question, optionId)
  }

  const goBack = (): void => {
    const nextIndex = Math.max(questionIndex() - 1, 0)
    const nextQuestion = questions[nextIndex]
    if (nextQuestion === undefined) return
    batch(() => {
      questionIndex.set(nextIndex)
      activeOptionIndex.set(preferredActiveOptionIndex(nextQuestion, drafts()))
    })
  }

  const draftsWithAutoSelectedOption = (): Readonly<Record<string, AnswerDraft>> => {
    const question = currentQuestion()
    if (question === undefined || question.multiple) return drafts()
    const index = activeOptionIndex()
    if (index < 0) return drafts()
    const draft = drafts()[question.id]
    const hasAnswer = (draft?.selectedValues.length ?? 0) > 0 || (draft?.customAnswer.trim().length ?? 0) > 0
    if (hasAnswer) return drafts()
    const option = question.options[index]
    if (option === undefined) return drafts()
    return { ...drafts(), [question.id]: { selectedValues: [option.id], customAnswer: '' } }
  }

  const goPreviousPage = (): void => {
    if (questions.length === 0) return
    goBack()
  }

  const goNextPage = (): void => {
    if (questions.length === 0 || questionIndex() >= questions.length - 1) return
    const nextDrafts = draftsWithAutoSelectedOption()
    if (nextDrafts !== drafts()) drafts.set(nextDrafts)
    advanceFromQuestion(nextDrafts)
  }

  const continueOrSubmit = (): void => {
    if (questions.length === 0) {
      submit()
      return
    }
    const nextDrafts = draftsWithAutoSelectedOption()
    if (nextDrafts !== drafts()) drafts.set(nextDrafts)
    advanceFromQuestion(nextDrafts)
  }

  const moveSelection = (direction: 1 | -1): void => {
    const question = currentQuestion()
    if (question === undefined) return
    const count = question.options.length + 1
    const index = activeOptionIndex()
    const next = index < 0 ? (direction > 0 ? 0 : count - 1) : (index + direction + count) % count
    activeOptionIndex.set(next)
  }

  const activateActiveRow = (question: QuestionJSON, index: number): void => {
    if (index < question.options.length) {
      const option = question.options[index]
      if (option !== undefined) selectOption(question, option.id)
      return
    }
    focusCustomInput()
  }

  const moveCardFocus = (event: KeyEvent): boolean => {
    const key = event.key
    const index = activeOptionIndex()
    if (key === 'Escape') {
      if (questionIndex() > 0) goBack()
      else dismiss()
      return true
    }
    if (key === 'ArrowUp' || (index >= 0 && key === 'ArrowLeft')) {
      moveSelection(-1)
      return true
    }
    if (key === 'ArrowDown' || (index >= 0 && key === 'ArrowRight')) {
      moveSelection(1)
      return true
    }
    if (key === 'Tab') {
      moveSelection(event.modifiers.shift ? -1 : 1)
      return true
    }
    return false
  }

  const activateRow = (question: QuestionJSON, index: number): void => {
    if (index >= question.options.length) focusCustomInput()
    else activateActiveRow(question, index)
  }

  const advanceOnEnter = (): void => {
    const question = currentQuestion()
    const index = activeOptionIndex()
    if (question === undefined || index < 0 || question.multiple) {
      continueOrSubmit()
      return
    }
    activateRow(question, index)
  }

  const toggleOnSpace = (): void => {
    const question = currentQuestion()
    const index = activeOptionIndex()
    if (question === undefined || index < 0) return
    activateRow(question, index)
  }

  const activateOnKey = (key: string): void => {
    if (key === 'Enter') advanceOnEnter()
    else if (key === ' ' || key === 'Spacebar' || key === 'Space') toggleOnSpace()
  }

  const routeCardKey = (event: KeyEvent): void => {
    if (!cardFocused()) return
    if (moveCardFocus(event)) return
    activateOnKey(event.key)
  }

  const inputEnter = (): void => {
    if (questions.length === 0 || questionIndex() >= questions.length - 1) submit()
    else advanceFromQuestion(drafts())
  }

  const inputEscape = (): void => {
    if (questionIndex() > 0) goBack()
    else dismiss()
  }

  effect(() => {
    const question = currentQuestion()
    const index = activeOptionIndex()
    if (question !== undefined && index === question.options.length) {
      input?.focus()
      return
    }
    card?.focus()
  })

  effect(() => {
    if (!inputFocused() || composing()) return
    const unbindUp = keymap.bind('up', () => moveSelection(-1), { when: 'always', repeat: true })
    const unbindDown = keymap.bind('down', () => moveSelection(1), { when: 'always', repeat: true })
    const unbindEnter = keymap.bind('enter', inputEnter, { when: 'always' })
    const unbindModEnter = keymap.bind('mod+enter', submit, { when: 'always' })
    const unbindCtrlEnter = keymap.bind('ctrl+enter', submit, { when: 'always' })
    const unbindEscape = keymap.bind('escape', inputEscape, { when: 'always' })
    return () => {
      unbindUp()
      unbindDown()
      unbindEnter()
      unbindModEnter()
      unbindCtrlEnter()
      unbindEscape()
    }
  })

  return (
    <View testID="question-bar" style={{ width: '100%', flexShrink: 0 }}>
      <View
        ref={(node) => {
          card = node
        }}
        testID="question-card"
        focusable
        captureKeys={cardFocused() ? CARD_KEYS : 'none'}
        onFocus={() => cardFocused.set(true)}
        onBlur={() => cardFocused.set(false)}
        onKeyDown={routeCardKey}
        class="shadow-xs dark:shadow-xs-dark"
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxHeight: Math.min(windowSize().height * CARD_VIEWPORT_RATIO, CARD_MAX_HEIGHT),
          flexDirection: 'column',
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: token('divider'),
          borderRadius: token('radius-xl'),
          borderCurve: 'circular',
          backgroundColor: token('popover'),
        }}
      >
        <View style={{ flex: 'auto', minHeight: 0, flexDirection: 'column', gap: 12, padding: 12 }}>
          <Scroll testID="question-body" scrollbar style={{ flex: 'auto', minHeight: 0 }}>
            <View style={{ gap: 12, paddingRight: 4 }}>
              <If when={contextText() !== ''}>
                <QuestionContext text={contextText} />
              </If>
              <View
                style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: BASE_FONT, fontWeight: '500', lineHeight: 24, color: token('foreground') }}>
                    {titleHeader() === undefined ? null : (
                      <View
                        testID="question-header"
                        style={{
                          height: 20,
                          maxWidth: 160,
                          flexShrink: 0,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                          marginRight: 8,
                          paddingHorizontal: 8,
                          borderWidth: 1,
                          borderColor: token('divider'),
                          borderRadius: token('radius-full'),
                          borderCurve: 'circular',
                          backgroundColor: 'transparent',
                        }}
                      >
                        <Text
                          style={{
                            fontSize: BASE_FONT,
                            fontWeight: '500',
                            lineHeight: 20,
                            numberOfLines: 1,
                            color: token('foreground'),
                          }}
                        >
                          {titleHeader()}
                        </Text>
                      </View>
                    )}
                    {titleQuestion()}
                  </Text>
                </View>
                <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <PageButton
                    testID="question-prev"
                    label="上一题"
                    icon="ChevronLeft"
                    disabled={!canPreviousPage()}
                    onPress={goPreviousPage}
                  />
                  <Text
                    testID="question-page"
                    style={{
                      minWidth: 40,
                      textAlign: 'center',
                      fontSize: BASE_FONT,
                      fontWeight: '500',
                      lineHeight: 17.5,
                      color: token('cp-placeholder'),
                    }}
                  >
                    {pageLabel()}
                  </Text>
                  <PageButton
                    testID="question-next"
                    label="下一题"
                    icon="ChevronRight"
                    disabled={!canNextPage()}
                    onPress={goNextPage}
                  />
                </View>
              </View>

              <If
                when={currentQuestion() !== undefined}
                else={
                  <Text
                    style={{
                      paddingHorizontal: 4,
                      fontSize: BASE_FONT,
                      lineHeight: 21,
                      color: token('muted-foreground'),
                    }}
                  >
                    没有可回答的问题。
                  </Text>
                }
              >
                {() => (
                  <View
                    role={currentQuestion()?.multiple === true ? 'group' : 'listbox'}
                    accessibilityLabel={titleQuestion()}
                    style={{ gap: 4 }}
                  >
                    <Each of={currentOptions()} key={(option) => option.id}>
                      {(option, index) => (
                        <OptionRow
                          option={() => option()}
                          index={() => index()}
                          multiple={() => currentQuestion()?.multiple === true}
                          selected={() => selectedOf(option().id)}
                          active={() => activeOptionIndex() === index()}
                          onPress={() => pressOption(option().id, index())}
                        />
                      )}
                    </Each>

                    <View
                      testID="question-custom-row"
                      role={currentQuestion()?.multiple === true ? 'checkbox' : undefined}
                      accessibilityState={
                        currentQuestion()?.multiple === true ? { checked: customSelected() } : undefined
                      }
                      focusable={false}
                      onPress={focusCustomInput}
                      hoverStyle={customSelected() ? undefined : { backgroundColor: token('cp-hover') }}
                      style={{
                        width: '100%',
                        minWidth: 0,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: token('radius-lg'),
                        borderCurve: 'circular',
                        backgroundColor: customBackground(),
                        cursor: 'text',
                        transitionProperty: 'background-color',
                        transitionDuration: reduceMotion() ? 0 : 150,
                        transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
                      }}
                    >
                      <OptionMarker
                        multiple={() => currentQuestion()?.multiple === true}
                        selected={customSelected}
                        index={() => currentOptions().length}
                        topAligned
                        lineHeight={INPUT_LINE}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <TextField
                          testID={`question-custom-${currentQuestion()?.id ?? ''}`}
                          accessibilityLabel="输入你的回答"
                          variant="bare"
                          inputRef={(ref) => {
                            input = ref
                          }}
                          value={customAnswer()}
                          placeholder="输入你的回答"
                          multiline
                          style={{
                            width: '100%',
                            height: customHeight(),
                            paddingHorizontal: 0,
                            paddingVertical: 0,
                            borderWidth: 0,
                            backgroundColor: 'transparent',
                            fontSize: BASE_FONT,
                            lineHeight: INPUT_LINE,
                            fontWeight: '500',
                            color: token('foreground'),
                            caretColor: token('foreground'),
                            selectionColor: token('selection-background'),
                          }}
                          onChange={changeCustomAnswer}
                          onFocus={() => {
                            inputFocused.set(true)
                            const question = currentQuestion()
                            if (question !== undefined && activeOptionIndex() !== question.options.length) {
                              activeOptionIndex.set(question.options.length)
                            }
                          }}
                          onBlur={() => inputFocused.set(false)}
                          onCompositionChange={(event) => composing.set(event.composing)}
                          onContentSizeChange={(event) => resizeCustomInput(event.size.height)}
                        />
                      </View>
                    </View>
                  </View>
                )}
              </If>
            </View>
          </Scroll>

          <View
            testID="question-footer"
            style={{
              flexShrink: 0,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingHorizontal: 4,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="Info" size={16} color={token('foreground')} />
              <Text
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  fontSize: BASE_FONT,
                  lineHeight: 21,
                  color: token('muted-foreground'),
                }}
              >
                使用 Tab / 上下键选择，回车或空格选中
              </Text>
            </View>
            <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Button
                variant="ghost"
                class="h-auto justify-start p-0 font-normal"
                testID="question-dismiss"
                accessibilityLabel="忽略"
                onPress={dismiss}
                hoverStyle={{ borderColor: token('input-border-hover') }}
                style={{
                  height: 32,
                  flexShrink: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: token('divider'),
                  borderRadius: token('radius-md'),
                  borderCurve: 'circular',
                  backgroundColor: 'transparent',
                  transitionProperty: 'border-color',
                  transitionDuration: reduceMotion() ? 0 : 150,
                  transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
                }}
              >
                <Text style={{ fontSize: BASE_FONT, lineHeight: 20, color: token('foreground') }}>忽略</Text>
              </Button>
              <Button
                variant="ghost"
                class="h-auto justify-start p-0 font-normal"
                testID="question-submit"
                accessibilityLabel={primaryLabel()}
                onPress={continueOrSubmit}
                hoverStyle={{ backgroundColor: token('cp-accent-hover') }}
                style={{
                  height: 32,
                  flexShrink: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 10,
                  borderRadius: token('radius-md'),
                  borderCurve: 'circular',
                  backgroundColor: token('primary'),
                  transitionProperty: 'background-color',
                  transitionDuration: reduceMotion() ? 0 : 150,
                  transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
                }}
              >
                <Text style={{ fontSize: BASE_FONT, lineHeight: 20, color: token('primary-foreground') }}>
                  {primaryLabel()}
                </Text>
              </Button>
            </View>
          </View>
        </View>
      </View>
    </View>
  )
}

function OptionRow(props: {
  readonly option: () => QuestionOptionJSON
  readonly index: () => number
  readonly multiple: () => boolean
  readonly selected: () => boolean
  readonly active: () => boolean
  readonly onPress: () => void
}) {
  const background = (): string => {
    if (props.selected()) return token('dock-hover')
    return props.active() ? token('cp-hover') : 'transparent'
  }
  return (
    <View
      testID={`question-option-${props.option().id}`}
      role={props.multiple() ? 'checkbox' : 'option'}
      accessibilityLabel={props.option().label}
      accessibilityState={props.multiple() ? { checked: props.selected() } : { selected: props.selected() }}
      focusable={false}
      onPress={props.onPress}
      hoverStyle={props.selected() ? undefined : { backgroundColor: token('cp-hover') }}
      style={{
        width: '100%',
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: token('radius-lg'),
        borderCurve: 'circular',
        backgroundColor: background(),
        transitionProperty: 'background-color',
        transitionDuration: reduceMotion() ? 0 : 150,
        transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <OptionMarker multiple={props.multiple} selected={props.selected} index={props.index} lineHeight={21} />
      <Text style={{ flex: 1, minWidth: 0, fontSize: BASE_FONT, lineHeight: 21, color: token('foreground') }}>
        <Text style={{ fontWeight: '500', color: token('foreground') }}>{props.option().label}</Text>
        {props.option().description === undefined ? null : (
          <Text style={{ paddingLeft: 8, color: token('muted-foreground') }}>{props.option().description}</Text>
        )}
      </Text>
    </View>
  )
}

function OptionMarker(props: {
  readonly multiple: () => boolean
  readonly selected: () => boolean
  readonly index: () => number
  readonly lineHeight: number
  readonly topAligned?: boolean
}) {
  return (
    <If
      when={props.multiple()}
      else={
        <Text
          style={{
            width: 20,
            flexShrink: 0,
            ...(props.topAligned === true ? { alignSelf: 'flex-start' } : {}),
            fontSize: BASE_FONT,
            fontWeight: '500',
            lineHeight: props.lineHeight,
            color: props.selected() ? token('foreground') : token('cp-placeholder'),
          }}
        >
          {`${String(props.index() + 1)}.`}
        </Text>
      }
    >
      <View
        style={{
          width: 16,
          height: 16,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: props.selected() ? token('primary') : token('divider'),
          borderRadius: token('radius-sm'),
          borderCurve: 'circular',
          backgroundColor: props.selected() ? token('primary') : 'transparent',
        }}
      >
        <If when={props.selected()}>
          <Icon name="Check" size={12} color={token('primary-foreground')} />
        </If>
      </View>
    </If>
  )
}

function PageButton(props: {
  readonly testID: string
  readonly label: string
  readonly icon: 'ChevronLeft' | 'ChevronRight'
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={props.testID}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: token('cp-hover') }}
      disabledStyle={{ opacity: 0.5 }}
      style={{
        width: 20,
        height: 20,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: token('radius-sm'),
        borderCurve: 'circular',
        transitionProperty: 'background-color',
        transitionDuration: reduceMotion() ? 0 : 150,
        transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <Icon name={props.icon} size={12} color={token('foreground')} />
    </Button>
  )
}

function QuestionContext(props: { readonly text: () => string }) {
  return (
    <View testID="question-context" style={{ gap: 2 }}>
      <Each of={props.text().split('\n')} key="index">
        {(line) => (
          <Text style={{ fontSize: BASE_FONT, lineHeight: 21, color: token('foreground') }}>
            {line() === '' ? ' ' : line()}
          </Text>
        )}
      </Each>
    </View>
  )
}

function initialDrafts(questions: readonly QuestionJSON[]): Record<string, AnswerDraft> {
  const drafts: Record<string, AnswerDraft> = {}
  for (const question of questions) drafts[question.id] = EMPTY_DRAFT
  return drafts
}

function stringField(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'string' && found !== '' ? found : undefined
}

function booleanField(value: unknown, key: string): boolean | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'boolean' ? found : undefined
}

function questionList(value: unknown): readonly QuestionJSON[] {
  if (value === null || typeof value !== 'object') return []
  const found = Reflect.get(value, 'questions')
  if (!Array.isArray(found)) return []
  return found.flatMap((entry) => {
    const question = questionOf(entry)
    return question === undefined ? [] : [question]
  })
}

function questionOf(value: unknown): QuestionJSON | undefined {
  const id = stringField(value, 'id')
  const prompt = stringField(value, 'prompt')
  if (id === undefined || prompt === undefined) return undefined
  const header = stringField(value, 'header')
  const context = stringField(value, 'context')
  return {
    id,
    prompt,
    ...(context === undefined ? {} : { context }),
    ...(header === undefined ? {} : { header }),
    multiple: booleanField(value, 'multiple') === true,
    options: questionOptionsOf(value),
  }
}

function questionOptionsOf(value: unknown): readonly QuestionOptionJSON[] {
  if (value === null || typeof value !== 'object') return []
  const found = Reflect.get(value, 'options')
  if (!Array.isArray(found)) return []
  const options: QuestionOptionJSON[] = []
  for (const entry of found) {
    const id = stringField(entry, 'id')
    const label = stringField(entry, 'label')
    if (id === undefined || label === undefined) continue
    const description = stringField(entry, 'description')
    options.push({ id, label, ...(description === undefined ? {} : { description }) })
  }
  return options
}
