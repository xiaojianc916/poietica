import { Icon, TextField } from '@poietica/design-system'
import { signal, Text, token, View } from 'nsh'
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from 'nsh-ui'

export interface WorkspaceDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onAdd: (path: string, name: string) => void
  readonly onBrowse: () => Promise<string | null>
}

export function WorkspaceDialog(props: WorkspaceDialogProps) {
  const name = signal('')
  const path = signal('')
  const busy = signal(false)
  const ready = () => path().trim() !== ''

  const submit = () => {
    if (!ready()) return
    props.onAdd(path().trim(), name().trim())
    name.set('')
    path.set('')
  }

  const browse = async () => {
    if (busy()) return
    busy.set(true)
    try {
      const picked = await props.onBrowse()
      if (picked !== null && picked !== '') path.set(picked)
    } finally {
      busy.set(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={(event) => event.open === false && props.onClose()}>
      <DialogContent closeButton style={{ maxWidth: 520, padding: 20, gap: 18 }}>
        <DialogHeader>
          <DialogTitle>创建工作区</DialogTitle>
        </DialogHeader>
        <View style={{ gap: 16 }}>
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '500', color: token('foreground') }}>
              工作区名称
            </Text>
            <TextField
              testID="workspace-name"
              value={name()}
              placeholder="新工作区"
              autoFocus
              style={{ minHeight: 36, fontSize: 14, lineHeight: 20 }}
              onChange={({ value }) => name.set(value)}
              onSubmit={submit}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '500', color: token('foreground') }}>
              源文件夹
            </Text>
            <If when={ready()}>
              <FolderRow path={path} onClear={() => path.set('')} onBrowse={() => void browse()} />
            </If>
            <If when={!ready()}>
              <Button
                variant="ghost"
                class="h-auto justify-start p-0 font-normal"
                testID="workspace-path"
                accessibilityLabel="选择文件夹"
                disabled={busy()}
                onPress={() => void browse()}
                hoverStyle={{
                  borderColor: token('input-border-hover'),
                  backgroundColor: token('cp-hover'),
                }}
                style={{
                  minHeight: 148,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  paddingHorizontal: 16,
                  paddingVertical: 20,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: token('input-border'),
                  borderRadius: token('radius-md'),
                  borderCurve: 'continuous',
                }}
              >
                <View style={{ alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: token('radius-full'),
                      borderCurve: 'circular',
                      backgroundColor: token('cp-hover'),
                    }}
                  >
                    <Icon name="FolderPlus" color={token('muted-foreground')} size={16} />
                  </View>
                  <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
                    {busy() ? '正在选择…' : '选择文件夹'}
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
                    Poietica 可读取和编辑这些文件夹
                  </Text>
                </View>
              </Button>
            </If>
          </View>
        </View>

        <DialogFooter>
          <Button variant="ghost" size="sm" onPress={() => props.onClose()}>
            取消
          </Button>
          <Button variant="default" size="sm" disabled={!ready()} onPress={submit}>
            创建工作区
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FolderRow(props: {
  readonly path: () => string
  readonly onClear: () => void
  readonly onBrowse: () => void
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 52,
        paddingLeft: 12,
        paddingRight: 4,
        borderWidth: 1,
        borderColor: token('input-border'),
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('input-surface'),
      }}
    >
      <Icon name="Folder" color={token('muted-foreground')} size={16} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text
          testID="workspace-path"
          style={{
            fontSize: 14,
            lineHeight: 20,
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          {leafOf(props.path())}
        </Text>
        <Text
          testID="workspace-path-full"
          style={{
            fontSize: 11,
            lineHeight: 16,
            numberOfLines: 1,
            color: token('muted-foreground'),
          }}
        >
          {props.path()}
        </Text>
      </View>
      <Button variant="ghost" size="sm" onPress={props.onBrowse}>
        更换
      </Button>
      <Button variant="ghost" size="sm" onPress={props.onClear}>
        移除
      </Button>
    </View>
  )
}

function leafOf(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '')
  return parts.at(-1) ?? path
}
