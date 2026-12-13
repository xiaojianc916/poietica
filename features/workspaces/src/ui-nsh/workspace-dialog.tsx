import { AppDialog, Button, color, TextField } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'

/*
 * 添加项目：nsh 的 Picker 没有目录选择（只有文件/图片），这里先让人粘贴或输入绝对路径。
 * 路径校验交给 Core（workspaces.add 会判存在与去重），失败信息由装配层回注。
 */

export interface WorkspaceDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onAdd: (path: string) => void
}

export function WorkspaceDialog(props: WorkspaceDialogProps) {
  const path = signal('')
  const trimmed = () => path().trim()

  const submit = () => {
    if (trimmed() === '') return
    props.onAdd(trimmed())
    path.set('')
  }

  return (
    <AppDialog open={props.open} title="添加项目" onOpenChange={(event) => event.open === false && props.onClose()}>
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>
          输入项目文件夹的绝对路径（例如 D:\code\my-repo）。
        </Text>
        <TextField
          testID="workspace-path"
          value={path()}
          placeholder="D:\code\my-repo"
          autoFocus
          onChange={(value) => path.set(value)}
          onSubmit={submit}
        />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" size="sm" onPress={() => props.onClose()}>
            <Text>取消</Text>
          </Button>
          <Button variant="default" size="sm" disabled={trimmed() === ''} onPress={submit}>
            <Text>添加</Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  )
}
