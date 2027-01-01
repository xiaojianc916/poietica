import { type BranchNameProblem, branchLabel, branchNameProblem } from '@poietica/product-model/worktree'
import { signal, Text, token, View } from 'nsh'
import { Button, Checkbox, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input } from 'nsh-ui'

export type WorktreeRequestResult = 'accepted' | 'invalid-name' | 'branch-exists' | 'failed'

const BRANCH_NAME_MESSAGES: Readonly<Record<BranchNameProblem, string>> = {
  empty: '输入分支名称',
  space: '分支名不能包含空格',
  character: '分支名不能包含 ~ ^ : ? * [ \\ 这些字符',
  'leading-dash': '分支名不能以“-”开头',
  'leading-slash': '分支名不能以“/”开头',
  'trailing-slash': '分支名不能以“/”结尾',
  'double-slash': '分支名不能包含连续的“/”',
  'double-dot': '分支名不能包含“..”',
  'trailing-dot': '分支名不能以“.”结尾',
  at: '分支名不能是“@”',
  'at-brace': '分支名不能包含“@{”',
  'dot-segment': '“/”分隔的每一段都不能以“.”开头',
  'lock-segment': '“/”分隔的每一段都不能以“.lock”结尾',
}

export interface WorktreeNameDialogProps {
  readonly mode: 'name' | 'retry'
  readonly initial: string | null
  readonly prefix: string
  readonly prefixChoice: () => boolean
  readonly onPrefixChoice: (prefixed: boolean) => void
  readonly from: string | null
  readonly named: boolean
  readonly submit: (name: string | null) => Promise<WorktreeRequestResult>
  readonly close: () => void
}

export function WorktreeNameDialog(props: WorktreeNameDialogProps) {
  const value = signal(props.initial ?? (props.prefixChoice() ? props.prefix : ''))
  const refusal = signal<{ readonly name: string; readonly text: string } | null>(null)
  const busy = signal(false)
  const blank = (): boolean => value() === '' || value() === props.prefix
  const prefixed = (): boolean => props.prefix !== '' && value().startsWith(props.prefix)
  const problem = (): BranchNameProblem | null => (blank() ? null : branchNameProblem(value()))
  const error = (): string | null => {
    const broken = problem()
    if (broken !== null) return BRANCH_NAME_MESSAGES[broken]
    const rejected = refusal()
    return rejected !== null && rejected.name === value() ? rejected.text : null
  }
  const hint = (): string => {
    if (blank() && prefixed()) return '在前缀后输入名称'
    if (props.from === null) return '发送第一条消息时基于当前 HEAD 新建此分支，工作树目录与分支同名'
    return `发送第一条消息时基于 ${branchLabel(props.from)} 新建此分支，工作树目录与分支同名`
  }
  const confirmable = (): boolean => !busy() && error() === null && !blank()
  const send = (name: string | null): void => {
    if (busy()) return
    if (name !== null && props.prefix !== '') props.onPrefixChoice(name.startsWith(props.prefix))
    busy.set(true)
    void props
      .submit(name)
      .then((result) => {
        busy.set(false)
        if (result === 'accepted') props.close()
        else if (name !== null && result === 'branch-exists') {
          refusal.set({ name, text: `分支 ${name} 已存在` })
        } else if (name !== null && result === 'invalid-name') {
          refusal.set({ name, text: 'Git 不接受这个分支名' })
        } else if (result === 'failed') {
          refusal.set({ name: name ?? '', text: '无法更改工作树分支，请稍后重试' })
        }
      })
      .catch(() => {
        busy.set(false)
        refusal.set({ name: value(), text: '无法更改工作树分支，请稍后重试' })
      })
  }
  return (
    <Dialog
      open
      onOpenChange={(event) => {
        if (!event.open) props.close()
      }}
    >
      <DialogContent testID="worktree-name-dialog" closeButton style={{ maxWidth: 448, gap: 18 }}>
        <DialogHeader>
          <DialogTitle>{props.mode === 'retry' ? '更改分支名称' : '命名新分支'}</DialogTitle>
        </DialogHeader>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>分支名称</Text>
          <Input
            testID="worktree-name-input"
            accessibilityLabel="分支名称"
            value={value()}
            autoFocus
            invalid={error() !== null}
            onChange={({ value: next }) => value.set(next)}
            onSubmit={() => {
              if (confirmable()) send(value())
            }}
          />
          <Text
            testID="worktree-name-message"
            style={{
              fontSize: 12,
              lineHeight: 18,
              color: error() === null ? token('cp-ink-subtle') : token('destructive'),
            }}
          >
            {error() ?? hint()}
          </Text>
          {props.prefix === '' ? null : (
            <Checkbox
              testID="worktree-name-prefix"
              checked={prefixed()}
              disabled={busy()}
              onChange={({ checked }) => {
                value.set(checked ? `${props.prefix}${value()}` : value().slice(props.prefix.length))
                props.onPrefixChoice(checked)
              }}
            >
              <Text style={{ fontSize: 13, lineHeight: 19.5, color: token('foreground') }}>以 {props.prefix} 开头</Text>
            </Checkbox>
          )}
        </View>
        <DialogFooter>
          {props.named && props.mode !== 'retry' ? (
            <Button variant="outline" testID="worktree-name-auto" disabled={busy()} onPress={() => send(null)}>
              改回自动命名
            </Button>
          ) : null}
          <Button variant="outline" testID="worktree-name-cancel" onPress={props.close}>
            取消
          </Button>
          <Button
            testID="worktree-name-confirm"
            disabled={!confirmable()}
            loading={busy()}
            onPress={() => send(value())}
          >
            {props.mode === 'retry' ? '重试' : '确定'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
