# @poietica/feature-attachments

附件库：把本地文件、剪贴板图片与超长文本收进按内容寻址的存储，并以引用登记决定回收时机。

## 职责

- **入库**：`importPaths` 读文件，`importData` 收字节；上限 50 MB，扩展名定 MIME，按 `sha256` 去重。导入只建条目，不自动挂引用。
- **存储**：内容放在 `attachmentsDir/<sha256 前两位>/<sha256>`；`attachments_files` 记内容，`attachments_items` 记每次导入，`attachments_refs` 按 `ownerKey` 记持有关系。
- **回收**：Core 就绪 60 秒后首次清理，此后每 6 小时一次；删除创建超过 24 小时且无人引用的条目，再删除无条目指向的文件。入库与清理串行。
- **预览**：图片 `previewUrl` 按 `poietica-asset://attachment/<sha256>?mime=...` 生成；nsh 客户端不注册资源协议，缩略图与灯箱由 `CoreClient.readAttachmentBytes` 读附件目录生成 data URL。
- **引用协作**：Core 调用方用 `retain` / `releaseOwner` / `copyOwner`；客户端经 `attachments.setOwnerRefs` 整体替换 `ui:` 前缀的草稿引用。

## 子入口

| 入口       | 内容                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------- |
| `contract` | `attachments.importPaths` / `importData` / `get` / `setOwnerRefs`；`Attachment`、`MAX_ATTACHMENT_BYTES` 与错误码 |
| `core`     | 入库、去重、引用表、回收定时器与 RPC handler                                                                     |
| `core-api` | `AttachmentsServiceToken`：入库、解析、展示与引用维护                                                            |
| `ui-nsh`   | 草稿附件的解析、序列化、缩略图与引用同步（`attachment-draft.ts`），不拥有输入框                                  |

## 对外接口

`AttachmentsServiceToken` 面向 Core：`resolve` 交出磁盘路径，`describe` 交出含 `previewUrl` 的展示信息；`importPaths` 不挂引用，调用方须 `retain`。

草稿引用同步整体替换、串行、按集合去重；草稿未从盘上恢复时不写，Core 换代后无条件重发。

## 边界

本功能只拥有附件条目与引用，不拥有输入框、消息或草稿形态；conversation 解释这些并在界面侧经 `attachments.setOwnerRefs` 同步。发送时以 `conversation:thread:<id>` 登记引用，分叉时复制；删除线程后引用消失，内容进入回收。数据归属见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
