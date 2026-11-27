import type { SessionConfigControl } from '@poietica/conversation-kit/model'
import { modelThinkingControlsOf } from '@poietica/conversation-kit/model'
import {
  type PostureOption,
  PosturePicker,
  PromptInput,
  PromptInputBody,
  PromptInputEditor,
  PromptInputToolbar,
  PromptInputTools,
  SessionControls,
} from '@poietica/feature-composer/surface'
import type { ModelRef, Posture } from '@poietica/runtime-protocol'
import { Hand, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useMemo } from 'react'

/* 指令栏就是新建对话那张卡：框体、Lexical 编辑器、工具条、书架、批准方式与模型/思考选择器全归
 * @poietica/feature-composer（经 surface 入口取，铁律允许的唯一通道）。自动化只负责把任务草稿的三格接进去。
 * 没有 onSubmit，所以 PromptInput 用 div 壳：Enter 只换行，提交键是页头那颗。 */

const POSTURES: readonly { readonly value: Posture; readonly label: string; readonly detail: string }[] = [
  { value: 'ask', label: '每次询问', detail: '编辑外部文件和使用互联网时始终询问' },
  { value: 'auto-edit', label: '自动编辑', detail: '仅对检测到的风险操作请求批准' },
  { value: 'full-access', label: '完全放行', detail: '可不受限制地访问互联网和您电脑上的任何文件' },
]

const GLYPH: Readonly<Record<Posture, typeof Hand>> = {
  ask: Hand,
  'auto-edit': ShieldCheck,
  'full-access': ShieldAlert,
}

/* 文案是产品自己的三档，字形与弹层观感跟会话的批准方式同源自 PosturePicker。 */
const POSTURE_OPTIONS: readonly PostureOption[] = POSTURES.map((row) => ({
  value: row.value,
  title: row.label,
  pill: row.label,
  detail: row.detail,
  alert: row.value === 'full-access',
  icon: GLYPH[row.value],
}))

const NO_MODELS: readonly { readonly ref: ModelRef; readonly label: string }[] = []
const NO_CONTROLS: readonly SessionConfigControl[] = []
const MODEL_CONTROL = 'model'
const THOUGHT_CONTROL = 'thought'

export interface ModelChoices {
  readonly models: readonly { readonly ref: ModelRef; readonly label: string }[]
  readonly thinking: readonly { readonly id: string; readonly label: string }[]
  /* 草稿两格存 null 时说的是「跟随设置」：这两个值是设置解析出来的具体项，屏幕上直接画它们，不画「默认」。 */
  readonly defaultModel: ModelRef | null
  readonly defaultThinking: string | null
}

export interface AutomationComposerProps {
  readonly prompt: string
  readonly onPromptChange: (prompt: string) => void
  readonly posture: Posture
  readonly onPostureChange: (posture: Posture) => void
  readonly model: ModelRef | null
  readonly onModelChange: (model: ModelRef | null) => void
  readonly thinking: string | null
  readonly onThinkingChange: (thinking: string | null) => void
  readonly choices: ModelChoices | null
  readonly placeholder: string
}

export function AutomationComposer({
  choices,
  model,
  onModelChange,
  onPostureChange,
  onPromptChange,
  onThinkingChange,
  placeholder,
  posture,
  prompt,
  thinking,
}: AutomationComposerProps) {
  /*
   * 草稿的两格存 null 时画「到点会用的那一份」：模型与档位都解析成设置里的具体项，胶囊上只有真名。
   * 清单还没回来（或是空表）就整排不画：画一个空胶囊比晚一帧更糟。
   */
  const controls: readonly SessionConfigControl[] = useMemo(() => {
    if (choices === null || (choices.models.length === 0 && choices.thinking.length === 0)) {
      return NO_CONTROLS
    }
    return modelThinkingControlsOf({
      models: choices.models,
      model: model ?? choices.defaultModel,
      thinkingLevels: choices.thinking,
      thinking: thinking ?? choices.defaultThinking,
    })
  }, [choices, model, thinking])
  const refs = useMemo(
    () => new Map((choices?.models ?? NO_MODELS).map((entry) => [`${entry.ref.provider}/${entry.ref.id}`, entry.ref])),
    [choices],
  )

  const select = (controlId: string, value: string): void => {
    if (controlId === MODEL_CONTROL) {
      /* 换模型先把思考档位退回「跟随设置」：新模型的梯子可能没有旧档位，留着就是把一条不属于它的值带过去。 */
      onModelChange(refs.get(value) ?? null)
      onThinkingChange(null)
    } else if (controlId === THOUGHT_CONTROL) {
      onThinkingChange(value)
    }
  }

  return (
    <PromptInput attachments={false} initialText={prompt} onChange={onPromptChange}>
      <PromptInputBody>
        <PromptInputEditor ariaLabel="指令" placeholder={placeholder} />
      </PromptInputBody>

      <PromptInputToolbar>
        <PromptInputTools>
          <PosturePicker
            onSelect={(next) => {
              onPostureChange(next as Posture)
            }}
            options={POSTURE_OPTIONS}
            side="bottom"
            value={posture}
          />
        </PromptInputTools>

        <span className="assistant-toolbar__spacer" />

        <SessionControls controls={controls} onSelect={select} side="bottom" />
      </PromptInputToolbar>
    </PromptInput>
  )
}
